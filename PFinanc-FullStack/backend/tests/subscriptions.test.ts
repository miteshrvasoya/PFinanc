import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { Charge, addCycle, detectSubscriptions, findLeaks, merchantKey, nextOnOrAfter, totals } from '../src/modules/subscriptions/detect.js';

const TODAY = '2026-12-10';
const c = (date: string, amount: number, merchant: string, description = '', accountType = 'BANK'): Charge => ({ date, amount, merchant, description: description || merchant, accountType });

describe('dates', () => {
  it('adds cycles and keeps month ends sensible', () => {
    expect(addCycle('2026-01-31', 'MONTHLY')).toBe('2026-02-28');
    expect(addCycle('2024-01-31', 'MONTHLY')).toBe('2024-02-29');
    expect(addCycle('2026-11-30', 'QUARTERLY')).toBe('2027-02-28');
    expect(addCycle('2026-03-05', 'WEEKLY')).toBe('2026-03-12');
    expect(addCycle('2026-12-15', 'YEARLY')).toBe('2027-12-15');
  });
  it('finds the next renewal on or after a day', () => {
    expect(nextOnOrAfter('2026-09-05', 'MONTHLY', '2026-12-10')).toBe('2027-01-05');
    expect(nextOnOrAfter('2026-12-10', 'MONTHLY', '2026-12-10')).toBe('2026-12-10');
  });
});

describe('merchant names', () => {
  it('collapses known services and cleans references', () => {
    expect(merchantKey('NETFLIX.COM', null)).toMatchObject({ key: 'netflix', category: 'Streaming' });
    expect(merchantKey(null, 'UPI-AMAZON PRIME-9876543210@ybl-Ref 123456').key).toBe('amazon prime');
    expect(merchantKey(null, 'UPI/ACME GYM SERVICES/402312345678').key).toBe('acme gym');
    expect(merchantKey('', '12345').key).toBe('');
  });
});

describe('detection', () => {
  it('finds a monthly subscription, its price rise and the next date', () => {
    const d = detectSubscriptions([c('2026-08-05', 499, 'Netflix'), c('2026-09-05', 499, 'Netflix'), c('2026-10-05', 499, 'Netflix'), c('2026-11-05', 649, 'Netflix')], TODAY);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ key: 'netflix', cycle: 'MONTHLY', amount: 649, previousAmount: 499, confidence: 'high', occurrences: 4, lastCharged: '2026-11-05', nextDue: '2027-01-05' });
  });
  it('does not mistake frequent or irregular spending for subscriptions', () => {
    const swiggy = ['2026-11-01', '2026-11-04', '2026-11-09', '2026-11-20', '2026-12-01'].map((d, i) => c(d, 200 + i * 90, 'Swiggy'));
    const groceries = ['2026-09-03', '2026-10-17', '2026-11-30'].map((d, i) => c(d, 900 + i * 700, 'DMart'));
    expect(detectSubscriptions([...swiggy, ...groceries], TODAY)).toEqual([]);
  });
  it('counts the same bill seen twice on one day once', () => {
    const rows = ['2026-09-07', '2026-10-07', '2026-11-07'].flatMap((d) => [c(d, 199, 'Hotstar'), c(d, 199, 'Hotstar')]);
    expect(detectSubscriptions(rows, TODAY)[0]).toMatchObject({ occurrences: 3, key: 'disney+ hotstar' });
  });
  it('reads UPI and card autopay, and a single known autopay as a medium guess', () => {
    const upi = [c('2026-10-12', 119, null as any, 'UPI-GYM FITNESS CLUB-q123@okaxis-Ref 4412'), c('2026-11-12', 119, null as any, 'UPI-GYM FITNESS CLUB-q123@okaxis-Ref 9981')];
    expect(detectSubscriptions(upi, TODAY)[0]).toMatchObject({ paymentMethod: 'UPI', cycle: 'MONTHLY', confidence: 'medium', occurrences: 2 });
    const card = ['2026-09-15', '2026-10-15', '2026-11-15'].map((d) => c(d, 129, 'Spotify', 'SPOTIFY INDIA', 'CREDIT_CARD'));
    expect(detectSubscriptions(card, TODAY)[0]).toMatchObject({ paymentMethod: 'CARD', confidence: 'high' });
    const one = detectSubscriptions([c('2026-11-20', 649, 'Netflix', 'NETFLIX e-mandate autopay debit')], TODAY);
    expect(one[0]).toMatchObject({ confidence: 'medium', occurrences: 1, paymentMethod: 'AUTOPAY' });
    expect(detectSubscriptions([c('2026-11-20', 649, 'Netflix')], TODAY)).toEqual([]);
  });
  it('finds yearly and weekly cycles', () => {
    expect(detectSubscriptions([c('2025-12-20', 1499, 'Amazon Prime'), c('2024-12-20', 1499, 'Amazon Prime')], TODAY)[0]).toMatchObject({ cycle: 'YEARLY', nextDue: '2026-12-20' });
    expect(detectSubscriptions(['2026-11-19', '2026-11-26', '2026-12-03'].map((d) => c(d, 150, 'Milk Basket Plan')), TODAY)[0].cycle).toBe('WEEKLY');
  });
  it('ignores a price that jumps around for a merchant that is not a known service', () => {
    const rows = ['2026-09-01', '2026-10-01', '2026-11-01'].map((d, i) => c(d, [300, 2200, 90][i], 'Corner Store'));
    expect(detectSubscriptions(rows, TODAY)).toEqual([]);
  });
});

describe('leaks', () => {
  const sub = (o: any) => ({ id: o.name, name: o.name, amount: 100, cycle: 'MONTHLY' as const, category: null, status: 'ACTIVE', lastCharged: '2026-12-01', nextDue: '2027-01-01', previousAmount: null, ...o });
  it('flags price rises, overlapping services, quiet ones and near yearly renewals', () => {
    const leaks = findLeaks([
      sub({ name: 'Netflix', category: 'Streaming', amount: 649, previousAmount: 499 }),
      sub({ name: 'Hotstar', category: 'Streaming', amount: 299 }),
      sub({ name: 'Old gym', lastCharged: '2026-08-01' }),
      sub({ name: 'Prime', cycle: 'YEARLY', amount: 1499, lastCharged: '2025-12-15', nextDue: '2026-12-15' }),
      sub({ name: 'Cancelled thing', status: 'CANCELLED', lastCharged: '2026-01-01' }),
    ], TODAY);
    const kinds = leaks.map((l) => `${l.kind}:${l.subscriptionIds.join('+')}`);
    expect(kinds).toEqual(expect.arrayContaining(['PRICE_HIKE:Netflix', 'OVERLAP:Netflix+Hotstar', 'NO_RECENT_CHARGE:Old gym', 'RENEWING_SOON:Prime']));
    expect(kinds.join()).not.toContain('Cancelled thing');
    expect(leaks.find((l) => l.kind === 'PRICE_HIKE')).toMatchObject({ yearlyImpact: 1800 });
    expect(leaks[0].severity).toBe('watch');
  });
  it('totals the active ones as monthly and yearly cost', () => {
    expect(totals([{ amount: 100, cycle: 'MONTHLY', status: 'ACTIVE' }, { amount: 1200, cycle: 'YEARLY', status: 'ACTIVE' }, { amount: 999, cycle: 'MONTHLY', status: 'CANCELLED' }])).toEqual({ activeCount: 2, monthly: 200, yearly: 2400 });
  });
});

// ── the API, on real data ────────────────────────────────────────────────────
let jwt = '', householdId = '', strangerJwt = '', strangerHousehold = '', acc = '';
const h = (t = jwt, hh = householdId) => ({ Authorization: `Bearer ${t}`, 'x-household-id': hh });
const api = (m: 'get' | 'post' | 'patch' | 'delete', url: string, body?: any, t = jwt, hh = householdId) => (request(app) as any)[m](`/api/subscriptions${url}`).set(h(t, hh)).send(body);
const monthsAgo = (n: number, day = 5) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); d.setUTCDate(day); return d.toISOString().slice(0, 10); };
const tx = (date: string, amount: number, description: string, extra: any = {}) =>
  request(app).post('/api/transactions').set(h()).send({ account_id: acc, transaction_type: 'EXPENSE', amount, transaction_date: date, description, status: 'CONFIRMED', ...extra });

beforeAll(async () => {
  await runMigrations();
  await runSeed();
  const reg = await request(app).post('/api/auth/register').send({ email: `sub_${Date.now()}@test.local`, password: 'Password@123', name: 'Sub Tester' });
  jwt = reg.body.data.token; householdId = reg.body.data.defaultHouseholdId;
  const s = await request(app).post('/api/auth/register').send({ email: `sub2_${Date.now()}@test.local`, password: 'Password@123', name: 'Stranger' });
  strangerJwt = s.body.data.token; strangerHousehold = s.body.data.defaultHouseholdId;
  acc = (await request(app).post('/api/accounts').set(h()).send({ name: 'Main', account_type: 'BANK', account_number: '1234567890125555', opening_balance: 100000 })).body.data.id;
  for (const n of [3, 2, 1]) await tx(monthsAgo(n), 199, 'Hotstar', { merchant_name: 'Hotstar' });
  for (const [n, amt] of [[3, 499], [2, 499], [1, 649]] as const) await tx(monthsAgo(n, 9), amt, 'Netflix', { merchant_name: 'Netflix' });
  await tx(monthsAgo(2, 12), 119, 'UPI-FIT CLUB-x@okaxis-Ref 1', {});
  await tx(monthsAgo(1, 12), 119, 'UPI-FIT CLUB-x@okaxis-Ref 2', {});
  await tx(monthsAgo(1, 20), 640, 'Groceries', { merchant_name: 'DMart' });
});
afterAll(async () => { await pool.end(); });

describe('subscriptions API', () => {
  let netflixId = '';
  it('detects automatically: steady charges are filed, weaker guesses are suggestions, and leaks are reported', async () => {
    const res = await api('get', '');
    expect(res.status).toBe(200);
    const names = res.body.data.subscriptions.map((s: any) => s.name);
    expect(names).toEqual(expect.arrayContaining(['Netflix', 'Disney+ Hotstar']));
    expect(res.body.data.subscriptions.find((s: any) => s.name === 'Netflix')).toMatchObject({ source: 'DETECTED', amount: 649, previousAmount: 499, cycle: 'MONTHLY', status: 'ACTIVE' });
    expect(res.body.data.suggestions.map((s: any) => s.name)).toEqual(['Fit Club']);
    expect(res.body.data.leaks.map((l: any) => l.kind)).toEqual(expect.arrayContaining(['PRICE_HIKE', 'OVERLAP']));
    expect(res.body.data.totals.activeCount).toBe(2);
    netflixId = res.body.data.subscriptions.find((s: any) => s.name === 'Netflix').id;
    const again = await api('get', '');
    expect(again.body.data.subscriptions).toHaveLength(2); // reading again files nothing twice
  });
  it('adds a suggestion with one tap', async () => {
    const sug = (await api('get', '')).body.data.suggestions[0];
    const add = await api('post', '', { name: sug.name, amount: sug.amount, cycle: sug.cycle, paymentMethod: sug.paymentMethod, key: sug.key, source: 'DETECTED' });
    expect(add.status).toBe(201);
    const after = (await api('get', '')).body.data;
    expect(after.subscriptions.map((s: any) => s.name)).toContain('Fit Club');
    expect(after.suggestions).toEqual([]);
  });
  it('adds one by hand, rejects bad input and duplicates', async () => {
    const ok = await api('post', '', { name: 'Gym membership', amount: 1500, cycle: 'QUARTERLY', nextDue: '2027-01-15', paymentMethod: 'AUTOPAY', accountId: acc });
    expect(ok.status).toBe(201);
    const list = (await api('get', '')).body.data;
    expect(list.subscriptions.find((s: any) => s.name === 'Gym membership')).toMatchObject({ source: 'MANUAL', amount: 1500, cycle: 'QUARTERLY', paymentMethod: 'AUTOPAY', yearlyCost: 6000 });
    expect((await api('post', '', { name: 'Gym membership', amount: 1500 })).status).toBe(409);
    expect((await api('post', '', { name: '', amount: 10 })).status).toBe(400);
    expect((await api('post', '', { name: 'X', amount: -5 })).status).toBe(400);
    expect((await api('post', '', { name: 'X', amount: 5, cycle: 'DAILY' })).status).toBe(400);
    expect((await api('post', '', { name: 'X', amount: 5, nextDue: 'tomorrow' })).status).toBe(400);
    expect((await api('post', '', { name: 'X', amount: 5, accountId: '00000000-0000-0000-0000-000000000000' })).status).toBe(404);
  });
  it('edits, pauses and removes; a removed detection stays gone', async () => {
    expect((await api('patch', `/${netflixId}`, { status: 'PAUSED' })).status).toBe(200);
    expect((await api('get', '')).body.data.totals.activeCount).toBe(3);
    expect((await api('patch', `/${netflixId}`, { status: 'ACTIVE', notes: 'family plan' })).status).toBe(200);
    expect((await api('patch', `/${netflixId}`, {})).status).toBe(400);
    expect((await api('delete', `/${netflixId}`)).status).toBe(200);
    const after = (await api('get', '')).body.data;
    expect(after.subscriptions.map((s: any) => s.name)).not.toContain('Netflix');
    expect(after.suggestions.map((s: any) => s.name)).not.toContain('Netflix');
    const gym = after.subscriptions.find((s: any) => s.name === 'Gym membership');
    expect((await api('delete', `/${gym.id}`)).status).toBe(200);
    expect((await api('get', '')).body.data.subscriptions.map((s: any) => s.name)).not.toContain('Gym membership');
  });
  it('dismisses a suggestion for good, and lets the same service be added again later', async () => {
    await tx(monthsAgo(2, 25), 99, 'UPI-QUIZ CLUB-q@ybl-Ref 8', {});
    await tx(monthsAgo(1, 25), 99, 'UPI-QUIZ CLUB-q@ybl-Ref 9', {});
    const sug = (await api('get', '')).body.data.suggestions.find((s: any) => s.name === 'Quiz Club');
    expect(sug).toBeTruthy();
    expect((await api('post', '/dismiss', { key: sug.key, name: sug.name, amount: sug.amount, cycle: sug.cycle })).status).toBe(200);
    expect((await api('get', '')).body.data.suggestions.map((s: any) => s.name)).not.toContain('Quiz Club');
    expect((await api('post', '', { name: 'Quiz Club', amount: 99, key: sug.key, source: 'DETECTED' })).status).toBe(201);
  });
  it("keeps one person's list private and needs a login", async () => {
    const other = await api('get', '', undefined, strangerJwt, strangerHousehold);
    expect(other.body.data.subscriptions).toEqual([]);
    const mine = (await api('get', '')).body.data.subscriptions[0];
    expect((await api('patch', `/${mine.id}`, { notes: 'x' }, strangerJwt, strangerHousehold)).status).toBe(404);
    expect((await request(app).get('/api/subscriptions')).status).toBe(401);
  });
});

// ── renewal reminders ────────────────────────────────────────────────────────
import { remindersDue, reminderText, whenWord } from '../src/modules/subscriptions/reminders.js';
import { toLocalDateString } from '../src/utils/date.js';

describe('reminder rules', () => {
  const s = (o: any) => ({ id: 'x', name: 'Netflix', amount: 649, status: 'ACTIVE', nextDue: '2026-12-15', remindDays: 3, paymentMethod: 'UPI', ...o });
  it('reminds inside the window and not before, after, or when off', () => {
    expect(remindersDue([s({})], '2026-12-12')).toHaveLength(1);   // 3 days before
    expect(remindersDue([s({})], '2026-12-15')).toHaveLength(1);   // on the day
    expect(remindersDue([s({})], '2026-12-11')).toHaveLength(0);   // 4 days before, window is 3
    expect(remindersDue([s({ remindDays: 5 })], '2026-12-11')).toHaveLength(1);
    expect(remindersDue([s({})], '2026-12-16')).toHaveLength(0);   // already passed
    expect(remindersDue([s({ remindDays: 0 })], '2026-12-14')).toHaveLength(0);
    expect(remindersDue([s({ status: 'PAUSED' }), s({ nextDue: null })], '2026-12-14')).toHaveLength(0);
  });
  it('words the message plainly', () => {
    expect(whenWord(0)).toBe('today'); expect(whenWord(1)).toBe('tomorrow'); expect(whenWord(5)).toBe('in 5 days');
    expect(reminderText({ name: 'Netflix', amount: 649, inDays: 3, paymentMethod: 'UPI' })).toEqual({
      title: 'Netflix renews in 3 days',
      body: '₹649 will be charged in 3 days (UPI autopay). Keep the balance ready, or cancel it now if you no longer need it.',
    });
  });
});

describe('renewal reminders on real data', () => {
  const inDays = (n: number) => { const d = new Date(`${toLocalDateString()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const notes = async () => (await request(app).get('/api/notifications').set(h())).body.data.filter((n: any) => /renews/.test(n.title));

  it('files one reminder when a charge comes within its window, and never repeats it', async () => {
    const add = await api('post', '', { name: 'Spotify Duo', amount: 179, cycle: 'MONTHLY', nextDue: inDays(4), paymentMethod: 'UPI', remindDays: 5 });
    expect(add.status).toBe(201);
    const first = await api('get', '');
    expect(first.body.data.subscriptions.find((x: any) => x.name === 'Spotify Duo')).toMatchObject({ remindDays: 5, daysUntil: 4 });
    expect(first.body.data.remindChoices).toEqual([0, 1, 3, 5, 7, 14]);
    await api('get', ''); await api('get', '');
    const n = (await notes()).filter((x: any) => x.title.startsWith('Spotify Duo'));
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ title: 'Spotify Duo renews in 4 days', link_type: 'subscriptions' });
    expect(n[0].message).toContain('₹179');
  });
  it('does not remind early, or when the reminder is off', async () => {
    await api('post', '', { name: 'Far Away TV', amount: 300, nextDue: inDays(20), remindDays: 3 });
    await api('post', '', { name: 'Silent Plan', amount: 100, nextDue: inDays(1), remindDays: 0 });
    await api('get', '');
    const titles = (await notes()).map((x: any) => x.title);
    expect(titles.some((t: string) => t.startsWith('Far Away TV'))).toBe(false);
    expect(titles.some((t: string) => t.startsWith('Silent Plan'))).toBe(false);
  });
  it('changing the reminder days works and bad values are rejected', async () => {
    const id = (await api('get', '')).body.data.subscriptions.find((x: any) => x.name === 'Far Away TV').id;
    expect((await api('patch', `/${id}`, { remindDays: 14 })).status).toBe(200);
    expect((await api('get', '')).body.data.subscriptions.find((x: any) => x.id === id).remindDays).toBe(14);
    expect((await api('patch', `/${id}`, { remindDays: 30 })).status).toBe(400);
    expect((await api('patch', `/${id}`, { remindDays: 2.5 })).status).toBe(400);
  });
});
