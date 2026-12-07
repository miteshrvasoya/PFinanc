import { SMS_CORPUS } from './fixtures/smsCorpus.js';
import { SMS_CORPUS_B } from './fixtures/smsCorpusB.js';
import { extractAccountSuffix, extractDate, extractReference, istDateString, parseSms } from '../src/modules/automation/parser/smsParser.js';

// 15 Sep 2026, 15:30 IST
const RECEIVED = new Date('2026-09-15T10:00:00Z');

describe('SMS parser: realistic message corpus', () => {
  it.each(SMS_CORPUS.map((c) => [c.name, c] as const))('%s', (_n, c) => {
    const r = parseSms(c.body, c.sender, RECEIVED);
    const e = c.expect;
    expect({ financial: r.isFinancial, reason: r.ignoredReason }).toMatchObject({ financial: e.financial });
    if (!e.financial) return;
    if (e.amount !== undefined) expect(r.amount).toBe(e.amount);
    if (e.currency) expect(r.currency).toBe(e.currency);
    if (e.direction) expect(r.direction).toBe(e.direction);
    if (e.type) expect(r.transactionType).toBe(e.type);
    if (e.account !== undefined) expect(r.accountSuffix).toBe(e.account);
    if (e.ref !== undefined) expect(r.referenceNumber).toBe(e.ref);
    if (e.merchant) expect(r.merchant).toMatch(e.merchant);
    if (e.flags) for (const f of e.flags) expect(r.flags).toContain(f);
    if (e.date) expect(r.transactionDate!.toISOString().slice(0, 10)).toBe(e.date);
  });
});

describe('SMS parser: second batch (different wording)', () => {
  it.each(SMS_CORPUS_B.map((c, i) => [`${i + 1}. ${c.b.slice(0, 60)}`, c] as const))('%s', (_n, c) => {
    const r = parseSms(c.b, c.s, RECEIVED);
    expect(r.isFinancial).toBe(c.e.f);
    if (!c.e.f) return;
    if (c.e.a !== undefined) expect(r.amount).toBe(c.e.a);
    if (c.e.d) expect(r.direction).toBe(c.e.d);
    if (c.e.t) expect(r.transactionType).toBe(c.e.t);
    if (c.e.acc !== undefined) expect(r.accountSuffix).toBe(c.e.acc);
    if (c.e.ref !== undefined) expect(r.referenceNumber).toBe(c.e.ref);
  });
});

describe('SMS parser: details that used to go wrong', () => {
  it('never takes a balance, limit or due amount as the transaction amount', () => {
    expect(parseSms('Rs.1234.00 spent on HDFC Bank Card XX1234 at AMAZON. Avl Lmt: Rs.98766.00', 'VM-HDFCBK-S', RECEIVED).amount).toBe(1234);
    expect(parseSms('Avl Bal Rs 12,000.00. Rs 500.00 debited from A/c XX1234 at CAFE', 'VM-HDFCBK-S', RECEIVED).amount).toBe(500);
  });
  it('ignores helpline and block-SMS numbers when finding the account', () => {
    expect(extractAccountSuffix('debited A/c XX6789 Not you? SMS BLOCK 6789 to 919951860002 call 18002662')).toBe('6789');
    expect(extractAccountSuffix('Call 1800 258 6161 or SMS BLOCK to 7308080808')).toBeNull();
    expect(extractAccountSuffix('Rs 5 debited from A/c 1234567890 for fee')).toBe('7890');
    expect(extractAccountSuffix('EMI for loan A/c 98765432 debited from A/c XX1234')).toBe('1234');
  });
  it('reads Indian date styles and ignores far-off dates such as a due date', () => {
    expect(extractDate('debited on 15-Sep-2026', RECEIVED)).toBe('2026-09-15');
    expect(extractDate('debited on 15/09/26', RECEIVED)).toBe('2026-09-15');
    expect(extractDate('debited on date 15Sep26', RECEIVED)).toBe('2026-09-15');
    expect(extractDate('on 2026-09-14', RECEIVED)).toBe('2026-09-14');
    expect(extractDate('minimum due by 05-Oct-26', RECEIVED)).toBeNull();       // in the future
    expect(extractDate('on 31-02-26', RECEIVED)).toBeNull();                      // not a real date
    expect(extractDate('debited on 01-01-2020', RECEIVED)).toBeNull();            // too old to trust
  });
  it('dates a message by the day it arrived in India, not in UTC', () => {
    const oneAmIst = new Date('2026-09-15T19:30:00Z'); // 16 Sep 01:00 IST
    expect(istDateString(oneAmIst)).toBe('2026-09-16');
    const r = parseSms('Rs 100.00 debited from A/c XX1234 at CAFE. Ref 123456789', 'VM-HDFCBK-S', oneAmIst);
    expect(r.transactionDate!.toISOString().slice(0, 10)).toBe('2026-09-16');
  });
  it('finds references in common formats', () => {
    expect(extractReference('UPI Ref 625012345678')).toBe('625012345678');
    expect(extractReference('Refno 625012345678.')).toBe('625012345678');
    expect(extractReference('UPI/P2M/625012345678/AMAZON')).toBe('625012345678');
    expect(extractReference('Ref. No. 123456789012')).toBe('123456789012');
    expect(extractReference('your reference number is not available')).toBeNull();
  });
  it('flags investments and card-bill payments so they are not booked as ordinary spending', () => {
    const sip = parseSms('SIP of Rs 5,000.00 for Axis Bluechip debited from A/c XX1234 on 05-Sep-26.', 'VM-HDFCBK-S', RECEIVED);
    expect(sip.flags).toContain('INVESTMENT');
    expect(sip.note).toMatch(/Investments/);
    const card = parseSms('Payment of Rs 5,000.00 received on your HDFC Bank Credit Card XX1234 on 10-Sep-26.', 'VM-HDFCBK-S', RECEIVED);
    expect(card.transactionType).toBe('TRANSFER');
  });
  it('gives confidence that rises with evidence', () => {
    const full = parseSms('Sent Rs.250.00 From HDFC Bank A/C *4521 To SWIGGY On 15/09/26 Ref 625012345678', 'VM-HDFCBK-S', RECEIVED);
    const bare = parseSms('Rs 250 debited', 'VM-HDFCBK-S', RECEIVED);
    expect(full.confidence).toBeGreaterThan(0.9);
    expect(bare.confidence).toBeLessThanOrEqual(0.6);
  });
  it('handles empty and hostile input without throwing', () => {
    for (const b of ['', '   ', 'Rs', 'Rs.', '₹₹₹', 'debited credited debited', 'x'.repeat(50000), 'Rs ' + '9'.repeat(400) + ' debited']) {
      expect(() => parseSms(b, 'VM-HDFCBK-S', RECEIVED)).not.toThrow();
    }
  });
  it('is fast on long messages (no catastrophic regex backtracking)', () => {
    const long = ('Rs 1.00 debited from a/c ' + 'x '.repeat(3000) + 'to ').repeat(3);
    const t = Date.now();
    parseSms(long, 'VM-HDFCBK-S', RECEIVED);
    expect(Date.now() - t).toBeLessThan(500);
  });
});
