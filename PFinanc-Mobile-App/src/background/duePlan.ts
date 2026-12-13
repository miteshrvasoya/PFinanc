// Pure: when reminders for insurance premiums, card bills, EMIs, rent and FD maturities fire. No native modules, so it can be tested with tsx.
export const DUE_ID_PREFIX = 'due-';
export const REMIND_HOUR = 9;
export const MAX_SCHEDULED = 40;

export interface DueItem { id: string; kind: string; title: string; amount: number; direction: 'OUT' | 'IN'; date: string; remindDays: number }
export interface DueReminder { id: string; at: Date; title: string; body: string }

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const when = (d: number) => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

/** One reminder per item, at 9 AM, `remindDays` before. Subscriptions have their own reminders, so they are skipped here. */
export function dueReminderPlan(items: DueItem[] | null | undefined, now: number): DueReminder[] {
  const out: DueReminder[] = [];
  for (const i of items || []) {
    if (i.kind === 'SUBSCRIPTION' || !(i.remindDays > 0)) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(i.date);
    if (!m) continue;
    const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - i.remindDays, REMIND_HOUR, 0, 0, 0);
    if (!(at.getTime() > now + 60_000)) continue;
    const out_ = i.direction === 'OUT';
    out.push({
      id: `${DUE_ID_PREFIX}${i.kind}-${i.id}-${i.date}`, at,
      title: `${i.title} ${out_ ? 'is due' : 'arrives'} ${when(i.remindDays)}`,
      body: `${inr(i.amount)} ${out_ ? 'to pay' : 'expected'}.${out_ ? ' Keep the balance ready.' : ''}`,
    });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, MAX_SCHEDULED);
}
