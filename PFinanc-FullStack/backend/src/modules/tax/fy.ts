import { addCycle, toDay } from '../subscriptions/detect.js';

/** Indian financial year: 1 April to 31 March. `fy` is the year it starts in (2025 means FY 2025-26). */
export const fyStartOf = (ymd: string) => { const [y, m] = ymd.split('-').map(Number); return m >= 4 ? y : y - 1; };
export const fyRange = (fy: number) => ({ from: `${fy}-04-01`, to: `${fy + 1}-03-31` });
export const fyLabel = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
export const monthsAfter = (ymd: string, months: number) => { let d = ymd; for (let i = 0; i < Math.floor(months / 12); i++) d = addCycle(d, 'YEARLY'); return d; };
/** True when `sold` is more than `years` whole years after `bought` (the "more than 12 months" test). */
export const heldMoreThanYears = (bought: string, sold: string, years: number) => toDay(sold) > toDay(monthsAfter(bought, years * 12));
export const parseFy = (v: unknown, today: string) => {
  if (v === undefined || v === '' || v === null) return fyStartOf(today);
  const n = Number(v);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) throw Object.assign(new Error('Financial year must be the starting year, like 2025 for FY 2025-26.'), { status: 400, code: 'INVALID_FY' });
  return n;
};
