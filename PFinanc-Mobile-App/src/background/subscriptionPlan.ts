// Pure: when renewal reminders for subscriptions and autopays fire. No native modules, so it can be tested with tsx.
export const SUB_ID_PREFIX = 'sub-renew-';
export const REMIND_HOUR = 9;          // local time
export const MAX_SCHEDULED = 50;       // iOS keeps at most 64 local notifications in total

export interface PlanSub { id: string; name: string; amount: number; status: string; nextDue: string | null; remindDays: number; paymentMethod?: string }
export interface SubReminder { id: string; at: Date; title: string; body: string }

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const when = (d: number) => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

/** One reminder per active subscription: 9 AM, `remindDays` before the charge. Reminders that are already in the past are left out. */
export function subscriptionReminderPlan(subs: PlanSub[] | null | undefined, now: number): SubReminder[] {
  const out: SubReminder[] = [];
  for (const s of subs || []) {
    if (s.status !== 'ACTIVE' || !s.nextDue || !(s.remindDays > 0)) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.nextDue);
    if (!m) continue;
    const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - s.remindDays, REMIND_HOUR, 0, 0, 0);
    if (!(at.getTime() > now + 60_000)) continue;
    const how = s.paymentMethod === 'UPI' ? 'UPI autopay' : s.paymentMethod === 'CARD' ? 'card autopay' : s.paymentMethod === 'AUTOPAY' ? 'autopay' : 'payment';
    out.push({
      id: `${SUB_ID_PREFIX}${s.id}`, at,
      title: `${s.name} renews ${when(s.remindDays)}`,
      body: `${inr(s.amount)} will be charged ${when(s.remindDays)} (${how}). Keep the balance ready, or cancel it now if you no longer need it.`,
    });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, MAX_SCHEDULED);
}
