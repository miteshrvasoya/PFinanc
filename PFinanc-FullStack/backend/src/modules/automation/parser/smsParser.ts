/**
 * Rule-based parser for bank, card, UPI, wallet and broker SMS. Pure: no I/O, no clock, so it is unit tested
 * against a corpus of message formats.
 *
 * The goal is to be right or to stay out of the way. A message is only treated as a transaction when it has a
 * real (past-tense) money movement AND an amount. OTPs, offers, due reminders, balance alerts, failed or
 * declined payments and "will be debited" notices are ignored, with a reason so the audit log says why.
 */

export type Direction = 'DEBIT' | 'CREDIT';
export type ParsedType = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'WITHDRAWAL' | 'FEE' | 'REFUND' | 'UNKNOWN';

export interface ParsedTransaction {
  isFinancial: boolean;
  amount: number | null;
  currency: string;
  direction: Direction | null;
  transactionType: ParsedType;
  merchant: string | null;
  accountSuffix: string | null;
  /** UTC midnight of the transaction's calendar date (taken from the SMS text, else the IST date it arrived). */
  transactionDate: Date | null;
  referenceNumber: string | null;
  confidence: number;
  /** INVESTMENT, CARD_BILL_PAYMENT, DIVIDEND, INTEREST, FOREIGN_CURRENCY, AMBIGUOUS_DIRECTION */
  flags?: string[];
  /** Short human note shown on the review card. */
  note?: string;
  /** Why a message was ignored (when isFinancial is false). */
  ignoredReason?: string;
}

const ignored = (reason: string, receivedAt: Date): ParsedTransaction => ({
  isFinancial: false, amount: null, currency: 'INR', direction: null, transactionType: 'UNKNOWN', merchant: null, accountSuffix: null,
  transactionDate: dateOnly(istDateString(receivedAt)), referenceNumber: null, confidence: 0, ignoredReason: reason,
});

// ── Dates ────────────────────────────────────────────────────────────────────

/** YYYY-MM-DD of an instant in India time, so a 1 AM message is not dated the previous day. */
export function istDateString(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const dateOnly = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const fullYear = (y: number) => (y < 100 ? 2000 + y : y);

/** First plausible date written in the message (India reads day first). */
export function extractDate(text: string, receivedAt: Date): string | null {
  const found: string[] = [];
  let m: RegExpExecArray | null;
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  while ((m = iso.exec(text))) { const v = validYmd(+m[1], +m[2], +m[3]); if (v) found.push(v); }
  const num = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})\b/g;
  while ((m = num.exec(text))) { const v = validYmd(fullYear(+m[3]), +m[2], +m[1]); if (v) found.push(v); }
  const mon = /\b(\d{1,2})[-\s]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-\s,']*(\d{2}|\d{4})\b/gi;
  while ((m = mon.exec(text))) { const v = validYmd(fullYear(+m[3]), MONTHS[m[2].toLowerCase()], +m[1]); if (v) found.push(v); }
  const received = istDateString(receivedAt);
  const lo = Date.parse(`${received}T00:00:00Z`) - 45 * 86_400_000;
  const hi = Date.parse(`${received}T00:00:00Z`) + 86_400_000;
  // A statement or due date inside the text could be far from "now": only trust dates near when it arrived.
  return found.find((d) => { const t = Date.parse(`${d}T00:00:00Z`); return t >= lo && t <= hi; }) ?? null;
}

// ── Amounts ──────────────────────────────────────────────────────────────────

interface AmountToken { value: number; currency: string; index: number }

const CURRENCY = '(?<![a-z])(rs\\.?|inr\\.?|₹|usd|eur|gbp|aed|sgd)';
const NUMBER = '(\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)';
const AMOUNT_RE = new RegExp(`${CURRENCY}\\s*[:\\-]?\\s*${NUMBER}`, 'gi');
const BALANCE_BEFORE = /(?:bal(?:ance)?|lmt|limit|outstanding|due|available|avl|credit\s+limit)\W*(?:is|of|rs|inr)?\W*$/i;

function currencyOf(token: string): string {
  const t = token.toLowerCase().replace('.', '');
  return t === 'rs' || t === 'inr' || t === '₹' ? 'INR' : t.toUpperCase();
}

function amountTokens(text: string): AmountToken[] {
  const out: AmountToken[] = [];
  let m: RegExpExecArray | null;
  AMOUNT_RE.lastIndex = 0;
  while ((m = AMOUNT_RE.exec(text))) {
    const value = parseFloat(m[2].replace(/,/g, ''));
    if (!Number.isFinite(value) || value <= 0) continue;
    // Balances, limits and dues are context, not the transaction.
    if (BALANCE_BEFORE.test(text.slice(Math.max(0, m.index - 28), m.index))) continue;
    out.push({ value, currency: currencyOf(m[1]), index: m.index });
  }
  return out;
}

/** SBI-style "debited by 850.0": the amount has no currency symbol. */
function bareAmount(text: string): AmountToken | null {
  const m = /\b(debited|credited)\s+(?:by|for|with|of)\s+(\d[\d,]*(?:\.\d{1,2})?)\b(?!\s*(?:%|-))/i.exec(text);
  if (!m) return null;
  const value = parseFloat(m[2].replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? { value, currency: 'INR', index: m.index } : null;
}

// ── Direction ────────────────────────────────────────────────────────────────

interface Hit { dir: Direction; index: number; word: string }

const DEBIT_PATTERNS: RegExp[] = [
  /\bdebited\b/gi, /\bspent\b/gi, /\bpaid\b/gi, /\bwithdrawn\b/gi, /\bdeducted\b/gi, /\bsent\b/gi, /\bcharged\b/gi,
  /\bpurchased?\b/gi, /\bused\s+(?:for|at)\b/gi, /\btransferred\s+(?:from|to|via)\b/gi, /\bdebit\s+alert\b/gi,
  /(?<![a-z])dr\.?\s*(?:rs|inr|₹)/gi, /(?:rs\.?|inr|₹)\s*[\d,.]+\s*dr\b/gi, /\ba\/c(?:(?!\.\s)[\s\S]){0,25}\bdr\b/gi,
  /\b(?:purchase|txn|transaction|payment)\s+of\s+(?:rs\.?|inr|₹)\s*[\d,.]+\s+(?:at|on|using|via|to)\b/gi,
  /\bpayment\s+of\b(?:(?!\.\s)[\s\S]){0,40}\b(?:successful|successfully|done|made|processed)\b/gi,
];
const CREDIT_PATTERNS: RegExp[] = [
  /\bcredited\b/gi, /\breceived\b/gi, /\bdeposited\b/gi, /\brefunded\b/gi, /\brefund\s+of\b/gi, /\breversed\b/gi, /\breversal\b/gi,
  /\badded\s+to\b/gi, /\bpayout\b/gi, /\btransferred\s+to\s+your\b/gi, /\bcredit\s+alert\b/gi,
  /(?<![a-z])cr\.?\s*(?:rs|inr|₹)/gi, /(?:rs\.?|inr|₹)\s*[\d,.]+\s*cr\b/gi, /\ba\/c(?:(?!\.\s)[\s\S]){0,25}\bcr\b/gi,
];
/** "will be debited", "not debited", "if debited": mentioned, but nothing moved. */
const GUARD_BEFORE = /(?:will\s+be|to\s+be|shall\s+be|may\s+be|can\s+be|if|not|never|unable\s+to|cannot|has\s+not\s+been|was\s+not|is\s+not|yet\s+to\s+be)\s*$/i;
const NOT_A_TRANSACTION_RECEIVED = /(?:request|complaint|application|query|documents?|details|feedback)\s+(?:has\s+been\s+|is\s+)?received|received\s+your\s+(?:request|complaint|application|query|documents?|feedback|message)/i;

function directionHits(text: string): Hit[] {
  const hits: Hit[] = [];
  const scan = (patterns: RegExp[], dir: Direction) => {
    for (const re of patterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        if (GUARD_BEFORE.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
        if (dir === 'CREDIT' && /^received$/i.test(m[0]) && NOT_A_TRANSACTION_RECEIVED.test(text)) continue;
        hits.push({ dir, index: m.index, word: m[0].toLowerCase() });
      }
    }
  };
  scan(DEBIT_PATTERNS, 'DEBIT');
  scan(CREDIT_PATTERNS, 'CREDIT');
  return hits.sort((a, b) => a.index - b.index);
}

// ── Account / card, reference, merchant ──────────────────────────────────────

/** Last digits of the user's own account or card ("A/c XX1234", "Card x1234", "Acct XX523"). Helpline numbers never match. */
export function extractAccountSuffix(text: string): string | null {
  const re = /(?:a\/c|ac|acct|account|card|wallet)\b\.?(?:\s*(?:no\.?|number|num|ending(?:\s*(?:with|in))?|ends(?:\s*with)?))*\s*[:\-]?\s*([x*•.]*\d[\dx*•.]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    // Loan accounts mentioned in an EMI message are not the account that was charged.
    if (/loan\s*$/i.test(text.slice(Math.max(0, m.index - 6), m.index))) continue;
    const token = m[1];
    const digits = token.replace(/\D/g, '');
    const masked = /[x*•]/i.test(token);
    if (digits.length >= 8 || (masked && digits.length >= 3)) return digits.slice(-4);
    if (digits.length === 3 || digits.length === 4) return digits;
  }
  const ending = /\bending\s*(?:with|in)?\s*(\d{3,4})\b/i.exec(text);
  return ending ? ending[1] : null;
}

export function extractReference(text: string): string | null {
  const patterns: RegExp[] = [
    /upi\/(?:p2m|p2p|p2a|cr|dr|pay|mandate)?\/?(\d{9,})\b/i,
    /\b(?:upi\s*ref(?:erence)?|ref(?:erence)?|refno|rrn|utr|txn|transaction|imps\s*ref)(?:\s*\.?\s*(?:no|number|id|num)\b)?\s*[:#.\-]*\s*(?=[a-z0-9]*\d)([a-z0-9]{6,})/i,
    /\b(?:neft|imps|rtgs)[-\s]+([a-z]?\d{6,}[a-z0-9]*)/i,
    /\bupi[:\-\s]+(\d{9,})\b/i,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m && m[1]) return m[1];
  }
  return null;
}

const STOP = '(?=\\s*(?:\\bon\\b|\\bref\\b|\\brefno\\b|\\bupi\\b|\\bvia\\b|\\bthrough\\b|\\busing\\b|\\bavl\\b|\\bbal\\b|\\bif\\b|\\bnot you\\b|\\bcall\\b|\\bsms\\b|\\bfrom\\b|\\bdated?\\b|\\bat\\b|\\(|;|,|\\.\\s|\\.$|$|\\d{1,2}[-/]\\d{1,2}[-/]\\d{2}))';
const NAME = '([A-Za-z0-9@][A-Za-z0-9@ &.\'\\-]{1,38}?)';
const MERCHANT_BAD = /^(?:a\/c|ac|acct|account|your|you|card|bank|ach|wallet|vpa|upi|self|a|an|the|me|us|rs|inr|x+\d)(?![a-z])|^₹|^[\d\s.,]+$|a\/c|\b(?:credited|debited)\b/i;

function cleanMerchant(raw: string): string | null {
  let s = raw.replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:upi|pos|imps|neft|rtgs|ach(?:\s*d)?|nach|ecom|atm|vpa|payee|merchant|beneficiary)[-/\s]+/i, '');
  s = s.replace(/[-\s]+\d{4,}.*$/, '').replace(/[\s.,;:\-]+$/, '').trim();
  if (s.length < 2 || s.length > 40 || !/[a-z]/i.test(s) || MERCHANT_BAD.test(s)) return null;
  return s;
}

export function extractMerchant(text: string, direction: Direction | null): string | null {
  const tries: Array<(string | null)> = [];
  const grab = (re: RegExp, group = 1) => { const m = re.exec(text); tries.push(m ? m[group] : null); };

  grab(/upi\/(?:p2m|p2p|p2a|cr|dr|pay|mandate)?\/?\d{6,}\/([A-Za-z][A-Za-z0-9 &.'\-@]{1,38}?)(?=\s*(?:\/|\bnot you\b|\bsms\b|\bcall\b|\bavl\b|\.\s|$))/i);
  grab(/(?:neft|imps|rtgs)[-\s]+(?:[a-z]*\d[a-z0-9]*[-\s]+)?([a-z][a-z .&'\-]{2,40}?)(?=\s*(?:\.\s|\.$|,|;|-\s*\d|\bavl\b|\bbal\b|\bref\b|\bpayout\b|$))/i);
  grab(/\b(?:ach|nach|ecs)\s*(?:d|c|dr|cr)?[-\s]+([a-z][a-z .&'\-]{2,40}?)(?=[-\s]*\d|\.|,|;|$)/i);
  grab(/\binfo[:\-]\s*([^.;]+?)(?=\s*(?:\.|;|\bavl\b|\bbal\b|$))/i);

  const to = new RegExp(`\\b(?:to|towards|trf\\s+to|paid\\s+to)\\s+(?:vpa\\s+|merchant\\s+|payee\\s+|beneficiary\\s+)?${NAME}${STOP}`, 'gi');
  const at = new RegExp(`\\bat\\s+${NAME}${STOP}`, 'gi');
  const from = new RegExp(`\\b(?:from|by)\\s+(?:vpa\\s+)?${NAME}${STOP}`, 'gi');
  const each = (re: RegExp) => { let m: RegExpExecArray | null; while ((m = re.exec(text))) tries.push(m[1]); };
  if (direction === 'CREDIT') { each(from); } else { each(to); each(at); }
  // Card statements that say "... on 15-Sep-26 on MYNTRA."
  grab(/\d{1,2}[-/ ][a-z0-9]{2,3}[-/ ]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?\s*[,.]?\s*on\s+([A-Za-z][A-Za-z0-9 &.'\-]{1,30}?)(?=\s*(?:\.|\bavl\b|\bif\b|\bnot\b|,|$))/i);
  grab(/([a-z0-9._\-]{2,}@[a-z]{2,})/i);

  for (const t of tries) {
    if (!t) continue;
    const c = cleanMerchant(t);
    if (c) return c;
  }
  return null;
}

// ── Classification helpers ───────────────────────────────────────────────────

const OTP_RE = /\b(?:otp|one[\s-]*time\s*password|verification\s*code|cvv)\b/i;
const FAILED_RE = /\b(?:failed|failure|declined|unsuccessful|not\s+successful|could\s+not\s+be|unable\s+to\s+process|rejected|insufficient\s+(?:funds|balance)|cancelled|canceled|timed\s+out)\b/i;
const PROMO_RE = /\b(?:offers?|win\b|apply\s+now|pre-?approved|use\s+code|coupon|t&c|terms\s+apply|click(?:\s+here)?|download|limited\s+period|exclusive|lucky\s+draw)\b/i;
const BROKER_RE = /\b(?:zerodha|kite|groww|upstox|angel\s*one|angelone|angel\s+broking|5\s*paisa|icici\s*(?:securities|direct)|hdfc\s*securities|kotak\s*securities|motilal|sharekhan|dhan\b|paytm\s*money|kuvera|smallcase|mutual\s+funds?|\bamc\b|nse\s+clearing|indian\s+clearing|bse\s+limited|nsdl|cdsl|demat)\b/i;
const BROKER_LEDGER_RE = /\b(?:trading\s+(?:a\/c|account)|client\s*id|ucc\b|margin|ledger|demat)\b/i;
const TRADE_RE = /\b(?:order|trade)\b(?:(?!\.\s)[\s\S]){0,50}\b(?:executed|placed|traded|filled|confirmed)\b|\bcontract\s+note\b|\bbought\b|\bsold\b(?:(?!\.\s)[\s\S]){0,30}\bshares?\b/i;
const CARD_BILL_RE = /\bcredit\s*card\b(?:(?!\.\s)[\s\S]){0,40}\b(?:bill|payment|dues?)\b|\b(?:bill|payment)\b(?:(?!\.\s)[\s\S]){0,70}\bcredit\s*card\b|\bcc\s*(?:bill|payment)\b|\bcard\s+(?:bill|payment)\b/i;
const SELF_TRANSFER_RE = /\b(?:own|self)\s+(?:a\/c|account)\b|\bself\s+transfer\b/i;
const FEE_RE = /\b(?:fee|fees|charges?|penalty|levy)\b/i;
const TRUSTED_SENDER = /^[A-Z]{2}-[A-Z0-9]{3,9}(?:-[A-Z])?$/i;

export function parseSms(rawBody: string, sender: string, receivedAt: Date): ParsedTransaction {
  const body = String(rawBody ?? '').replace(/\s+/g, ' ').trim();
  const senderId = String(sender ?? '').trim();
  if (!body) return ignored('empty', receivedAt);
  if (OTP_RE.test(body)) return ignored('otp', receivedAt);

  const hits = directionHits(body);
  const isBroker = BROKER_RE.test(body) || BROKER_RE.test(senderId);

  if (hits.length === 0) {
    if (TRADE_RE.test(body)) return ignored('trade_confirmation', receivedAt);
    if (FAILED_RE.test(body)) return ignored('failed_or_declined', receivedAt);
    return ignored(PROMO_RE.test(body) ? 'promotional' : 'no_money_movement', receivedAt);
  }
  const hasCredit = hits.some((h) => h.dir === 'CREDIT');
  // A failed payment that was reversed is a refund; a failed payment alone moved no money.
  if (FAILED_RE.test(body) && !hasCredit) return ignored('failed_or_declined', receivedAt);

  const tokens = amountTokens(body);
  const bare = tokens.length === 0 ? bareAmount(body) : null;
  if (tokens.length === 0 && !bare) return ignored('no_amount', receivedAt);

  const primary = hits[0];
  const chosen = bare ?? tokens.reduce((best, t) => (Math.abs(t.index - primary.index) < Math.abs(best.index - primary.index) ? t : best), tokens[0]);

  const accountSuffix = extractAccountSuffix(body);
  const referenceNumber = extractReference(body);
  const personalSender = /^\+?\d{7,}$/.test(senderId.replace(/\s/g, ''));
  const bankLike = !!accountSuffix || !!referenceNumber || /\b(?:a\/c|acct|account|card|wallet|upi|vpa)\b/i.test(body);
  // A friend's text ("I paid Rs 500 for the tickets") has no account, card or reference.
  if (personalSender && !bankLike) return ignored('personal_message', receivedAt);
  if (PROMO_RE.test(body) && !bankLike) return ignored('promotional', receivedAt);
  // The broker's own ledger movement (fund added to the trading account, margin, payout notice). The bank's SMS is the
  // real cash movement, so booking both would double count.
  if (isBroker && BROKER_LEDGER_RE.test(body)) return ignored('broker_ledger', receivedAt);

  const direction = primary.dir;
  const flags: string[] = [];
  const bothSides = hits.some((h) => h.dir !== direction);
  if (bothSides) flags.push('AMBIGUOUS_DIRECTION');
  if (chosen.currency !== 'INR') flags.push('FOREIGN_CURRENCY');

  let merchant = extractMerchant(body, direction);
  let transactionType: ParsedType = direction === 'DEBIT' ? 'EXPENSE' : 'INCOME';
  let note: string | undefined;
  if (direction === 'DEBIT') {
    if (/\batm\b|cash\s+withdrawal/i.test(body) && /\bwithdr/i.test(body)) { transactionType = 'WITHDRAWAL'; merchant = 'ATM'; }
    else if (FEE_RE.test(body) && !/\b(?:service\s+provider|charged\s+at)\b/i.test(body)) transactionType = 'FEE';
  } else {
    if (/refund|revers/i.test(body)) transactionType = 'REFUND';
    if (/\bdividend\b/i.test(body)) { flags.push('DIVIDEND'); note = 'Dividend received'; }
    if (/\binterest\b/i.test(body)) { flags.push('INTEREST'); note = 'Interest credited'; }
  }
  if (CARD_BILL_RE.test(body) || SELF_TRANSFER_RE.test(body)) {
    transactionType = 'TRANSFER';
    flags.push('CARD_BILL_PAYMENT');
    note = 'Credit card bill or own-account transfer. Record it under Transfers so it is not counted as spending.';
  }
  if (flags.includes('FOREIGN_CURRENCY')) note = `Amount is in ${chosen.currency}, not rupees. Add it manually using the rupee amount on your statement.`;
  if (isBroker || /\bsip\b/i.test(body)) {
    flags.push('INVESTMENT');
    note = note ?? 'Investment platform or fund transfer. Record it under Investments rather than as spending.';
  }

  const textDate = extractDate(body, receivedAt);
  const ymd = textDate ?? istDateString(receivedAt);

  let confidence = 0.25; // amount
  confidence += 0.25 - (bothSides ? 0.05 : 0); // direction
  if (accountSuffix) confidence += 0.15;
  if (merchant) confidence += 0.10;
  if (referenceNumber) confidence += 0.10;
  confidence += 0.05; // type is always resolved once a direction is known
  if (textDate) confidence += 0.05;
  if (TRUSTED_SENDER.test(senderId)) confidence += 0.05;
  if (flags.includes('FOREIGN_CURRENCY')) confidence -= 0.10;
  confidence = Math.round(Math.max(0, Math.min(1, confidence)) * 100) / 100;

  return {
    isFinancial: true, amount: chosen.value, currency: chosen.currency, direction, transactionType, merchant, accountSuffix,
    transactionDate: dateOnly(ymd), referenceNumber, confidence, flags: flags.length ? flags : undefined, note,
  };
}
