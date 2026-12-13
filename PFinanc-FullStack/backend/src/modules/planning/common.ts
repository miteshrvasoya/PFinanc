import { Cycle, addCycle, toDay, fromDay } from '../subscriptions/detect.js';

export const bad = (code: string, message: string, status = 400) => Object.assign(new Error(message), { status, code });
export const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
export const money = (v: unknown, label: string, { allowZero = false, max = 1e10 } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0) || n > max) throw bad('INVALID_AMOUNT', `${label} must be ${allowZero ? 'zero or more' : 'more than zero'}.`);
  return Math.round(n * 100) / 100;
};
export const daysBetween = (from: string, to: string) => toDay(to) - toDay(from);

/** The next date on or after `from` that falls on day-of-month `day` (clamped to the month's length). */
export function nextDayOfMonth(day: number, from: string): string {
  const [y, m, d] = from.split('-').map(Number);
  const make = (yy: number, mm: number) => {
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  };
  const thisMonth = make(y, m);
  if (toDay(thisMonth) >= toDay(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)) return thisMonth;
  return m === 12 ? make(y + 1, 1) : make(y, m + 1);
}

/** Next occurrence of a monthly/quarterly/yearly schedule that started on `anchor`, on or after `from`. */
export function nextOccurrence(anchor: string, cycle: Cycle, from: string): string {
  let n = anchor;
  for (let i = 0; i < 1200 && toDay(n) < toDay(from); i++) n = addCycle(n, cycle);
  return n;
}
export { addCycle, fromDay, toDay };
export type { Cycle };
