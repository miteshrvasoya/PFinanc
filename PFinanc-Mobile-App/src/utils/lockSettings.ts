/** App-lock settings and the rule for when the app locks itself again. The rule is pure so it can be tested without a phone. */
export interface LockSettings {
  /** Ask for fingerprint / face / device PIN when the app opens and after it was away. */
  enabled: boolean;
  /** How long the app may stay in the background before it asks again. 0 = every time. */
  graceSeconds: number;
}

export const DEFAULT_LOCK: LockSettings = { enabled: true, graceSeconds: 0 };
export const GRACE_CHOICES: Array<[number, string]> = [[0, 'Every time'], [30, 'After 30 seconds'], [60, 'After 1 minute'], [300, 'After 5 minutes']];
const KEY = 'app_lock_settings';

/** True when the app has been away long enough that the person must unlock it again. */
export function shouldRelock(s: LockSettings, backgroundedAt: number | null, now: number): boolean {
  if (!s.enabled || backgroundedAt == null) return false;
  return now - backgroundedAt >= s.graceSeconds * 1000;
}

export function parseLockSettings(raw: string | null): LockSettings {
  if (!raw) return DEFAULT_LOCK;
  try {
    const v = JSON.parse(raw);
    const grace = Number(v.graceSeconds);
    return { enabled: v.enabled !== false, graceSeconds: GRACE_CHOICES.some(([g]) => g === grace) ? grace : DEFAULT_LOCK.graceSeconds };
  } catch { return DEFAULT_LOCK; }
}

export const loadLockSettings = async (): Promise<LockSettings> => {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  return parseLockSettings(await AsyncStorage.getItem(KEY).catch(() => null));
};
export const saveLockSettings = async (s: LockSettings) => {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  await AsyncStorage.setItem(KEY, JSON.stringify(s));
};
