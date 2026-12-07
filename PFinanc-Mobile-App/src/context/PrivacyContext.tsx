import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { balance as fmtBalance, maskText } from '../utils/money';
import { EyeAction, REVEAL_MS, effectiveHidden, eyeAction, interpretAuth } from '../utils/privacyLogic';

const KEY = 'privacy_hide_balances';

interface PrivacyValue {
  ready: boolean;
  /** The setting: hide balances and portfolio values until a fingerprint scan. */
  hideBalances: boolean;
  /** What screens should do right now: setting on and not currently revealed. */
  hidden: boolean;
  /** Turning hiding off needs a fingerprint (or screen lock); turning it on never does. Resolves true when the change was made. */
  setHideBalances: (on: boolean) => Promise<boolean>;
  reveal: () => Promise<boolean>;
  hide: () => void;
  /** The eye icon: reveal with a scan, hide again, or switch hiding on. */
  pressEye: () => Promise<EyeAction>;
  eye: EyeAction;
  /** A balance or portfolio figure, masked when hidden. */
  money: (n: number | null | undefined, opts?: { decimals?: number; sign?: boolean; abs?: boolean }) => string;
  /** Free text (AI replies) with rupee amounts masked when hidden. */
  text: (s: string) => string;
}

const Ctx = createContext<PrivacyValue>({
  ready: false, hideBalances: true, hidden: true, setHideBalances: async () => false, reveal: async () => false, hide: () => {}, pressEye: async () => 'reveal', eye: 'reveal',
  money: (n) => fmtBalance(n, true), text: (s) => maskText(s, true),
});
export const usePrivacy = () => useContext(Ctx);

const confirm = (title: string, message: string, yes: string) =>
  new Promise<boolean>((resolve) => Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel', onPress: () => resolve(false) }, { text: yes, onPress: () => resolve(true) }], { cancelable: true, onDismiss: () => resolve(false) }));

/** Fingerprint, face or screen lock. With none on the phone there is nothing to check, so the person must confirm it is them. */
async function verify(why: string): Promise<boolean> {
  if (Platform.OS === 'web') return true; // browsers have no biometrics (development only)
  try {
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: why, cancelLabel: 'Cancel', fallbackLabel: 'Use screen lock' });
    const outcome = interpretAuth(result as { success: boolean; error?: string });
    if (outcome === 'ok') return true;
    if (outcome === 'unavailable') return confirm('No fingerprint or screen lock', 'This phone has no fingerprint or screen lock set up, so balances cannot be protected. Show them anyway?', 'Show');
    return false;
  } catch {
    return false;
  }
}

export const PrivacyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [hideBalances, setHideState] = useState(true);   // hidden by default, also until the saved choice has loaded
  const [revealed, setRevealed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((v) => { if (v === '0') setHideState(false); }).catch(() => undefined).finally(() => setReady(true));
  }, []);

  const hide = useCallback(() => { if (timer.current) clearTimeout(timer.current); setRevealed(false); }, []);

  // Never leave balances showing after the app is left.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s !== 'active') hide(); });
    return () => { sub.remove(); if (timer.current) clearTimeout(timer.current); };
  }, [hide]);

  const reveal = useCallback(async () => {
    if (!(await verify('Show your balances'))) return false;
    setRevealed(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setRevealed(false), REVEAL_MS);
    return true;
  }, []);

  const setHideBalances = useCallback(async (on: boolean) => {
    if (!on && !(await verify('Turn off balance hiding'))) return false;
    setHideState(on);
    setRevealed(false);
    AsyncStorage.setItem(KEY, on ? '1' : '0').catch(() => undefined);
    return true;
  }, []);

  const eye = eyeAction(hideBalances, revealed);
  const pressEye = useCallback(async (): Promise<EyeAction> => {
    const action = eyeAction(hideBalances, revealed);
    if (action === 'reveal') await reveal();
    else if (action === 'rehide') hide();
    else await setHideBalances(true);
    return action;
  }, [hideBalances, revealed, reveal, hide, setHideBalances]);

  const hidden = effectiveHidden(hideBalances, revealed);
  const value = useMemo<PrivacyValue>(() => ({
    ready, hideBalances, hidden, setHideBalances, reveal, hide, pressEye, eye,
    money: (n, opts) => fmtBalance(n, hidden, opts), text: (s) => maskText(s, hidden),
  }), [ready, hideBalances, hidden, setHideBalances, reveal, hide, pressEye, eye]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};
