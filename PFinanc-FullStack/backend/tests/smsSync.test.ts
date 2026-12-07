/**
 * SMS sync end to end: the real API and database, no network. Covers what used to go wrong: the endpoint failing
 * for every user, genuine same-amount payments being dropped as "duplicates", one payment shown twice, and
 * promos / failed payments becoming transactions.
 */
import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';

let jwt = '', householdId = '', userId = '', strangerJwt = '', strangerHousehold = '';
let hdfcId = '', n = 0;
const headers = (t = jwt, h = householdId, device = 'dev-test-1') => ({ Authorization: `Bearer ${t}`, 'x-household-id': h, 'x-device-id': device });
const at = (iso: string) => new Date(iso).toISOString();
const sms = (body: string, receivedAt: string, sender = 'VM-HDFCBK-S', hash?: string) => ({ messageHash: hash ?? `h-${++n}-${Math.random().toString(36).slice(2, 8)}`, sender, body, receivedAt: at(receivedAt) });
const sync = (cands: any[], t = jwt, h = householdId) => request(app).post('/api/automation/candidates/sync').set(headers(t, h)).send({ candidates: cands });
const pending = async (t = jwt, h = householdId) => (await request(app).get('/api/automation/candidates').set(headers(t, h))).body as any[];
const statuses = (res: request.Response) => (res.body as any[]).map((r) => r.status);

beforeAll(async () => {
  await runMigrations();
  await runSeed();
  const reg = await request(app).post('/api/auth/register').send({ email: `sms_${Date.now()}@test.local`, password: 'Password@123', name: 'Sms Tester' });
  jwt = reg.body.data.token; householdId = reg.body.data.defaultHouseholdId; userId = reg.body.data.user.id;
  const s = await request(app).post('/api/auth/register').send({ email: `sms2_${Date.now()}@test.local`, password: 'Password@123', name: 'Stranger' });
  strangerJwt = s.body.data.token; strangerHousehold = s.body.data.defaultHouseholdId;
  const acc = await request(app).post('/api/accounts').set(headers()).send({ name: 'HDFC Savings', account_type: 'BANK', account_number: '50100012344521', opening_balance: 10000 });
  hdfcId = acc.body.data.id;
});
afterAll(async () => { await pool.end(); });

describe('the endpoint works and reads a realistic batch', () => {
  it('creates review cards for money movements and ignores everything else, with reasons', async () => {
    const res = await sync([
      sms('Sent Rs.250.00 From HDFC Bank A/C *4521 To SWIGGY On 15/09/26 Ref 625012345678 Not You? Call 18002586161', '2026-09-15T10:00:00Z', 'VM-HDFCBK-S', 'h-a1'),
      sms('Credit Alert! Rs.25,000.00 credited to HDFC Bank A/c XX4521 on 15-09-26 from VPA rahul@oksbi (UPI 625098765432)', '2026-09-15T11:00:00Z', 'VM-HDFCBK-S', 'h-a2'),
      sms('123456 is your OTP for txn of Rs 850.00 at AMAZON. Do not share it.', '2026-09-15T11:05:00Z', 'VM-HDFCBK-S', 'h-a3'),
      sms('Get Rs 500 cashback on your first UPI payment! Use code PAY500. T&C apply.', '2026-09-15T11:06:00Z', 'VM-PAYTMB-S', 'h-a4'),
      sms('Your UPI txn of Rs 500.00 to SWIGGY has failed. Amount, if debited, will be refunded.', '2026-09-15T11:07:00Z', 'VM-HDFCBK-S', 'h-a5'),
      sms('Your A/c XX4521 balance is Rs 45,000.00 as on 15-Sep-26.', '2026-09-15T11:08:00Z', 'VM-HDFCBK-S', 'h-a6'),
    ]);
    expect(res.status).toBe(200);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'CANDIDATE_CREATED', 'IGNORED', 'IGNORED', 'IGNORED', 'IGNORED']);
    expect(res.body.slice(2).map((r: any) => r.reason)).toEqual(['otp', 'promotional', 'failed_or_declined', 'no_money_movement']);

    const rows = await pending();
    expect(rows).toHaveLength(2);
    const debit = rows.find((r) => r.direction === 'DEBIT');
    expect(Number(debit.amount)).toBe(250);
    expect(debit.merchant).toBe('SWIGGY');
    expect(debit.account_id).toBe(hdfcId);               // matched by the last four digits
    expect(debit.reference_number).toBe('625012345678');
    expect(debit.transaction_date.slice(0, 10)).toBe('2026-09-15');
    const credit = rows.find((r) => r.direction === 'CREDIT');
    expect(Number(credit.amount)).toBe(25000);
    expect(credit.transaction_type).toBe('INCOME');
  });

  it('is idempotent: sending the same messages again changes nothing', async () => {
    const again = await sync([sms('x', '2026-09-15T10:00:00Z', 'VM-HDFCBK-S', 'h-a1')]);
    expect(statuses(again)).toEqual(['DUPLICATE_EVENT']);
    expect(await pending()).toHaveLength(2);
  });
});

describe('several genuine transactions are kept', () => {
  it('keeps two same-amount payments on one day (different references)', async () => {
    const res = await sync([
      sms('Rs 100.00 debited from A/c XX4521 to CHAI POINT on 16-09-26. UPI Ref 700000000001', '2026-09-16T08:00:00Z', 'VM-HDFCBK-S', 'h-b1'),
      sms('Rs 100.00 debited from A/c XX4521 to CHAI POINT on 16-09-26. UPI Ref 700000000002', '2026-09-16T09:30:00Z', 'VM-HDFCBK-S', 'h-b2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'CANDIDATE_CREATED']);
  });

  it('keeps two same-amount card swipes with no reference from the same sender', async () => {
    const res = await sync([
      sms('INR 60.00 spent on HDFC Bank Card XX4521 at PARKING on 17-09-26.', '2026-09-17T08:00:00Z', 'VM-HDFCBK-S', 'h-c1'),
      sms('INR 60.00 spent on HDFC Bank Card XX4521 at PARKING on 17-09-26.', '2026-09-17T08:03:00Z', 'VM-HDFCBK-S', 'h-c2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'CANDIDATE_CREATED']);
  });

  it('keeps the same amount on different days', async () => {
    const res = await sync([
      sms('Rs 333.00 debited from A/c XX4521 to ZOMATO on 18-09-26.', '2026-09-18T08:00:00Z', 'VM-HDFCBK-S', 'h-d1'),
      sms('Rs 333.00 debited from A/c XX4521 to ZOMATO on 19-09-26.', '2026-09-19T08:00:00Z', 'VM-HDFCBK-S', 'h-d2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'CANDIDATE_CREATED']);
  });
});

describe('one payment is shown once', () => {
  it('collapses the bank alert and the UPI app alert for the same reference', async () => {
    const res = await sync([
      sms('Rs.640.00 debited from A/c XX4521 on 20-09-26 to BIGBASKET. UPI Ref 710000000001', '2026-09-20T08:00:00Z', 'VM-HDFCBK-S', 'h-e1'),
      sms('Paid Rs 640.00 to BIGBASKET via UPI. Txn ID 710000000001 from A/c XX4521', '2026-09-20T08:00:40Z', 'VM-PAYTMB-S', 'h-e2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'DUPLICATE_TRANSACTION']);
    expect(res.body[1].reason).toBe('SAME_REFERENCE');
  });

  it('collapses two alerts from different senders a minute apart even without a reference', async () => {
    const res = await sync([
      sms('Rs.710.00 debited from A/c XX4521 on 21-09-26 to DMART.', '2026-09-21T08:00:00Z', 'VM-HDFCBK-S', 'h-f1'),
      sms('Rs 710.00 paid to DMART via UPI from A/c XX4521', '2026-09-21T08:01:00Z', 'VM-PAYTMB-S', 'h-f2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'DUPLICATE_TRANSACTION']);
    expect(res.body[1].reason).toBe('SAME_PAYMENT_TWO_ALERTS');
  });

  it('does NOT collapse different-sender alerts that are hours apart', async () => {
    const res = await sync([
      sms('Rs.820.00 debited from A/c XX4521 on 22-09-26 to METRO.', '2026-09-22T06:00:00Z', 'VM-HDFCBK-S', 'h-g1'),
      sms('Rs 820.00 paid to METRO via UPI from A/c XX4521', '2026-09-22T12:00:00Z', 'VM-PAYTMB-S', 'h-g2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'CANDIDATE_CREATED']);
  });
});

describe('manual entries are matched one to one', () => {
  it('absorbs one SMS into an existing manual entry but still shows the second purchase', async () => {
    const manual = await request(app).post('/api/transactions').set(headers()).send({ account_id: hdfcId, transaction_type: 'EXPENSE', amount: 45, transaction_date: '2026-09-23', description: 'Auto fare', status: 'CONFIRMED' });
    expect(manual.status).toBe(201);
    const res = await sync([
      sms('Rs 45.00 debited from A/c XX4521 to RAPIDO on 23-09-26. UPI Ref 720000000001', '2026-09-23T07:00:00Z', 'VM-HDFCBK-S', 'h-h1'),
      sms('Rs 45.00 debited from A/c XX4521 to RAPIDO on 23-09-26. UPI Ref 720000000002', '2026-09-23T11:00:00Z', 'VM-HDFCBK-S', 'h-h2'),
    ]);
    expect(res.body[0]).toMatchObject({ status: 'DUPLICATE_TRANSACTION', reason: 'MATCHES_EXISTING_ENTRY' });
    expect(res.body[1].status).toBe('CANDIDATE_CREATED');
    const rows = await pending();
    expect(rows.filter((r) => Number(r.amount) === 45)).toHaveLength(1);
  });
});

describe('dates and review flags', () => {
  it('dates a 1 AM India-time message with that day, not the previous UTC day', async () => {
    const res = await sync([sms('Rs 55.00 debited from A/c XX4521 to NIGHT CAFE. UPI Ref 730000000001', '2026-09-24T19:30:00Z', 'VM-HDFCBK-S', 'h-i1')]); // 25 Sep 01:00 IST
    expect(res.body[0].status).toBe('CANDIDATE_CREATED');
    const row = (await pending()).find((r) => r.reference_number === '730000000001');
    expect(row.transaction_date.slice(0, 10)).toBe('2026-09-25');
  });

  it('keeps investments and card-bill payments out of ordinary spending, with a note', async () => {
    const res = await sync([
      sms('SIP of Rs 5,000.00 for Axis Bluechip debited from A/c XX4521 on 25-09-26.', '2026-09-25T08:00:00Z', 'VM-HDFCBK-S', 'h-j1'),
      sms('Payment of Rs 7,000.00 received on your HDFC Bank Credit Card XX9999 on 25-09-26.', '2026-09-25T09:00:00Z', 'VM-HDFCBK-S', 'h-j2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'CANDIDATE_CREATED']);
    const rows = await pending();
    const sip = rows.find((r) => Number(r.amount) === 5000);
    expect(sip.description).toMatch(/Investments/);
    const card = rows.find((r) => Number(r.amount) === 7000);
    expect(card.transaction_type).toBe('TRANSFER');
    const approve = await request(app).post(`/api/automation/candidates/${card.id}/approve`).set(headers()).send({});
    expect(approve.status).toBe(400);
    expect(approve.body.code).toBe('USE_TRANSFER_SERVICE');
  });

  it('will not book a foreign-currency amount as rupees', async () => {
    const res = await sync([sms('USD 10.00 spent on HDFC Bank Card XX4521 at NETFLIX.COM on 25-09-26.', '2026-09-25T10:00:00Z', 'VM-HDFCBK-S', 'h-usd1')]);
    const row = (await pending()).find((r) => r.currency === 'USD');
    expect(res.body[0].status).toBe('CANDIDATE_CREATED');
    expect(row.description).toMatch(/not rupees/);
    const approve = await request(app).post(`/api/automation/candidates/${row.id}/approve`).set(headers()).send({});
    expect(approve.status).toBe(400);
    expect(approve.body.code).toBe('FOREIGN_CURRENCY');
  });

  it('never auto-approves an investment, but auto-approves a clean high-confidence debit', async () => {
    await pool.query(`INSERT INTO automatic_transaction_settings (user_id, approval_mode, confidence_threshold) VALUES ($1, 'AUTO_APPROVE_HIGH_CONFIDENCE', 0.9)
                      ON CONFLICT (user_id) DO UPDATE SET approval_mode = 'AUTO_APPROVE_HIGH_CONFIDENCE', confidence_threshold = 0.9`, [userId]);
    const res = await sync([
      sms('Sent Rs.10000.00 From HDFC Bank A/C *4521 To ZERODHA BROKING LTD On 26/09/26 Ref 740000000001', '2026-09-26T08:00:00Z', 'VM-HDFCBK-S', 'h-k1'),
      sms('Sent Rs.321.00 From HDFC Bank A/C *4521 To BLINKIT On 26/09/26 Ref 740000000002', '2026-09-26T09:00:00Z', 'VM-HDFCBK-S', 'h-k2'),
    ]);
    expect(statuses(res)).toEqual(['CANDIDATE_CREATED', 'CANDIDATE_CREATED']);
    const review = await pending();
    expect(review.some((r) => Number(r.amount) === 10000)).toBe(true);           // still waiting for a human
    expect(review.some((r) => Number(r.amount) === 321)).toBe(false);            // booked automatically
    const tx = await pool.query(`SELECT source_type FROM transactions WHERE household_id = $1 AND amount = 321`, [householdId]);
    expect(tx.rows[0].source_type).toBe('SMS');
    await pool.query(`UPDATE automatic_transaction_settings SET approval_mode = 'MANUAL_APPROVAL' WHERE user_id = $1`, [userId]);
  });
});

describe('approve, reject and safety', () => {
  it('approves a candidate into a ledger transaction exactly once', async () => {
    const res = await sync([sms('Rs 140.00 debited from A/c XX4521 to LIBRARY on 27-09-26. UPI Ref 750000000001', '2026-09-27T08:00:00Z', 'VM-HDFCBK-S', 'h-l1')]);
    const id = res.body[0].candidateId;
    const ok = await request(app).post(`/api/automation/candidates/${id}/approve`).set(headers()).send({});
    expect(ok.status).toBe(200);
    expect(Number(ok.body.transaction.amount)).toBe(140);
    const again = await request(app).post(`/api/automation/candidates/${id}/approve`).set(headers()).send({});
    expect(again.status).toBe(404);
    expect((await pending()).some((r) => r.id === id)).toBe(false);
  });

  it('rejects a candidate and answers bad ids with 404, not 500', async () => {
    const res = await sync([sms('Rs 141.00 debited from A/c XX4521 to LIBRARY on 27-09-26. UPI Ref 750000000002', '2026-09-27T09:00:00Z', 'VM-HDFCBK-S', 'h-m1')]);
    expect((await request(app).post(`/api/automation/candidates/${res.body[0].candidateId}/reject`).set(headers()).send({})).status).toBe(200);
    expect((await request(app).post('/api/automation/candidates/not-an-id/approve').set(headers()).send({})).status).toBe(404);
    expect((await request(app).post('/api/automation/candidates/not-an-id/reject').set(headers()).send({})).status).toBe(404);
  });

  it('isolates households', async () => {
    const mine = (await pending()).find((r) => Number(r.amount) === 250);
    expect(await pending(strangerJwt, strangerHousehold)).toEqual([]);
    const steal = await request(app).post(`/api/automation/candidates/${mine.id}/approve`).set(headers(strangerJwt, strangerHousehold)).send({});
    expect(steal.status).toBe(404);
    expect((await sync([sms('Rs 1.00 debited', '2026-09-15T10:00:00Z')], strangerJwt, householdId)).status).toBe(403);
  });

  it('validates the request and each message separately', async () => {
    const mixed = await sync([
      { messageHash: 'ok-1', sender: 'VM-HDFCBK-S', body: 'Rs 12.00 debited from A/c XX4521 to KIOSK on 28-09-26. UPI Ref 760000000001', receivedAt: at('2026-09-28T08:00:00Z') },
      { messageHash: '', body: 'x', receivedAt: at('2026-09-28T08:00:00Z') },
      { messageHash: 'bad-date', sender: 'X', body: 'Rs 5 debited', receivedAt: 'not a date' },
      { messageHash: 'too-long', sender: 'X', body: 'a'.repeat(2500), receivedAt: at('2026-09-28T08:00:00Z') },
      { messageHash: 'future-1', sender: 'X', body: 'Rs 5 debited', receivedAt: '2999-01-01T00:00:00Z' },
      'garbage',
    ]);
    expect(mixed.status).toBe(200);
    expect(statuses(mixed)).toEqual(['CANDIDATE_CREATED', 'ERROR', 'ERROR', 'ERROR', 'ERROR', 'ERROR']);
    expect((await request(app).post('/api/automation/candidates/sync').set({ Authorization: `Bearer ${jwt}`, 'x-household-id': householdId }).send({ candidates: [] })).status).toBe(400);
    expect((await request(app).post('/api/automation/candidates/sync').set(headers()).send({ candidates: 'nope' })).status).toBe(400);
    expect((await sync(Array.from({ length: 201 }, (_, i) => sms('Rs 1 debited', '2026-09-28T08:00:00Z', 'S', `big-${i}`)))).status).toBe(400);
    expect((await request(app).post('/api/automation/candidates/sync').send({ candidates: [] })).status).toBe(401);
  });

  it('retries a message whose earlier processing failed', async () => {
    const hash = 'h-retry-1';
    await pool.query(`INSERT INTO sms_ingestion_events (user_id, device_id, message_hash, sender, received_at, processing_status) VALUES ($1,'dev-test-1',$2,'VM-HDFCBK-S',NOW(),'FAILED')`, [userId, hash]);
    const res = await sync([sms('Rs 31.00 debited from A/c XX4521 to KIOSK on 28-09-26. UPI Ref 770000000001', new Date().toISOString(), 'VM-HDFCBK-S', hash)]);
    expect(res.body[0].status).toBe('CANDIDATE_CREATED');
  });
});

describe('scan state (last sync time)', () => {
  const state = async (t = jwt, hh = householdId) => (await request(app).get('/api/automation/sync-state').set(headers(t, hh))).body.data;
  const scanDone = (body: any, device = 'dev-test-1', t = jwt, hh = householdId) => request(app).post('/api/automation/scan-complete').set(headers(t, hh, device)).send(body);

  it('reports the newest message processed and what is waiting for review', async () => {
    const s = await state();
    expect(s.latestMessageAt).toBeTruthy();
    expect(s.messagesProcessed).toBeGreaterThan(10);
    expect(s.pendingDrafts).toBe((await pending()).length);
    expect(s.oldestPendingDate).toBeTruthy();
  });

  it('stores when a scan finished, even one that found nothing, and returns it later', async () => {
    const before = Date.now();
    const started = new Date(before - 4000).toISOString();
    const res = await scanDone({ scanStartedAt: started, scanned: 120, matched: 0, created: 0, ignored: 0, duplicates: 0, errors: 0, trigger: 'BACKGROUND' });
    expect(res.status).toBe(200);
    const s = await state();
    expect(Date.parse(s.lastScanAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(s.lastScanStartedAt).toBe(started);
    expect(s.lastScanInfo).toMatchObject({ scanned: 120, matched: 0, trigger: 'BACKGROUND' });
  });

  it('keeps the newest scan across devices and ignores a made-up start time', async () => {
    await scanDone({ scanStartedAt: '1999-01-01T00:00:00Z', scanned: 5, matched: 5, created: 5, ignored: 0, duplicates: 0, errors: 0 }, 'dev-other');
    const s = await state();
    expect(s.lastScanInfo.scanned).toBe(5);                  // newest scan, from the other device
    expect(s.lastScanStartedAt).toBeNull();                  // 1999 is not believable, so it is not stored
    await scanDone({ scanStartedAt: new Date(Date.now() + 3_600_000).toISOString(), scanned: 1, matched: 1 }, 'dev-other');
    expect((await state()).lastScanStartedAt).toBeNull();    // nor is a time in the future
  });

  it('validates the report and keeps users apart', async () => {
    expect((await scanDone({ scanned: -1, matched: 0 })).status).toBe(400);
    expect((await scanDone({ scanned: 'many', matched: 0 })).status).toBe(400);
    expect((await scanDone({ scanned: 1.5, matched: 0 })).status).toBe(400);
    expect((await request(app).post('/api/automation/scan-complete').set({ Authorization: `Bearer ${jwt}`, 'x-household-id': householdId }).send({ scanned: 1, matched: 1 })).status).toBe(400);
    const theirs = await state(strangerJwt, strangerHousehold);
    expect(theirs).toMatchObject({ lastScanAt: null, latestMessageAt: null, messagesProcessed: 0, pendingDrafts: 0 });
    expect((await request(app).get('/api/automation/sync-state')).status).toBe(401);
  });
});
