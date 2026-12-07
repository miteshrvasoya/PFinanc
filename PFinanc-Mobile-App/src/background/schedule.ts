/**
 * When the background scan should run and when a notification may be shown. Pure (times are epoch ms, hours are the
 * phone's local time), so every rule is testable. Android decides when a background task actually wakes up; these rules
 * decide what to do when it does.
 */

export type ScanMode = 'INTERVAL' | 'NIGHTLY';
export interface ScheduleSettings { enabled: boolean; mode: ScanMode; intervalHours: number }

const HOUR = 3_600_000;
export const NIGHT_START_HOUR = 22;   // "nightly" runs once between 10 PM and 6 AM
export const NIGHT_END_HOUR = 6;
export const QUIET_START_HOUR = 22;   // no notification sounds between 10 PM and 7 AM; they wait until 8 AM
export const QUIET_END_HOUR = 7;
export const DELIVER_HOUR = 8;
const EARLY_SLACK = 10 * 60_000;      // the OS wakes tasks a little early or late; do not skip a run for that
export const REMIND_AGAIN_MS = 12 * HOUR;

const hourOf = (t: number) => new Date(t).getHours();
export const inNightWindow = (t: number) => hourOf(t) >= NIGHT_START_HOUR || hourOf(t) < NIGHT_END_HOUR;

/** 10 PM of the night that `t` belongs to (after midnight still counts as the night that began the evening before). */
export function nightStart(t: number): number {
  const d = new Date(t);
  if (d.getHours() < NIGHT_END_HOUR) d.setDate(d.getDate() - 1);
  d.setHours(NIGHT_START_HOUR, 0, 0, 0);
  return d.getTime();
}

export function shouldRun(s: ScheduleSettings, lastRunAt: number | null, now: number): { run: boolean; reason: string } {
  if (!s.enabled) return { run: false, reason: 'off' };
  const last = lastRunAt !== null && lastRunAt <= now ? lastRunAt : null; // a clock set back must not block scans for days
  if (s.mode === 'NIGHTLY') {
    if (!inNightWindow(now)) return { run: false, reason: 'waiting for night' };
    return last === null || last < nightStart(now) ? { run: true, reason: 'first run of the night' } : { run: false, reason: 'already ran tonight' };
  }
  const gap = Math.max(1, s.intervalHours) * HOUR - EARLY_SLACK;
  return last === null || now - last >= gap ? { run: true, reason: 'interval elapsed' } : { run: false, reason: 'not due yet' };
}

/** null: show it now. Otherwise the time (8 AM local) to deliver it, so it does not buzz in the night. */
export function notificationAt(now: number): number | null {
  const h = hourOf(now);
  if (h >= QUIET_END_HOUR && h < QUIET_START_HOUR) return null;
  const d = new Date(now);
  if (h >= QUIET_START_HOUR) d.setDate(d.getDate() + 1);
  d.setHours(DELIVER_HOUR, 0, 0, 0);
  return d.getTime();
}

export interface DraftNotifyMemory { count: number; at: number }

/** Tell the person about waiting drafts when there are more than last time, or as a reminder after 12 hours. Never nag in between. */
export function shouldNotifyDrafts(pending: number | null, mem: DraftNotifyMemory | null, now: number): boolean {
  if (!pending || pending <= 0) return false;
  if (!mem || mem.count <= 0) return true;
  if (pending > mem.count) return true;
  return now - mem.at >= REMIND_AGAIN_MS;
}

/** Plain-language line for the settings screen. */
export function describeSchedule(s: ScheduleSettings): string {
  if (!s.enabled) return 'Off. Messages are scanned only when you open this screen.';
  return s.mode === 'NIGHTLY'
    ? 'Once each night (between 10 PM and 6 AM), when your phone allows background work.'
    : `About every ${s.intervalHours} hours, when your phone allows background work.`;
}
