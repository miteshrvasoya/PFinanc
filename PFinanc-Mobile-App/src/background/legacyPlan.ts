// Pure: when the family-safety reminders fire. No native modules, so it can be tested with tsx.
export const ID_PREFIX = 'legacy-reminder-';
const DAY = 86_400_000;

export interface SwitchTimes { enabled: boolean; checkInDueAt: string; releaseAt: string }
export interface Reminder { id: string; at: Date; title: string; body: string }

/** Pure: up to three reminders still in the future. 3 days before the check-in is due, when it is due, and 2 days before the family gets access. */
export function reminderPlan(sw: SwitchTimes | null | undefined, now: number): Reminder[] {
  if (!sw || !sw.enabled) return [];
  const due = Date.parse(sw.checkInDueAt);
  const release = Date.parse(sw.releaseAt);
  if (!Number.isFinite(due) || !Number.isFinite(release)) return [];
  const days = Math.max(1, Math.round((release - due) / DAY));
  const list: Reminder[] = [
    { id: `${ID_PREFIX}1`, at: new Date(due - 3 * DAY), title: 'Check-in due in 3 days', body: 'Open PFinanc to confirm you are fine. It keeps your family asset map private.' },
    { id: `${ID_PREFIX}2`, at: new Date(due), title: 'Please confirm you are fine', body: `Open PFinanc. If you do not, your family can open your asset map in ${days} days.` },
    { id: `${ID_PREFIX}3`, at: new Date(release - 2 * DAY), title: 'Your family can open your asset map in 2 days', body: 'Open PFinanc and tap "I am fine" to stop that.' },
  ];
  return list.filter((r) => r.at.getTime() > now + 60_000);
}
