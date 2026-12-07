/** Rupee formatting and masking. Pure, so it can be tested without a device. */

export const MASK = '••••';
export const MASKED_MONEY = `₹ ${MASK}`;

export function inr(n: number | null | undefined, opts: { decimals?: number; sign?: boolean; abs?: boolean } = {}): string {
  const { decimals = 0, sign = false, abs = false } = opts;
  const v = Number(n);
  if (!Number.isFinite(v)) return '–';
  const body = Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const prefix = v < 0 && !abs ? '-' : sign && v > 0 ? '+' : '';
  return `${prefix}₹${body}`;
}

/** A balance or portfolio figure: masked while balances are hidden. Money that moved (a transaction) is never passed through this. */
export function balance(n: number | null | undefined, hidden: boolean, opts: Parameters<typeof inr>[1] = {}): string {
  return hidden ? MASKED_MONEY : inr(n, opts);
}

// Rupee amounts inside free text (AI replies, notification bodies): "₹1,23,456", "Rs. 5000.50", "INR 2 lakh", "₹ 3.5 crore".
const AMOUNT_IN_TEXT = /(?:₹|\bRs\.?|\bINR)\s*-?\d[\d,]*(?:\.\d+)?(?:\s*(?:lakhs?|crores?|cr|k|L)\b)?/gi;

/** Replace every rupee amount in a sentence with a mask. Used for AI-written text, which cannot be masked field by field. */
export function maskText(text: string, hidden: boolean): string {
  return hidden && text ? text.replace(AMOUNT_IN_TEXT, MASKED_MONEY) : text;
}
