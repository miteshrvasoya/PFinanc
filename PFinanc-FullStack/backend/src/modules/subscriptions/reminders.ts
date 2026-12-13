import { toDay } from './detect.js';

/** Pure rules for renewal reminders, so they can be tested without a database. */
export interface RemindableSub { id: string; name: string; amount: number; status: string; nextDue: string | null; remindDays: number; paymentMethod?: string }

export const REMIND_CHOICES = [0, 1, 3, 5, 7, 14];

/** Whole days from `today` to the due date (negative once it has passed). */
export const daysUntil = (due: string, today: string) => toDay(due) - toDay(today);

/** A reminder is due when the charge is within the chosen number of days and has not passed yet. */
export function remindersDue<T extends RemindableSub>(subs: T[], today: string): Array<T & { inDays: number }> {
  return subs
    .filter((s) => s.status === 'ACTIVE' && s.nextDue && s.remindDays > 0)
    .map((s) => ({ ...s, inDays: daysUntil(s.nextDue!, today) }))
    .filter((s) => s.inDays >= 0 && s.inDays <= s.remindDays)
    .sort((a, b) => a.inDays - b.inDays);
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
export const whenWord = (inDays: number) => (inDays === 0 ? 'today' : inDays === 1 ? 'tomorrow' : `in ${inDays} days`);

export function reminderText(s: { name: string; amount: number; inDays: number; paymentMethod?: string }) {
  const how = s.paymentMethod === 'UPI' ? 'UPI autopay' : s.paymentMethod === 'CARD' ? 'card autopay' : s.paymentMethod === 'AUTOPAY' ? 'autopay' : 'payment';
  return {
    title: `${s.name} renews ${whenWord(s.inDays)}`,
    body: `${inr(s.amount)} will be charged ${whenWord(s.inDays)} (${how}). Keep the balance ready, or cancel it now if you no longer need it.`,
  };
}
