/**
 * Pure helpers for deciding which phone messages are worth sending to the server, and when to scan from.
 * No React Native imports, so the logic can be exercised against a message corpus. The server does the real
 * parsing; this only keeps OTPs, chats and promos on the phone and avoids uploading what cannot be a transaction.
 */

export interface RawSMS {
  _id: string;
  address: string;
  body: string;
  /** Epoch ms. The native module returns a number on some versions and a numeric string on others. */
  date: number | string;
  date_sent?: number | string;
}

const OTP = /\b(?:otp|one[\s-]*time\s*password|verification\s*code|cvv)\b/i;
const CURRENCY_AMOUNT = /(?<![a-z])(?:rs\.?|inr\.?|₹|usd|eur|gbp|aed|sgd)\s*[:\-]?\s*\d/i;
const BARE_AMOUNT = /\b(?:debited|credited)\s+(?:by|for|with|of)\s+\d/i;
const MONEY_VERB = /\b(?:debited|credited|spent|paid|sent|withdrawn|deducted|received|deposited|refund(?:ed)?|reversed|charged|purchase[d]?|used\s+(?:for|at)|added\s+to|payout|transferred)\b|\b(?:purchase|txn|transaction|payment)\s+of\s+(?:rs\.?|inr|₹)|(?:^|[^a-z])(?:dr|cr)\.?\s*(?:rs|inr|₹)|(?:rs\.?|inr|₹)\s*[\d,.]+\s*(?:dr|cr)\b/i;
const PERSONAL_NUMBER = /^\+?\d[\d\s-]{6,}$/;
const BANKISH = /\b(?:a\/c|acct|account|card|upi|vpa|ref(?:erence)?|wallet)\b/i;

/** Epoch ms from whatever the native module gave us, or null when it is unusable. */
export function toTimestamp(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.trim()) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(n) && n > 946_684_800_000 && n < 4_102_444_800_000 ? n : null; // between 2000 and 2100
}

/** Could this message describe money moving? Deliberately generous: the server makes the final call. */
export function looksLikeTransaction(sms: Pick<RawSMS, 'address' | 'body'>): boolean {
  const body = String(sms?.body ?? '');
  if (!body || OTP.test(body)) return false;
  if (!CURRENCY_AMOUNT.test(body) && !BARE_AMOUNT.test(body)) return false;
  if (!MONEY_VERB.test(body)) return false;
  // A friend's chat ("I paid Rs 500 for the tickets") should not leave the phone.
  const sender = String(sms?.address ?? '').trim();
  if (PERSONAL_NUMBER.test(sender) && !BANKISH.test(body)) return false;
  return true;
}

export const DAY_MS = 86_400_000;
/** A new scan re-reads this much before the last one, so a message that arrived late is never skipped. */
export const OVERLAP_DAYS = 2;

/**
 * Where to start reading. First run, or a forced full scan: `daysBack` days. Otherwise from just before the last
 * successful scan, never further back than `daysBack`. The server ignores messages it has already seen.
 */
export function scanStart(now: number, daysBack: number, lastScanAt: number | null, full = false): number {
  const floor = now - daysBack * DAY_MS;
  if (full || lastScanAt === null || !Number.isFinite(lastScanAt) || lastScanAt > now) return floor;
  return Math.max(floor, lastScanAt - OVERLAP_DAYS * DAY_MS);
}

/** Message fingerprints already sent, so an overlapping rescan uploads nothing twice. Newest kept. */
export const MAX_SENT_HASHES = 3000;
export function mergeHashes(existing: string[], added: string[], max: number = MAX_SENT_HASHES): string[] {
  const seen = new Set(existing);
  const out = [...existing];
  for (const h of added) if (!seen.has(h)) { seen.add(h); out.push(h); }
  return out.length > max ? out.slice(out.length - max) : out;
}
export function splitUnsent<T extends { messageHash: string }>(items: T[], sent: ReadonlySet<string>): { fresh: T[]; skipped: number } {
  const fresh = items.filter((c) => !sent.has(c.messageHash));
  return { fresh, skipped: items.length - fresh.length };
}

/** This phone's own record of the last scan wins; a new install falls back to what the server recorded. */
export function lastScanFor(local: number | null, server: { lastScanStartedAt?: string | null; lastScanAt?: string | null } | null): number | null {
  if (local !== null) return local;
  const t = Date.parse(String(server?.lastScanStartedAt ?? server?.lastScanAt ?? ''));
  return Number.isFinite(t) ? t : null;
}
