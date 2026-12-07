import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { apiClient } from '../api/client';
import { checkSmsPermission, fetchSyncState, scanAndSync } from '../api/smsService';
import { loadLastRun, loadNotified, loadSettings, saveLastRun, saveNotified } from './autoScanSettings';
import { configureNotifications, notifyDrafts, notifyReport } from './notify';
import { shouldNotifyDrafts, shouldRun } from './schedule';

export const SMS_TASK = 'pfinanc-background-scan';

export interface BackgroundOutcome { ran: boolean; reason: string }

/**
 * One background wake-up. Scans new SMS, makes sure last week's and last month's report exist, and tells the person about
 * drafts to approve and new reports. Never throws: a failure is recorded for the settings screen and the task reports success
 * so Android keeps scheduling it.
 */
export async function runBackgroundWork(now = Date.now(), force = false): Promise<BackgroundOutcome> {
  const settings = await loadSettings();
  const last = await loadLastRun();
  if (!force) {
    const due = shouldRun(settings, last?.at ?? null, now);
    if (!due.run) return { ran: false, reason: due.reason };
  }
  if (!(await AsyncStorage.getItem('auth_token'))) return { ran: false, reason: 'not signed in' };

  const record = { at: now, trigger: 'BACKGROUND' as const, scanned: 0, matched: 0, created: 0, pending: null as number | null };
  try {
    if (!(await checkSmsPermission())) throw new Error('SMS permission is not granted. Open PFinanc, go to Automation & SMS and allow it.');
    const run = await scanAndSync({ trigger: 'BACKGROUND' });
    record.scanned = run.scan.scanned; record.matched = run.scan.messages.length; record.created = run.summary.created;
    if (run.summary.errors > 0) throw new Error(run.summary.firstError || 'Some messages could not be sent to the server.');

    const memory = await loadNotified();
    const state = await fetchSyncState();
    record.pending = state?.pendingDrafts ?? null;

    if (settings.notifyDrafts) {
      if (shouldNotifyDrafts(record.pending, memory.drafts, now) && (await notifyDrafts(record.pending as number, now))) memory.drafts = { count: record.pending as number, at: now };
      else if (!record.pending) memory.drafts = { count: 0, at: now }; // everything approved: the next arrival should notify again
    }
    if (settings.notifyReports) {
      try {
        await apiClient.post('/api/reports/ensure', {});             // creates the last complete week/month if missing, once
        const st = (await apiClient.get('/api/reports/status'))?.data || {};
        for (const kind of ['weekly', 'monthly'] as const) {
          const r = st[kind];
          const key = kind === 'weekly' ? 'weeklyId' : 'monthlyId';
          if (r?.id && r.id !== memory[key]) {
            if (memory[key] !== undefined || last) { if (await notifyReport(kind, r.headline || 'Open it to see how you spent.', now)) memory[key] = r.id; }
            else memory[key] = r.id; // first ever run: do not announce an old report as new
          }
        }
      } catch { /* reports are a bonus: a failure must not fail the scan */ }
    }
    await saveNotified(memory);
    await saveLastRun({ ...record, ok: true });
    return { ran: true, reason: 'ok' };
  } catch (e: any) {
    await saveLastRun({ ...record, ok: false, error: String(e?.message || e).slice(0, 200) });
    return { ran: true, reason: 'failed' };
  }
}

if (Platform.OS === 'android') {
  configureNotifications();
  // Must be defined when the JavaScript bundle loads (before any screen), so Android can start it with the app closed.
  if (!TaskManager.isTaskDefined(SMS_TASK)) {
    TaskManager.defineTask(SMS_TASK, async () => {
      try { await runBackgroundWork(); return BackgroundTask.BackgroundTaskResult.Success; }
      catch { return BackgroundTask.BackgroundTaskResult.Failed; }
    });
  }
}

/** Android wakes the task at least every 15 minutes at best, so this only sets how often to be considered; the schedule decides. */
export async function syncBackgroundRegistration(enabled: boolean): Promise<'registered' | 'unregistered' | 'unavailable'> {
  if (Platform.OS !== 'android') return 'unavailable';
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(SMS_TASK);
    if (enabled) {
      if ((await BackgroundTask.getStatusAsync()) === BackgroundTask.BackgroundTaskStatus.Restricted) return 'unavailable';
      if (!registered) await BackgroundTask.registerTaskAsync(SMS_TASK, { minimumInterval: 60 });
      return 'registered';
    }
    if (registered) await BackgroundTask.unregisterTaskAsync(SMS_TASK);
    return 'unregistered';
  } catch { return 'unavailable'; }
}
