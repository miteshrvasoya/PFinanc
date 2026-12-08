/**
 * Finds subscriptions and autopays in a list of expenses, and flags leaks. Pure functions (no database), so every rule is testable.
 * Numbers come from the ledger; nothing here is estimated by a model.
 */

export type Cycle = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
export type PayMethod = 'UPI' | 'CARD' | 'AUTOPAY' | 'OTHER';

export interface Charge {
  date: string;            // YYYY-MM-DD
  amount: number;
  merchant?: string | null;
  description?: string | null;
  accountType?: string | null;
}

export interface Detected {
  key: string;
  name: string;
  category: string | null;
  amount: number;          // latest charge
  cycle: Cycle;
  paymentMethod: PayMethod;
  occurrences: number;
  firstCharged: string;
  lastCharged: string;
  nextDue: string;
  confidence: 'high' | 'medium';
  previousAmount: number | null;   // typical amount before the latest, when the price changed
}

// ── dates ────────────────────────────────────────────────────────────────────
const DAY = 86_400_000;
export const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const fromDay = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);

export function addCycle(iso: string, cycle: Cycle): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (cycle === 'WEEKLY') return fromDay(toDay(iso) + 7);
  const months = cycle === 'MONTHLY' ? 1 : cycle === 'QUARTERLY' ? 3 : cycle === 'HALF_YEARLY' ? 6 : 12;
  const day = d.getUTCDate();
  const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r.toISOString().slice(0, 10);
}

/** First renewal on or after `from`, stepping from a known date. */
export function nextOnOrAfter(anchor: string, cycle: Cycle, from: string): string {
  let n = anchor;
  for (let i = 0; i < 400 && toDay(n) < toDay(from); i++) n = addCycle(n, cycle);
  return n;
}

export const CYCLE_PER_YEAR: Record<Cycle, number> = { WEEKLY: 52, MONTHLY: 12, QUARTERLY: 4, HALF_YEARLY: 2, YEARLY: 1 };
export const monthlyEquivalent = (amount: number, cycle: Cycle) => (amount * CYCLE_PER_YEAR[cycle]) / 12;
export const yearlyEquivalent = (amount: number, cycle: Cycle) => amount * CYCLE_PER_YEAR[cycle];

const CYCLE_DAYS: Array<[Cycle, number, number]> = [
  ['WEEKLY', 6, 8], ['MONTHLY', 26, 35], ['QUARTERLY', 84, 98], ['HALF_YEARLY', 170, 195], ['YEARLY', 350, 380],
];
const cycleForDays = (days: number): Cycle | null => CYCLE_DAYS.find(([, lo, hi]) => days >= lo && days <= hi)?.[0] ?? null;

// ── merchants ────────────────────────────────────────────────────────────────
interface Known { re: RegExp; name: string; category: string }
export const KNOWN: Known[] = [
  { re: /netflix/, name: 'Netflix', category: 'Streaming' },
  { re: /prime video|amazon prime|primevideo|amzn prime/, name: 'Amazon Prime', category: 'Streaming' },
  { re: /hotstar|disney/, name: 'Disney+ Hotstar', category: 'Streaming' },
  { re: /jiocinema|jio cinema|jiohotstar/, name: 'JioHotstar', category: 'Streaming' },
  { re: /sony ?liv|sonyliv/, name: 'SonyLIV', category: 'Streaming' },
  { re: /zee ?5/, name: 'ZEE5', category: 'Streaming' },
  { re: /youtube ?(premium|music)|google youtube/, name: 'YouTube Premium', category: 'Streaming' },
  { re: /apple tv|apple\.com\/bill|apple services|itunes|apple media/, name: 'Apple services', category: 'Cloud' },
  { re: /spotify/, name: 'Spotify', category: 'Music' },
  { re: /gaana|wynk|jiosaavn|saavn/, name: 'Music app', category: 'Music' },
  { re: /audible/, name: 'Audible', category: 'Music' },
  { re: /google ?(one|storage)|icloud|dropbox/, name: 'Cloud storage', category: 'Cloud' },
  { re: /microsoft ?365|msft|office ?365/, name: 'Microsoft 365', category: 'Software' },
  { re: /adobe|canva|notion|chatgpt|openai|github|figma|linkedin/, name: 'Software subscription', category: 'Software' },
  { re: /airtel|jio ?(prepaid|postpaid|recharge)|vodafone|vi ?(prepaid|postpaid)|bsnl|jio$/, name: 'Mobile plan', category: 'Telecom' },
  { re: /act ?fibernet|hathway|excitel|jiofiber|airtel xstream/, name: 'Broadband', category: 'Telecom' },
  { re: /tata ?(play|sky)|dish ?tv|d2h|sun ?direct/, name: 'DTH / TV', category: 'Telecom' },
  { re: /cult ?fit|cultfit|fitpass|anytime fitness/, name: 'Fitness', category: 'Fitness' },
  { re: /swiggy ?one|zomato ?(gold|pro)|uber ?one/, name: 'Food / ride pass', category: 'Food' },
];
const AUTOPAY_WORDS = /\b(nach|e-?mandate|mandate|autopay|auto[- ]?debit|standing instruction|ecs|si debit|recurring|subscription)\b/i;

const NOISE = new Set(['upi', 'ach', 'nach', 'si', 'autopay', 'mandate', 'ecs', 'pos', 'ref', 'to', 'payment', 'paid', 'txn', 'debit', 'debited', 'purchase', 'for', 'via', 'from', 'on', 'at', 'the', 'bank', 'card', 'imps', 'neft', 'dr', 'by', 'vpa', 'a', 'c', 'acct', 'merchant', 'online', 'www', 'com', 'in', 'pvt', 'ltd', 'limited', 'private', 'india', 'technologies', 'services', 'payments']);

/** A stable name for "who is being paid": known services collapse to one name, others are cleaned of references and numbers. */
export function merchantKey(merchant?: string | null, description?: string | null): { key: string; name: string; category: string | null } {
  const raw = `${merchant || ''} ${merchant ? '' : description || ''}`.toLowerCase();
  const hay = `${merchant || ''} ${description || ''}`.toLowerCase();
  const k = KNOWN.find((x) => x.re.test(hay));
  if (k) return { key: k.name.toLowerCase(), name: k.name, category: k.category };
  const words = raw
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/@\S+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/\d/.test(w) && w.length > 1 && !NOISE.has(w))
    .slice(0, 3);
  const key = words.join(' ');
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  return { key, name, category: null };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

function methodOf(rows: Charge[]): PayMethod {
  const text = rows.map((r) => `${r.merchant || ''} ${r.description || ''}`).join(' ');
  if (AUTOPAY_WORDS.test(text) && !/\bupi\b/i.test(text)) return 'AUTOPAY';
  if (/\bupi\b|@|\bvpa\b/i.test(text)) return 'UPI';
  if (rows.some((r) => /CREDIT/i.test(r.accountType || '')) || /\bcard\b/i.test(text)) return 'CARD';
  if (AUTOPAY_WORDS.test(text)) return 'AUTOPAY';
  return 'OTHER';
}

export function groupByMerchant(charges: Charge[]) {
  const groups = new Map<string, { key: string; name: string; category: string | null; rows: Charge[] }>();
  for (const c of charges) {
    if (!(c.amount > 0)) continue;
    const m = merchantKey(c.merchant, c.description);
    if (!m.key) continue;
    const g = groups.get(m.key) ?? { ...m, rows: [] };
    g.rows.push(c);
    groups.set(m.key, g);
  }
  return groups;
}

/** Charges that repeat on a steady schedule (and at a steady price) are subscriptions. Two matching charges are enough; a single charge counts only for a known service with autopay wording. */
export function detectSubscriptions(charges: Charge[], today: string): Detected[] {
  const out: Detected[] = [];
  for (const g of groupByMerchant(charges).values()) {
    // One charge per day: the same bill read from both SMS and a statement must not look like two charges.
    const byDay = new Map<string, Charge>();
    for (const r of g.rows) if (!byDay.has(r.date)) byDay.set(r.date, r);
    const rows = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    const known = g.category !== null;
    const autopay = rows.some((r) => AUTOPAY_WORDS.test(`${r.merchant || ''} ${r.description || ''}`));

    let cycle: Cycle | null = null;
    let confidence: 'high' | 'medium' = 'medium';
    if (rows.length >= 2) {
      const gaps = rows.slice(1).map((r, i) => toDay(r.date) - toDay(rows[i].date));
      cycle = cycleForDays(median(gaps));
      if (!cycle) continue;
      const fit = gaps.filter((d) => cycleForDays(d) === cycle).length / gaps.length;
      if (fit < 0.7) continue;
      const med = median(rows.map((r) => r.amount));
      const steady = rows.filter((r) => Math.abs(r.amount - med) <= med * 0.1).length / rows.length;
      // Prices do change, so a known service may drift; anything else must look like a fixed fee.
      if (!known && steady < 0.7) continue;
      if (rows.length >= 3 && fit >= 0.8) confidence = 'high';
    } else if (known && autopay) {
      cycle = 'MONTHLY'; // one charge with autopay wording: assume monthly, medium confidence
    } else {
      continue;
    }

    const last = rows[rows.length - 1];
    const earlier = rows.slice(0, -1).map((r) => r.amount);
    const typical = earlier.length ? median(earlier) : null;
    out.push({
      key: g.key, name: g.name, category: g.category, amount: round2(last.amount), cycle,
      paymentMethod: methodOf(rows), occurrences: rows.length,
      firstCharged: rows[0].date, lastCharged: last.date, nextDue: nextOnOrAfter(addCycle(last.date, cycle), cycle, today),
      confidence,
      previousAmount: typical !== null && Math.abs(last.amount - typical) > typical * 0.02 ? round2(typical) : null,
    });
  }
  return out.sort((a, b) => yearlyEquivalent(b.amount, b.cycle) - yearlyEquivalent(a.amount, a.cycle));
}

// ── leaks ────────────────────────────────────────────────────────────────────
export interface SubLite {
  id: string; name: string; amount: number; cycle: Cycle; category: string | null; status: string;
  lastCharged: string | null; nextDue: string | null; previousAmount: number | null;
}
export interface Leak { kind: 'PRICE_HIKE' | 'OVERLAP' | 'NO_RECENT_CHARGE' | 'RENEWING_SOON'; severity: 'info' | 'watch'; title: string; detail: string; subscriptionIds: string[]; yearlyImpact: number | null }

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const CYCLE_WORD: Record<Cycle, string> = { WEEKLY: 'week', MONTHLY: 'month', QUARTERLY: 'quarter', HALF_YEARLY: '6 months', YEARLY: 'year' };
export const cycleWord = (c: Cycle) => CYCLE_WORD[c];

export function findLeaks(subs: SubLite[], today: string): Leak[] {
  const active = subs.filter((s) => s.status === 'ACTIVE');
  const leaks: Leak[] = [];

  for (const s of active) {
    if (s.previousAmount && s.amount > s.previousAmount * 1.05) {
      leaks.push({
        kind: 'PRICE_HIKE', severity: 'watch', subscriptionIds: [s.id],
        title: `${s.name} got more expensive`,
        detail: `It went from ${inr(s.previousAmount)} to ${inr(s.amount)} per ${CYCLE_WORD[s.cycle]}. That is ${inr(yearlyEquivalent(s.amount - s.previousAmount, s.cycle))} more a year. Check whether the new plan is still worth it.`,
        yearlyImpact: Math.round(yearlyEquivalent(s.amount - s.previousAmount, s.cycle)),
      });
    }
    if (s.lastCharged) {
      const expected = toDay(addCycle(s.lastCharged, s.cycle));
      const lateBy = toDay(today) - expected;
      const grace = s.cycle === 'WEEKLY' ? 10 : s.cycle === 'MONTHLY' ? 20 : s.cycle === 'QUARTERLY' ? 35 : 60;
      if (lateBy > grace) {
        leaks.push({
          kind: 'NO_RECENT_CHARGE', severity: 'info', subscriptionIds: [s.id],
          title: `No recent charge for ${s.name}`,
          detail: `The last one was on ${s.lastCharged}. If you cancelled it, mark it as cancelled. If not, check that it is still active, or that the bank messages are being read.`,
          yearlyImpact: null,
        });
      }
    }
    if (s.nextDue && (s.cycle === 'YEARLY' || s.cycle === 'HALF_YEARLY')) {
      const inDays = toDay(s.nextDue) - toDay(today);
      if (inDays >= 0 && inDays <= 14) {
        leaks.push({
          kind: 'RENEWING_SOON', severity: 'info', subscriptionIds: [s.id],
          title: `${s.name} renews in ${inDays === 0 ? 'today' : `${inDays} day${inDays === 1 ? '' : 's'}`}`,
          detail: `${inr(s.amount)} will be charged on ${s.nextDue}. Cancel before then if you no longer use it.`,
          yearlyImpact: null,
        });
      }
    }
  }

  const byCat = new Map<string, SubLite[]>();
  for (const s of active) if (s.category && ['Streaming', 'Music', 'Cloud'].includes(s.category)) byCat.set(s.category, [...(byCat.get(s.category) || []), s]);
  for (const [cat, list] of byCat) {
    if (list.length < 2) continue;
    const yearly = list.reduce((t, s) => t + yearlyEquivalent(s.amount, s.cycle), 0);
    leaks.push({
      kind: 'OVERLAP', severity: 'watch', subscriptionIds: list.map((s) => s.id),
      title: `${list.length} ${cat.toLowerCase()} subscriptions`,
      detail: `${list.map((s) => s.name).join(', ')} cost ${inr(yearly / 12)} a month together (${inr(yearly)} a year). Keeping just one or two could save money.`,
      yearlyImpact: Math.round(yearly),
    });
  }
  return leaks.sort((a, b) => (a.severity === b.severity ? (b.yearlyImpact ?? 0) - (a.yearlyImpact ?? 0) : a.severity === 'watch' ? -1 : 1));
}

export function totals(subs: Array<{ amount: number; cycle: Cycle; status: string; paymentMethod?: string }>) {
  const active = subs.filter((s) => s.status === 'ACTIVE');
  const monthly = active.reduce((t, s) => t + monthlyEquivalent(s.amount, s.cycle), 0);
  return { activeCount: active.length, monthly: Math.round(monthly), yearly: Math.round(monthly * 12) };
}
