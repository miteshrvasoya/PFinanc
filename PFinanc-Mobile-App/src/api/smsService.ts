import { Platform, PermissionsAndroid } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './client';
import { RawSMS, looksLikeTransaction, lastScanFor, mergeHashes, scanStart, splitUnsent, toTimestamp } from './smsFilter';

export type { RawSMS } from './smsFilter';

// react-native-get-sms-android is Android-only
let SmsAndroid: any = null;
if (Platform.OS === 'android') {
  try {
    const mod = require('react-native-get-sms-android');
    SmsAndroid = mod ? (mod.default || mod) : null;
  } catch (e) {
    console.log("Failed to load react-native-get-sms-android", e);
  }
}

const LAST_SCAN_KEY = 'sms_last_scan_at';
const SENT_KEY = 'sms_sent_hashes';
const PAGE_SIZE = 500;
const MAX_SCANNED = 10_000;   // safety stop for very large inboxes

/** Shape the backend's POST /api/automation/candidates/sync expects. */
export interface SMSCandidate {
  messageHash: string;
  sender: string;
  body: string;
  receivedAt: string; // ISO string
}

export interface SyncSummary {
  sent?: number;          // messages uploaded this time
  created: number;        // new drafts to review
  duplicates: number;     // the same payment already recorded or already shown (e.g. bank + app alerts)
  alreadySeen: number;    // messages sent on an earlier scan
  ignored: number;        // OTPs, offers, balance alerts, failed payments...
  errors: number;
  firstError?: string;
}

export interface InboxScan {
  messages: RawSMS[];
  scanned: number;        // inbox messages looked at
  windowStart: number;    // epoch ms the scan started from
  scanStartedAt: number;
  truncated: boolean;     // stopped at the safety limit
}

/** Stable per-install id; the backend requires it in the x-device-id header. */
export async function getDeviceId(): Promise<string> {
  try {
    const existing = await AsyncStorage.getItem('device_id');
    if (existing) return existing;
  } catch {}
  const id = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  try { await AsyncStorage.setItem('device_id', id); } catch {}
  return id;
}

/** Request READ_SMS permission on Android */
export async function requestSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const granted = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.READ_SMS,
      {
        title: 'PFinanc needs SMS access',
        message:
          'PFinanc looks through your messages for bank, card and UPI alerts. OTPs and personal chats stay on your phone. ' +
          'Messages that look like transactions are sent to your PFinanc server so it can read the amount, date and merchant.',
        buttonNeutral: 'Ask Me Later',
        buttonNegative: 'Deny',
        buttonPositive: 'Allow',
      }
    );
    return granted === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

/** Check if permission was already granted */
export async function checkSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
  } catch {
    return false;
  }
}

function listPage(filter: Record<string, unknown>): Promise<RawSMS[]> {
  return new Promise((resolve, reject) => {
    SmsAndroid.list(
      JSON.stringify(filter),
      (fail: string) => reject(new Error(typeof fail === 'string' ? fail : 'Could not read messages')),
      (_count: number, smsList: string) => {
        try { const parsed = JSON.parse(smsList); resolve(Array.isArray(parsed) ? parsed : []); }
        catch { resolve([]); }
      }
    );
  });
}

export async function getLastScanAt(): Promise<number | null> {
  try { const v = await AsyncStorage.getItem(LAST_SCAN_KEY); return v ? toTimestamp(Number(v)) : null; } catch { return null; }
}
async function setLastScanAt(ts: number) { try { await AsyncStorage.setItem(LAST_SCAN_KEY, String(ts)); } catch {} }

/**
 * Read the inbox page by page and keep messages that could be transactions. Paging matters: the old code took the
 * newest 300 messages and only then filtered, so a busy inbox of OTPs and offers hid weeks of real transactions.
 * After the first scan only messages since the previous successful scan (with a small overlap) are read.
 */
export async function scanInbox(opts: { daysBack?: number; full?: boolean; lastScanAt?: number | null } = {}): Promise<InboxScan> {
  const now = Date.now();
  const windowStart = scanStart(now, opts.daysBack ?? 90, opts.lastScanAt !== undefined ? opts.lastScanAt : await getLastScanAt(), !!opts.full);
  const result: InboxScan = { messages: [], scanned: 0, windowStart, scanStartedAt: now, truncated: false };
  if (!SmsAndroid) return result;

  for (let from = 0; from < MAX_SCANNED; from += PAGE_SIZE) {
    const page = await listPage({ box: 'inbox', minDate: windowStart, indexFrom: from, maxCount: PAGE_SIZE });
    result.scanned += page.length;
    for (const sms of page) {
      if (toTimestamp(sms?.date) !== null && looksLikeTransaction(sms)) result.messages.push(sms);
    }
    if (page.length < PAGE_SIZE) return result;
  }
  result.truncated = true;
  return result;
}

/** Convert raw SMS list into the backend-ready candidates payload */
export function buildCandidatesPayload(smsList: RawSMS[]): SMSCandidate[] {
  const out: SMSCandidate[] = [];
  for (const sms of smsList) {
    const ts = toTimestamp(sms.date);
    if (ts === null) continue;
    out.push({
      // Hash content (not the device-local _id) so the same message dedupes across reinstalls.
      messageHash: hash53(`${sms.address}|${ts}|${sms.body}`),
      sender: String(sms.address ?? ''),
      body: String(sms.body ?? '').slice(0, 1900),
      receivedAt: new Date(ts).toISOString(),
    });
  }
  return out;
}

/**
 * Send candidates to the backend in batches and summarise what happened. A failing batch is recorded and the
 * rest still go.
 */
export async function syncSmsCandidates(candidates: SMSCandidate[]): Promise<SyncSummary> {
  const summary: SyncSummary = { sent: candidates.length, created: 0, duplicates: 0, alreadySeen: 0, ignored: 0, errors: 0 };
  const deviceId = await getDeviceId();
  const BATCH = 40;
  let consecutiveFailures = 0;

  for (let i = 0; i < candidates.length; i += BATCH) {
    const batch = candidates.slice(i, i + BATCH);
    try {
      const res = await apiClient.post('/api/automation/candidates/sync', { candidates: batch }, { 'x-device-id': deviceId });
      consecutiveFailures = 0;
      const results: any[] = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
      for (const r of results) {
        if (r.status === 'CANDIDATE_CREATED') summary.created++;
        else if (r.status === 'IGNORED') summary.ignored++;
        else if (r.status === 'DUPLICATE_EVENT') summary.alreadySeen++;
        else if (r.status === 'DUPLICATE_TRANSACTION') summary.duplicates++;
        else if (r.status === 'ERROR') { summary.errors++; summary.firstError ||= r.error; }
      }
    } catch (e: any) {
      summary.errors += batch.length;
      summary.firstError ||= e?.message || 'Could not reach the server.';
      // The server being unreachable will not fix itself on the next batch.
      if (++consecutiveFailures >= 2) { summary.errors += candidates.length - (i + BATCH); break; }
    }
  }
  return summary;
}

// cyrb53: fast 53-bit string hash (far fewer collisions than a 32-bit hash)
function hash53(str: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

// ── One full scan: read, send only what is new, remember where we got to ────────────────────────

export interface ScanRun {
  scan: InboxScan;
  summary: SyncSummary;
  skippedAlreadySent: number;
}

async function loadSent(): Promise<string[]> {
  try { const v = await AsyncStorage.getItem(SENT_KEY); const a = v ? JSON.parse(v) : []; return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; }
}

/** What the server knows about the last scan and the drafts waiting for approval. */
export async function fetchSyncState(): Promise<{ lastScanAt: string | null; lastScanStartedAt: string | null; latestMessageAt: string | null; pendingDrafts: number | null; lastScanInfo: any } | null> {
  try { const res = await apiClient.get('/api/automation/sync-state'); return res?.data ?? null; } catch { return null; }
}

/**
 * The whole scan, used by the screen and the background task:
 *  - starts from the last successful scan (this phone's record, else the server's after a reinstall), with a small overlap;
 *  - uploads only messages not sent before, so the overlap costs nothing;
 *  - only when every batch got through does it move the "last scan" forward, remember the messages and tell the server.
 */
export async function scanAndSync(opts: { daysBack?: number; full?: boolean; trigger?: 'MANUAL' | 'BACKGROUND' } = {}): Promise<ScanRun> {
  const trigger = opts.trigger ?? 'MANUAL';
  let since: number | null = await getLastScanAt();
  if (since === null && !opts.full) since = lastScanFor(null, await fetchSyncState());
  const scan = await scanInbox({ daysBack: opts.daysBack, full: opts.full, lastScanAt: since });

  const payload = buildCandidatesPayload(scan.messages);
  const sentBefore = await loadSent();
  const { fresh, skipped } = splitUnsent(payload, new Set(sentBefore));
  const summary: SyncSummary = fresh.length > 0
    ? await syncSmsCandidates(fresh)
    : { sent: 0, created: 0, duplicates: 0, alreadySeen: 0, ignored: 0, errors: 0 };

  if (summary.errors === 0) {
    await setLastScanAt(scan.scanStartedAt);
    try { await AsyncStorage.setItem(SENT_KEY, JSON.stringify(mergeHashes(sentBefore, payload.map((c) => c.messageHash)))); } catch {}
    apiClient.post('/api/automation/scan-complete', {
      scanStartedAt: new Date(scan.scanStartedAt).toISOString(), scanned: scan.scanned, matched: scan.messages.length,
      created: summary.created, ignored: summary.ignored, duplicates: summary.duplicates + summary.alreadySeen, errors: 0, trigger,
    }, { 'x-device-id': await getDeviceId() }).catch(() => undefined);
  }
  return { scan, summary, skippedAlreadySent: skipped };
}
