import { CESS } from './capitalGains.js';

export type Regime = 'NEW' | 'OLD';
export interface Slab { upTo: number; rate: number }

// Slabs for individuals under 60, FY 2025-26 (assessment year 2026-27). Check them again when the Budget changes them.
export const NEW_SLABS: Slab[] = [{ upTo: 400000, rate: 0 }, { upTo: 800000, rate: 0.05 }, { upTo: 1200000, rate: 0.10 }, { upTo: 1600000, rate: 0.15 }, { upTo: 2000000, rate: 0.20 }, { upTo: 2400000, rate: 0.25 }, { upTo: Infinity, rate: 0.30 }];
export const OLD_SLABS: Slab[] = [{ upTo: 250000, rate: 0 }, { upTo: 500000, rate: 0.05 }, { upTo: 1000000, rate: 0.20 }, { upTo: Infinity, rate: 0.30 }];
export const LIMITS = { c80: 150000, npsSelf: 50000, homeLoanInterest: 200000, stdNew: 75000, stdOld: 50000 };

const r0 = (n: number) => Math.round(n);
export function slabTax(taxable: number, slabs: Slab[]): number {
  let tax = 0, prev = 0;
  for (const s of slabs) { if (taxable > prev) tax += (Math.min(taxable, s.upTo) - prev) * s.rate; prev = s.upTo; }
  return tax;
}
const surchargeRate = (income: number, regime: Regime) => (income > 50000000 ? (regime === 'NEW' ? 0.25 : 0.37) : income > 20000000 ? 0.25 : income > 10000000 ? 0.15 : income > 5000000 ? 0.10 : 0);

export interface Deductions { c80: number; d80: number; d80Limit: number; npsSelf: number; npsEmployer: number; homeLoanInterest: number; hra: number; other: number }
export interface TaxInput { gross: number; deductions: Deductions; /** gains taxed at slab rates, added to income */ slabGains: number; /** tax already worked out at special rates */ specialTax: number }
export interface RegimeResult {
  regime: Regime; gross: number; standardDeduction: number; deductionsUsed: number; taxableIncome: number;
  slabTax: number; rebate: number; surcharge: number; cess: number; specialTax: number; totalTax: number; effectiveRate: number;
}

/**
 * Income tax for one regime. The 87A rebate is taken against slab tax only (it does not cover tax at special rates).
 * Surcharge is the plain rate with no marginal relief, so it is a little high just above each threshold.
 */
export function computeRegime(regime: Regime, i: TaxInput): RegimeResult {
  const d = i.deductions;
  const income = i.gross + Math.max(0, i.slabGains);
  const std = regime === 'NEW' ? LIMITS.stdNew : LIMITS.stdOld;
  const used = regime === 'NEW' ? d.npsEmployer
    : d.hra + Math.min(d.homeLoanInterest, LIMITS.homeLoanInterest) + Math.min(d.c80, LIMITS.c80) + Math.min(d.npsSelf, LIMITS.npsSelf) + d.npsEmployer + Math.min(d.d80, d.d80Limit) + d.other;
  const taxable = Math.max(0, income - std - used);
  let tax = slabTax(taxable, regime === 'NEW' ? NEW_SLABS : OLD_SLABS);
  let rebate = 0;
  if (regime === 'NEW') {
    if (taxable <= 1200000) rebate = tax;
    else rebate = Math.max(0, tax - (taxable - 1200000)); // marginal relief just above 12 lakh
  } else if (taxable <= 500000) rebate = Math.min(tax, 12500);
  const afterRebate = tax - rebate;
  const sur = afterRebate * surchargeRate(taxable, regime);
  const cess = (afterRebate + sur + i.specialTax) * CESS;
  const total = afterRebate + sur + i.specialTax + cess;
  return { regime, gross: r0(income), standardDeduction: std, deductionsUsed: r0(used), taxableIncome: r0(taxable), slabTax: r0(tax), rebate: r0(rebate), surcharge: r0(sur), cess: r0(cess), specialTax: r0(i.specialTax), totalTax: r0(total), effectiveRate: income > 0 ? Math.round((total / income) * 1000) / 10 : 0 };
}

/** Where saving more would reduce old-regime tax: the room left in each limit and what filling it saves. */
export function opportunities(i: TaxInput, base: RegimeResult) {
  const d = i.deductions;
  const out: Array<{ key: string; label: string; room: number; taxSaved: number; tip: string }> = [];
  const tryWith = (patch: Partial<Deductions>) => base.totalTax - computeRegime('OLD', { ...i, deductions: { ...d, ...patch } }).totalTax;
  const c80Room = Math.max(0, LIMITS.c80 - d.c80);
  if (c80Room > 0) out.push({ key: '80C', label: 'Section 80C', room: c80Room, taxSaved: r0(tryWith({ c80: LIMITS.c80 })), tip: 'ELSS funds, PPF, EPF, tax-saver FD, life insurance premium, home loan principal.' });
  const npsRoom = Math.max(0, LIMITS.npsSelf - d.npsSelf);
  if (npsRoom > 0) out.push({ key: '80CCD1B', label: 'NPS (extra, 80CCD(1B))', room: npsRoom, taxSaved: r0(tryWith({ npsSelf: LIMITS.npsSelf })), tip: 'Up to ₹50,000 over and above the 80C limit.' });
  const dRoom = Math.max(0, d.d80Limit - d.d80);
  if (dRoom > 0) out.push({ key: '80D', label: 'Health insurance (80D)', room: dRoom, taxSaved: r0(tryWith({ d80: d.d80Limit })), tip: 'Premiums for you, your family and your parents.' });
  return out.filter((o) => o.taxSaved > 0).sort((a, b) => b.taxSaved - a.taxSaved);
}

/** Advance tax is due when the year's tax is ₹10,000 or more. Cumulative share paid by each date. */
export function advanceTaxSchedule(fy: number, totalTax: number) {
  if (totalTax < 10000) return [];
  return [[`${fy}-06-15`, 0.15], [`${fy}-09-15`, 0.45], [`${fy}-12-15`, 0.75], [`${fy + 1}-03-15`, 1]].map(([date, share]) => ({ date: date as string, cumulativePercent: (share as number) * 100, cumulativeAmount: r0(totalTax * (share as number)) }));
}
