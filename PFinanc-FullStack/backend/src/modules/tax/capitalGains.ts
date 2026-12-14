import { addCycle, fromDay, toDay } from '../subscriptions/detect.js';
import { heldMoreThanYears } from './fy.js';

/** How a security is taxed. EQUITY: listed shares, equity ETFs and equity mutual funds. */
export type TaxClass = 'EQUITY' | 'NON_EQUITY' | 'GOLD_LISTED';
export type Term = 'SHORT' | 'LONG';

export interface InvTxn {
  id: string; accountId: string; securityId: string; symbol: string; name: string; taxClass: TaxClass;
  type: string; date: string; quantity: number; gross: number; fees: number;
}
export interface Lot { txnId: string; date: string; quantity: number; cost: number }
export interface GainRow {
  securityId: string; symbol: string; name: string; taxClass: TaxClass; buyDate: string; sellDate: string;
  quantity: number; buyValue: number; sellValue: number; gain: number; holdingDays: number; term: Term; slab: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const DEBT_NAME = /\b(debt|liquid|gilt|bond|overnight|money market|income fund|credit risk|duration|floater|banking\s*&?\s*psu|treasury|fixed maturity|fmp|arbitrage)\b/i;
const FOREIGN_NAME = /\b(international|global|overseas|nasdaq|s&p ?500|us equity|fund of funds?|fof|world)\b/i;
const GOLD_NAME = /\b(gold|silver)\b/i;

/** Best guess at how a security is taxed. A security can override it with metadata.taxClass. */
export function classifySecurity(s: { security_type?: string; name?: string; metadata?: any }): TaxClass {
  const o = s.metadata?.taxClass;
  if (o === 'EQUITY' || o === 'NON_EQUITY' || o === 'GOLD_LISTED') return o;
  const name = s.name || '';
  if (s.security_type === 'STOCK') return 'EQUITY';
  if (GOLD_NAME.test(name)) return 'GOLD_LISTED';
  if (DEBT_NAME.test(name) && !/arbitrage/i.test(name)) return 'NON_EQUITY';
  if (/arbitrage/i.test(name)) return 'EQUITY';
  if (FOREIGN_NAME.test(name)) return 'NON_EQUITY';
  return 'EQUITY';
}

/** Short or long term, and whether the gain is taxed at the person's slab rate. */
export function termOf(taxClass: TaxClass, bought: string, sold: string): { term: Term; slab: boolean } {
  if (taxClass === 'EQUITY') return { term: heldMoreThanYears(bought, sold, 1) ? 'LONG' : 'SHORT', slab: false };
  if (taxClass === 'GOLD_LISTED') { const long = heldMoreThanYears(bought, sold, 1); return { term: long ? 'LONG' : 'SHORT', slab: !long }; }
  // Non-equity: bought on or after 1 Apr 2023 is always taxed at the slab rate. Older holdings are long term after 24 months.
  if (toDay(bought) >= toDay('2023-04-01')) return { term: 'SHORT', slab: true };
  const long = heldMoreThanYears(bought, sold, 2);
  return { term: long ? 'LONG' : 'SHORT', slab: !long };
}

export interface MatchResult { rows: GainRow[]; open: Array<{ securityId: string; accountId: string; symbol: string; name: string; taxClass: TaxClass; lots: Lot[] }>; warnings: string[] }

/**
 * First in, first out, per demat account and security. Buys and SIPs add lots at cost (amount plus fees); bonus and split units
 * join at zero cost, dated when they arrived. Sales and redemptions use the oldest lots first. A sale with no lots behind it
 * cannot be priced, so it is left out and reported as a warning.
 */
export function matchFifo(txns: InvTxn[]): MatchResult {
  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'SELL' || a.type === 'REDEMPTION' ? 1 : 0) - (b.type === 'SELL' || b.type === 'REDEMPTION' ? 1 : 0));
  const books = new Map<string, { t: InvTxn; lots: Lot[] }>();
  const rows: GainRow[] = [];
  const warnings: string[] = [];
  for (const t of sorted) {
    const key = `${t.accountId}|${t.securityId}`;
    if (!books.has(key)) books.set(key, { t, lots: [] });
    const book = books.get(key)!;
    if (t.type === 'BUY' || t.type === 'SIP') {
      if (t.quantity > 0) book.lots.push({ txnId: t.id, date: t.date, quantity: t.quantity, cost: t.gross + t.fees });
    } else if (t.type === 'BONUS' || t.type === 'SPLIT') {
      if (t.quantity > 0) book.lots.push({ txnId: t.id, date: t.date, quantity: t.quantity, cost: 0 });
    } else if (t.type === 'SELL' || t.type === 'REDEMPTION') {
      let left = t.quantity;
      if (!(left > 0)) continue;
      const perUnitProceeds = (t.gross - t.fees) / t.quantity;
      while (left > 1e-9 && book.lots.length) {
        const lot = book.lots[0];
        const take = Math.min(left, lot.quantity);
        const cost = lot.cost * (take / lot.quantity);
        const proceeds = perUnitProceeds * take;
        const { term, slab } = termOf(t.taxClass, lot.date, t.date);
        rows.push({ securityId: t.securityId, symbol: t.symbol, name: t.name, taxClass: t.taxClass, buyDate: lot.date, sellDate: t.date, quantity: r2(take * 1e4) / 1e4, buyValue: r2(cost), sellValue: r2(proceeds), gain: r2(proceeds - cost), holdingDays: toDay(t.date) - toDay(lot.date), term, slab });
        lot.cost -= cost; lot.quantity -= take; left -= take;
        if (lot.quantity <= 1e-9) book.lots.shift();
      }
      if (left > 1e-6) warnings.push(`${t.name}: sold ${r2(left)} more units on ${t.date} than the buys on record. Add the missing purchase to include this sale.`);
    }
  }
  const open = [...books.values()].filter((b) => b.lots.length).map((b) => ({ securityId: b.t.securityId, accountId: b.t.accountId, symbol: b.t.symbol, name: b.t.name, taxClass: b.t.taxClass, lots: b.lots }));
  return { rows, open, warnings };
}

export interface TaxRates { stcg: number; ltcg: number; exemption: number }
/** Equity rates depend on the date of sale: the July 2024 budget raised them for sales from 23 July 2024. */
export function equityRates(sellDate: string): TaxRates {
  return toDay(sellDate) >= toDay('2024-07-23') ? { stcg: 0.20, ltcg: 0.125, exemption: 125000 } : { stcg: 0.15, ltcg: 0.10, exemption: 100000 };
}
export const exemptionFor = (fy: number) => (fy >= 2024 ? 125000 : 100000);
export const CESS = 0.04;

export interface GainsSummary {
  equity: { shortTerm: number; longTerm: number; shortTermAfterSetOff: number; longTermAfterSetOff: number; exemption: number; exemptionUsed: number; taxableShort: number; taxableLong: number; carryForwardLoss: number; tax: number };
  goldListed: { shortTerm: number; longTerm: number; tax: number };
  nonEquity: { shortTerm: number; longTerm: number; tax: number };
  /** Gains taxed at the person's slab rate (added to their other income): short-term gold and non-equity gains. */
  slabIncome: number;
  flatTax: number;
  cess: number;
  totalTax: number;
  totalGain: number;
}

/**
 * Tax on a year's realised gains under the current rules. Equity: losses are set off (short-term loss against short or long
 * gains, long-term loss only against long gains), then the yearly exemption is taken off long-term gains, then each part is
 * taxed at its rate. Gains that are taxed at the slab rate are returned as `slabIncome` instead of being taxed here.
 * Not covered: indexation, grandfathering of equity bought before 1 Feb 2018, surcharge on these gains, losses brought forward.
 */
export function summarizeGains(rows: GainRow[], fy: number): GainsSummary {
  const sum = (f: (r: GainRow) => boolean) => r2(rows.filter(f).reduce((t, r) => t + r.gain, 0));
  const eq = rows.filter((r) => r.taxClass === 'EQUITY');
  type B = { term: Term; amount: number; rates: TaxRates };
  const buckets: B[] = [];
  for (const r of eq) {
    const rates = equityRates(r.sellDate);
    const b = buckets.find((x) => x.term === r.term && x.rates.stcg === rates.stcg);
    if (b) b.amount += r.gain; else buckets.push({ term: r.term, amount: r.gain, rates });
  }
  const shortRaw = r2(buckets.filter((b) => b.term === 'SHORT').reduce((t, b) => t + b.amount, 0));
  const longRaw = r2(buckets.filter((b) => b.term === 'LONG').reduce((t, b) => t + b.amount, 0));
  // Short-term losses first reduce short-term gains, then long-term gains.
  for (const b of buckets.filter((x) => x.term === 'SHORT' && x.amount < 0)) {
    let loss = -b.amount; b.amount = 0;
    for (const t of [...buckets.filter((x) => x.term === 'SHORT' && x.amount > 0), ...buckets.filter((x) => x.term === 'LONG' && x.amount > 0)]) { const use = Math.min(loss, t.amount); t.amount -= use; loss -= use; }
    b.amount = -loss;
  }
  // Long-term losses reduce long-term gains only.
  for (const b of buckets.filter((x) => x.term === 'LONG' && x.amount < 0)) {
    let loss = -b.amount; b.amount = 0;
    for (const t of buckets.filter((x) => x.term === 'LONG' && x.amount > 0)) { const use = Math.min(loss, t.amount); t.amount -= use; loss -= use; }
    b.amount = -loss;
  }
  const carry = r2(buckets.filter((b) => b.amount < 0).reduce((t, b) => t - b.amount, 0));
  const exemption = exemptionFor(fy);
  let room = exemption, used = 0;
  for (const b of buckets.filter((x) => x.term === 'LONG' && x.amount > 0).sort((a, c) => c.rates.ltcg - a.rates.ltcg)) {
    const use = Math.min(room, b.amount); b.amount -= use; room -= use; used += use;
  }
  let eqTax = 0, taxableShort = 0, taxableLong = 0;
  for (const b of buckets) {
    if (b.amount <= 0) continue;
    if (b.term === 'SHORT') { eqTax += b.amount * b.rates.stcg; taxableShort += b.amount; } else { eqTax += b.amount * b.rates.ltcg; taxableLong += b.amount; }
  }
  const afterShort = r2(buckets.filter((b) => b.term === 'SHORT').reduce((t, b) => t + Math.max(0, b.amount), 0));
  const afterLong = r2(buckets.filter((b) => b.term === 'LONG').reduce((t, b) => t + Math.max(0, b.amount), 0) + used);

  const gold = rows.filter((r) => r.taxClass === 'GOLD_LISTED');
  const goldLong = r2(gold.filter((r) => r.term === 'LONG').reduce((t, r) => t + r.gain, 0));
  const goldShort = r2(gold.filter((r) => r.term === 'SHORT').reduce((t, r) => t + r.gain, 0));
  const goldTax = Math.max(0, goldLong) * 0.125;
  const non = rows.filter((r) => r.taxClass === 'NON_EQUITY');
  const nonLong = r2(non.filter((r) => !r.slab).reduce((t, r) => t + r.gain, 0));
  const nonSlab = r2(non.filter((r) => r.slab).reduce((t, r) => t + r.gain, 0));
  const nonTax = Math.max(0, nonLong) * 0.125;

  const flat = r2(eqTax + goldTax + nonTax);
  const cess = r2(flat * CESS);
  return {
    equity: { shortTerm: shortRaw, longTerm: longRaw, shortTermAfterSetOff: afterShort, longTermAfterSetOff: afterLong, exemption, exemptionUsed: r2(used), taxableShort: r2(taxableShort), taxableLong: r2(taxableLong), carryForwardLoss: carry, tax: r2(eqTax) },
    goldListed: { shortTerm: goldShort, longTerm: goldLong, tax: r2(goldTax) },
    nonEquity: { shortTerm: nonSlab, longTerm: nonLong, tax: r2(nonTax) },
    slabIncome: r2(Math.max(0, goldShort) + Math.max(0, nonSlab)),
    flatTax: flat, cess, totalTax: r2(flat + cess), totalGain: sum(() => true),
  };
}

export const daysToLongTerm = (taxClass: TaxClass, bought: string, today: string): number => {
  const years = taxClass === 'NON_EQUITY' ? 2 : 1;
  let d = bought; for (let i = 0; i < years; i++) d = addCycle(d, 'YEARLY');
  return Math.max(0, toDay(d) + 1 - toDay(today));
};
export { fromDay };
