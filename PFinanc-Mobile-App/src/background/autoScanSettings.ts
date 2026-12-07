import AsyncStorage from '@react-native-async-storage/async-storage';
import { DraftNotifyMemory, ScanMode } from './schedule';

export interface AutoScanSettings {
  enabled: boolean;
  mode: ScanMode;
  intervalHours: 3 | 6 | 12 | 24;
  notifyDrafts: boolean;   // "N transactions need your approval"
  notifyReports: boolean;  // "Your weekly / monthly report is ready"
}
export const DEFAULT_AUTO_SCAN: AutoScanSettings = { enabled: false, mode: 'INTERVAL', intervalHours: 6, notifyDrafts: true, notifyReports: true };

export interface LastRun {
  at: number; ok: boolean; trigger: 'BACKGROUND' | 'MANUAL';
  scanned: number; matched: number; created: number; pending: number | null; error?: string;
}
export interface NotifyMemory { drafts: DraftNotifyMemory | null; weeklyId?: string; monthlyId?: string }

const SETTINGS = 'auto_scan_settings';
const LAST_RUN = 'auto_scan_last_run';
const NOTIFIED = 'auto_scan_notified';

/** Stored values come from disk, so they are checked rather than trusted. */
export function sanitizeSettings(raw: unknown): AutoScanSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<AutoScanSettings>;
  return {
    enabled: r.enabled === true,
    mode: r.mode === 'NIGHTLY' ? 'NIGHTLY' : 'INTERVAL',
    intervalHours: ([3, 6, 12, 24] as const).includes(r.intervalHours as 3) ? (r.intervalHours as 3 | 6 | 12 | 24) : DEFAULT_AUTO_SCAN.intervalHours,
    notifyDrafts: r.notifyDrafts !== false,
    notifyReports: r.notifyReports !== false,
  };
}

const read = async <T,>(key: string): Promise<T | null> => { try { const v = await AsyncStorage.getItem(key); return v ? (JSON.parse(v) as T) : null; } catch { return null; } };
const write = async (key: string, value: unknown) => { try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch {} };

export const loadSettings = async () => sanitizeSettings(await read(SETTINGS));
export const saveSettings = (s: AutoScanSettings) => write(SETTINGS, s);
export const loadLastRun = () => read<LastRun>(LAST_RUN);
export const saveLastRun = (r: LastRun) => write(LAST_RUN, r);
export const loadNotified = async (): Promise<NotifyMemory> => ({ drafts: null, ...((await read<NotifyMemory>(NOTIFIED)) || {}) });
export const saveNotified = (m: NotifyMemory) => write(NOTIFIED, m);
