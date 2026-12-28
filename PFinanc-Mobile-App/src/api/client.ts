import AsyncStorage from '@react-native-async-storage/async-storage';

import { NativeModules, Platform } from 'react-native';

const ENV_URL = process.env.EXPO_PUBLIC_API_URL;
const OVERRIDE_KEY = 'api_base_url_override';
const BACKEND_PORT = 5000;
const REQUEST_TIMEOUT_MS = 20000;
/** Calls that wait on an AI model or an outside service get longer than an ordinary read. */
const SLOW_TIMEOUT_MS = 120000;
const SLOW_ENDPOINTS = ['/api/ai-advisor/chat', '/api/ai-advisor/run', '/api/reports/', '/api/integrations/angelone/', '/api/statement', '/api/signals', '/api/voice/'];
const timeoutFor = (endpoint: string) => (SLOW_ENDPOINTS.some((p) => endpoint.startsWith(p)) ? SLOW_TIMEOUT_MS : REQUEST_TIMEOUT_MS);

const normalize = (url: string) => {
  let u = url.trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
};

const isLocalUrl = (url?: string) =>
  !url || /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url);

/**
 * In development the phone loaded the JS bundle from the machine running Metro, which is normally the same
 * machine as the backend. Using that host means a changed Wi-Fi IP never leaves the app pointing at a stale
 * address saved in .env.
 */
const devServerHost = (): string | null => {
  if (!__DEV__) return null;
  try {
    const scriptURL: string | undefined = NativeModules?.SourceCode?.scriptURL;
    const host = scriptURL?.match(/^https?:\/\/([^/:]+)/i)?.[1];
    if (!host) return null;
    if ((host === 'localhost' || host === '127.0.0.1') && Platform.OS === 'android') return '10.0.2.2';
    return host;
  } catch {
    return null;
  }
};

let cachedBase: string | null = null;

/** Resolution order: address saved in the app > dev machine (when .env is a LAN/empty address) > .env */
export const getApiBaseUrl = async (): Promise<string> => {
  if (cachedBase) return cachedBase;
  try {
    const saved = await AsyncStorage.getItem(OVERRIDE_KEY);
    if (saved) return (cachedBase = normalize(saved));
  } catch {}
  if (isLocalUrl(ENV_URL)) {
    const host = devServerHost();
    if (host) return (cachedBase = `http://${host}:${BACKEND_PORT}`);
  }
  return (cachedBase = normalize(ENV_URL || ''));
};

export const setApiBaseUrlOverride = async (url: string | null) => {
  cachedBase = null;
  if (url && url.trim()) await AsyncStorage.setItem(OVERRIDE_KEY, normalize(url));
  else await AsyncStorage.removeItem(OVERRIDE_KEY);
};

/** Ping the backend's /health endpoint. Returns null when reachable, otherwise a readable reason. */
export const testServer = async (url: string): Promise<string | null> => {
  const base = normalize(url);
  if (!base) return 'Enter a server address.';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${base}/health`, { signal: ctrl.signal });
    return res.ok ? null : `The server answered with an error (HTTP ${res.status}).`;
  } catch {
    return `Can't reach ${base}. Check the backend is running and your phone is on the same Wi-Fi.`;
  } finally {
    clearTimeout(timer);
  }
};

const getHeaders = async (customHeaders: any = {}) => {
  const token = await AsyncStorage.getItem('auth_token');
  const householdId = await AsyncStorage.getItem('household_id');

  return {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    ...(householdId ? { 'x-household-id': householdId } : {}),
    ...customHeaders,
  };
};

type RefreshResult = 'ok' | 'rejected' | 'unreachable';
let onSessionEnded: ((reason: string) => void) | null = null;
/** The auth context registers this so an expired session sends the person back to the sign-in screen. */
export const setSessionEndedHandler = (fn: ((reason: string) => void) | null) => { onSessionEnded = fn; };
let onTokenRefreshed: ((token: string) => void) | null = null;
export const setTokenRefreshedHandler = (fn: ((token: string) => void) | null) => { onTokenRefreshed = fn; };

const AUTH_PATHS = ['/api/auth/login', '/api/auth/register', '/api/auth/refresh'];
const SESSION_MESSAGE = 'Your session has expired. Please sign in again.';

let refreshing: Promise<RefreshResult> | null = null;
/**
 * Swaps the stored token for a fresh one. The server accepts a token that expired up to a few weeks ago, so opening the app
 * after a long time just works. 'rejected' means the server said no (sign in again); 'unreachable' means we could not ask.
 */
export const refreshSession = (): Promise<RefreshResult> => {
  if (refreshing) return refreshing;
  refreshing = (async (): Promise<RefreshResult> => {
    try {
      const token = await AsyncStorage.getItem('auth_token');
      if (!token) return 'rejected';
      const base = await getApiBaseUrl();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      let res: Response;
      try { res = await fetch(`${base}/api/auth/refresh`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal }); }
      finally { clearTimeout(timer); }
      if (res.status === 401 || res.status === 403) return 'rejected';
      if (!res.ok) return 'unreachable';
      const fresh = (await res.json())?.data?.token;
      if (!fresh) return 'unreachable';
      await AsyncStorage.setItem('auth_token', fresh);
      onTokenRefreshed?.(fresh);
      return 'ok';
    } catch { return 'unreachable'; }
    finally { setTimeout(() => { refreshing = null; }, 0); }
  })();
  return refreshing;
};

/** Words for a rejected token that a person can read, whichever server version answered. */
const friendly = (status: number, message: string | undefined) =>
  status === 401 && (!message || /jwt|token|signature|malformed/i.test(message)) ? SESSION_MESSAGE : message;

/**
 * Sends a request and parses the JSON body. A non-JSON body (e.g. a hosting
 * platform's plain-text "A server error has occurred" page) becomes a readable
 * error instead of a JSON parse exception. When the server says the sign-in
 * expired, the token is renewed once and the request is repeated; if that fails
 * too, the person is signed out with a plain message.
 */
const request = async (method: string, endpoint: string, body?: any, headers: any = {}, retried = false): Promise<any> => {
  const base = await getApiBaseUrl();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutFor(endpoint));
  try {
    let response: Response;
    try {
      response = await fetch(`${base}${endpoint}`, {
        method,
        headers: await getHeaders(headers),
        signal: ctrl.signal,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (netErr: any) {
      // fetch only rejects when no response arrived at all (server down, wrong address, firewall, timeout)
      throw new Error(
        ctrl.signal.aborted
          ? `The server at ${base} took too long to respond.`
          : `Can't reach the PFinanc server at ${base}. Make sure the backend is running and your phone is on the same Wi-Fi.`
      );
    }
    const text = await response.text();
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(
          response.ok
            ? `Unexpected response from server (${response.status}) for ${endpoint}`
            : `Server is unavailable right now (HTTP ${response.status}). Please try again later.`
        );
      }
    }
    if (response.status === 401 && !AUTH_PATHS.some((p) => endpoint.startsWith(p)) && (await AsyncStorage.getItem('auth_token'))) {
      if (!retried) {
        const r = await refreshSession();
        if (r === 'ok') return request(method, endpoint, body, headers, true);
        if (r === 'unreachable') throw new Error("Couldn't renew your sign-in because the server can't be reached. Check your connection and try again.");
      }
      onSessionEnded?.(SESSION_MESSAGE);
      throw new Error(SESSION_MESSAGE);
    }
    if (!response.ok) {
      throw new Error(friendly(response.status, data?.message || data?.error?.message) || `Request failed (HTTP ${response.status})`);
    }
    return data;
  } catch (error) {
    console.error(`${method} ${endpoint} failed:`, error);
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

export const apiClient = {
  get: (endpoint: string, headers: any = {}) => request('GET', endpoint, undefined, headers),
  post: (endpoint: string, body: any, headers: any = {}) => request('POST', endpoint, body, headers),
  put: (endpoint: string, body: any, headers: any = {}) => request('PUT', endpoint, body, headers),
  patch: (endpoint: string, body: any, headers: any = {}) => request('PATCH', endpoint, body, headers),
  delete: (endpoint: string, headers: any = {}) => request('DELETE', endpoint, undefined, headers),
};
