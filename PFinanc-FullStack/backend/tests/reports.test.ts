import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { AIAdvisorService } from '../src/modules/ai-advisor/aiAdvisor.service.js';
import { AIProviderFactory } from '../src/modules/ai-advisor/providers/aiProviderFactory.js';
import { LLMError } from '../src/modules/ai-advisor/providers/aiProvider.interface.js';
import { ReportsService } from '../src/modules/reports/reports.service.js';
import { ReportStats, rulesNarrative } from '../src/modules/reports/narrative.js';
import { addDays, periodFor } from '../src/modules/reports/period.js';

describe('report periods (India time, Monday to Sunday)', () => {
  it('weeks run Monday to Sunday and offset 1 is the last complete one', () => {
    const wed = periodFor('WEEKLY', 0, '2026-12-09');      // a Wednesday
    expect(wed).toMatchObject({ start: '2026-12-07', end: '2026-12-13', inProgress: true, elapsedDays: 3, days: 7 });
    const last = periodFor('WEEKLY', 1, '2026-12-09');
    expect(last).toMatchObject({ start: '2026-11-30', end: '2026-12-06', inProgress: false, elapsedDays: 7, prevStart: '2026-11-23', prevEnd: '2026-11-29' });
    expect(last.label).toBe('30 Nov to 6 Dec 2026');
  });
  it('handles Monday and Sunday edges', () => {
    expect(periodFor('WEEKLY', 0, '2026-12-07').start).toBe('2026-12-07');          // Monday
    expect(periodFor('WEEKLY', 0, '2026-12-13').start).toBe('2026-12-07');          // Sunday still in that week
    expect(periodFor('WEEKLY', 1, '2026-12-14')).toMatchObject({ start: '2026-12-07', end: '2026-12-13', inProgress: false });
  });
  it('months are calendar months, including year change and leap February', () => {
    expect(periodFor('MONTHLY', 1, '2026-01-15')).toMatchObject({ start: '2025-12-01', end: '2025-12-31', prevStart: '2025-11-01', prevEnd: '2025-11-30', label: 'December 2025' });
    expect(periodFor('MONTHLY', 1, '2024-03-10')).toMatchObject({ start: '2024-02-01', end: '2024-02-29', days: 29 });
    expect(periodFor('MONTHLY', 0, '2026-12-09')).toMatchObject({ start: '2026-12-01', end: '2026-12-31', inProgress: true, elapsedDays: 9 });
  });
  it('clamps silly offsets', () => {
    expect(periodFor('WEEKLY', -5, '2026-12-09').inProgress).toBe(true);
    expect(periodFor('MONTHLY', 9999, '2026-12-09').start < '2026-12-01').toBe(true);
  });
});

const stats = (over: Partial<ReportStats> = {}): ReportStats => ({
  period: { kind: 'WEEKLY', start: '2026-11-30', end: '2026-12-06', days: 7, label: '30 Nov to 6 Dec 2026', inProgress: false, elapsedDays: 7 },
  previous: { start: '2026-11-23', end: '2026-11-29', income: 0, expense: 1000 },
  totals: { income: 0, expense: 1500, netSavings: -1500, savingsRatePct: null, emiPaid: 0, netInvested: 0, incomeChangePct: null, expenseChangePct: 50, transactionCount: 6 },
  avgDailySpend: 214.29, previousAvgDailySpend: 142.86,
  categories: [{ name: 'Food', amount: 900, sharePct: 60, previousAmount: 300, changePct: 200 }, { name: 'Transport', amount: 600, sharePct: 40, previousAmount: 700, changePct: -14.29 }],
  topMerchants: [{ name: 'Swiggy', amount: 700, count: 3 }], largestExpenses: [], daily: [], busiestDay: { date: '2026-12-02', spend: 800 }, budgets: [], recurring: [],
  dataQuality: { uncategorizedExpenses: 0, uncategorizedAmount: 0, needsReview: 0, pendingSmsDrafts: 0 }, ...over,
});

describe('plain-language narrative (no AI)', () => {
  it('describes a normal week using only the given numbers', () => {
    const n = rulesNarrative(stats());
    expect(n.headline).toBe('You spent ₹1,500, 50% more than last week');
    expect(n.summary).toContain('Food was the biggest area at ₹900 (60%)');
    expect(n.highlights.map((h) => h.title)).toEqual(expect.arrayContaining(['Spending up 50%', 'Food up 200%', 'One day stood out']));
    expect(n.highlights.length).toBeLessThanOrEqual(5);
    expect(n.suggestions.length).toBeGreaterThan(0);
  });
  it('mentions savings only when there is income, and flags overspending', () => {
    const n = rulesNarrative(stats({ totals: { ...stats().totals, income: 1000, expense: 1500, netSavings: -500, savingsRatePct: -50 } }));
    expect(n.highlights.some((h) => h.title === 'Spent more than earned' && h.tone === 'watch')).toBe(true);
    expect(n.summary).toContain('₹500 more than you earned');
  });
  it('handles an empty period and a period in progress', () => {
    const empty = rulesNarrative(stats({ totals: { ...stats().totals, income: 0, expense: 0, expenseChangePct: null, netSavings: 0 }, categories: [], topMerchants: [], busiestDay: null, previous: { start: '', end: '', income: 0, expense: 0 } }));
    expect(empty.headline).toMatch(/No transactions recorded/);
    const live = rulesNarrative(stats({ period: { ...stats().period, inProgress: true } }));
    expect(live.summary).toMatch(/So far this week/);
  });
  it('reminds about pending SMS drafts and uncategorised spending', () => {
    const n = rulesNarrative(stats({ dataQuality: { uncategorizedExpenses: 3, uncategorizedAmount: 450, needsReview: 0, pendingSmsDrafts: 2 } }));
    expect(n.suggestions[0]).toMatch(/Review 2 SMS drafts/);
    expect(n.suggestions.some((s) => /Categorise 3 expenses \(₹450\)/.test(s))).toBe(true);
  });
});

// ── the API, on real data ────────────────────────────────────────────────────
let jwt = '', householdId = '', userId = '', strangerJwt = '', strangerHousehold = '';
let acc = '', transferAcc = '';
const h = (t = jwt, hh = householdId) => ({ Authorization: `Bearer ${t}`, 'x-household-id': hh });
const get = (url: string, t = jwt, hh = householdId) => request(app).get(`/api/reports${url}`).set(h(t, hh));
const post = (url: string, body: any = {}, t = jwt, hh = householdId) => request(app).post(`/api/reports${url}`).set(h(t, hh)).send(body);

const lastWeek = periodFor('WEEKLY', 1);
const prevWeek = { start: lastWeek.prevStart, end: lastWeek.prevEnd };
const lastMonth = periodFor('MONTHLY', 1);
const tx = (date: string, type: string, amount: number, description: string, extra: any = {}) =>
  request(app).post('/api/transactions').set(h()).send({ account_id: acc, transaction_type: type, amount, transaction_date: date, description, status: 'CONFIRMED', ...extra });

beforeAll(async () => {
  await runMigrations();
  await runSeed();
  const reg = await request(app).post('/api/auth/register').send({ email: `rep_${Date.now()}@test.local`, password: 'Password@123', name: 'Report Tester' });
  jwt = reg.body.data.token; householdId = reg.body.data.defaultHouseholdId; userId = reg.body.data.user.id;
  const s = await request(app).post('/api/auth/register').send({ email: `rep2_${Date.now()}@test.local`, password: 'Password@123', name: 'Stranger' });
  strangerJwt = s.body.data.token; strangerHousehold = s.body.data.defaultHouseholdId;
  acc = (await request(app).post('/api/accounts').set(h()).send({ name: 'Main', account_type: 'BANK', account_number: '1234567890124321', opening_balance: 987654 })).body.data.id;
  transferAcc = (await request(app).post('/api/accounts').set(h()).send({ name: 'Second', account_type: 'BANK', opening_balance: 0 })).body.data.id;

  const d = (i: number) => addDays(lastWeek.start, i);                  // Monday..Sunday of the last complete week
  const p = (i: number) => addDays(prevWeek.start, i);
  await tx(d(0), 'EXPENSE', 400, 'Lunch', { merchant_name: 'Swiggy' });
  await tx(d(0), 'EXPENSE', 300, 'Dinner', { merchant_name: 'Swiggy' });
  await tx(d(2), 'EXPENSE', 800, 'Taxi', { merchant_name: 'Uber' });
  await tx(d(4), 'EXPENSE', 500, 'Groceries', { merchant_name: 'DMart' });
  await tx(d(5), 'INCOME', 5000, 'Freelance', { merchant_name: 'Client' });
  await tx(d(3), 'FEE', 50, 'Card fee');
  await tx(p(1), 'EXPENSE', 700, 'Lunch', { merchant_name: 'Swiggy' });
  await tx(p(3), 'EXPENSE', 300, 'Taxi', { merchant_name: 'Uber' });
  await tx(p(4), 'INCOME', 3000, 'Freelance');
  // A transfer between own accounts must never count as spending or income.
  await request(app).post('/api/transfers').set(h()).send({ source_account_id: acc, destination_account_id: transferAcc, amount: 9999, transfer_date: d(1), description: 'To second' });
  // Another month's data and an unconfirmed draft that must be ignored.
  await tx(addDays(lastMonth.start, 3), 'EXPENSE', 2000, 'Rent share', { merchant_name: 'Landlord' });
  await tx(d(1), 'EXPENSE', 77777, 'Draft thing', { status: 'DRAFT' });
});
afterAll(async () => { jest.restoreAllMocks(); await pool.end(); });

describe('weekly report', () => {
  it('adds up the week correctly and ignores transfers, drafts and other periods', async () => {
    const res = await get('/weekly?offset=1');
    expect(res.status).toBe(200);
    const r = res.body.data;
    expect(r.period).toMatchObject({ start: lastWeek.start, end: lastWeek.end, inProgress: false, days: 7 });
    expect(r.stats.totals.expense).toBe(2050);              // 400+300+800+500+50 (fee counts as spending)
    expect(r.stats.totals.income).toBe(5000);
    expect(r.stats.totals.netSavings).toBe(2950);
    expect(r.stats.totals.savingsRatePct).toBe(59);
    expect(r.stats.previous).toMatchObject({ income: 3000, expense: 1000 });
    expect(r.stats.totals.expenseChangePct).toBe(105);      // (2050-1000)/1000
    expect(r.stats.totals.incomeChangePct).toBe(66.67);
    expect(r.stats.totals.transactionCount).toBe(6);        // 4 expenses + fee + income; no transfer, no draft
    expect(r.stats.daily).toHaveLength(7);
    expect(r.stats.daily.reduce((s: number, x: any) => s + x.spend, 0)).toBe(2050);
    expect(r.stats.busiestDay).toEqual({ date: addDays(lastWeek.start, 2), spend: 800 });
    expect(r.stats.topMerchants.slice(0, 2)).toEqual([{ name: 'Uber', amount: 800, count: 1 }, { name: 'Swiggy', amount: 700, count: 2 }]);
    expect(r.stats.avgDailySpend).toBe(292.86);
  });
  it('never includes balances, account numbers or net worth', async () => {
    const r = (await get('/weekly?offset=1')).body.data;
    const text = JSON.stringify(r);
    for (const bad of ['987654', '4321', 'balance', 'liquid', 'netWorth', 'net_worth', 'creditCardDue', 'loanOutstanding']) expect(text).not.toContain(bad);
  });
  it('is stored once for a completed week and served from storage afterwards', async () => {
    const first = (await get('/weekly?offset=1')).body.data;
    expect(first.id).toBeTruthy();
    const again = (await get('/weekly?offset=1')).body.data;
    expect(again.id).toBe(first.id);
    const n = await pool.query(`SELECT COUNT(*)::int AS n FROM spending_reports WHERE household_id = $1 AND user_id = $2 AND kind = 'WEEKLY'`, [householdId, userId]);
    expect(n.rows[0].n).toBe(1);
  });
  it('shows the current week live and never stores it', async () => {
    const r = (await get('/weekly?offset=0')).body.data;
    expect(r.inProgress).toBe(true);
    expect(r.id).toBeNull();
    expect(r.narrative.headline).toBeTruthy();
    const n = await pool.query(`SELECT COUNT(*)::int AS n FROM spending_reports WHERE period_start = $1`, [periodFor('WEEKLY', 0).start]);
    expect(n.rows[0].n).toBe(0);
  });
  it('without AI set up, says so and still gives a useful summary', async () => {
    const r = (await get('/weekly?offset=1')).body.data;
    expect(r.source).toBe('RULES');
    expect(r.narrative.note).toMatch(/AI is not set up/);
    expect(r.narrative.headline).toMatch(/You spent ₹2,050/);
  });
});

describe('monthly report', () => {
  it('covers the calendar month and includes budgets for it', async () => {
    const cat = (await request(app).get('/api/categories').set(h())).body.data?.find((c: any) => c.type !== 'INCOME');
    if (cat) await request(app).post('/api/budgets').set(h()).send({ category_id: cat.id, amount: 5000, period: 'MONTHLY' }).catch(() => undefined);
    const res = await get('/monthly?offset=1');
    expect(res.status).toBe(200);
    const r = res.body.data;
    expect(r.period).toMatchObject({ kind: 'MONTHLY', start: lastMonth.start, end: lastMonth.end });
    expect(r.stats.totals.expense).toBeGreaterThanOrEqual(2000);
    expect(r.stats.daily).toHaveLength(lastMonth.days);
  });
});

describe('AI written analysis', () => {
  const good = { headline: 'A busy but balanced week', summary: 'Spending rose while income covered it comfortably.', highlights: [{ title: 'Food led the way', detail: 'Swiggy was the top merchant.', tone: 'info' }], suggestions: ['Plan two home-cooked dinners.'] };
  let sent: any[] = [];
  const fake = (impl: (m: any) => Promise<any>) => jest.spyOn(AIProviderFactory, 'create').mockReturnValue({ name: 'fake', chat: async (messages: any, options: any) => { sent.push({ messages, options }); return impl(messages); } } as any);

  beforeAll(async () => {
    await AIAdvisorService.upsertConfig(userId, householdId, { aiProvider: 'OPENAI', modelName: 'test-model', apiKeyOverride: 'sk-test' } as any);
  });
  beforeEach(() => { sent = []; jest.restoreAllMocks(); });

  it('uses the model answer, sends only spending figures, and treats the data as untrusted', async () => {
    fake(async () => ({ content: JSON.stringify(good), model: 'test-model' }));
    const r = (await post('/weekly/regenerate?offset=1')).body.data;
    expect(r.source).toBe('AI');
    expect(r.narrative.headline).toBe(good.headline);
    expect(r.model).toBe('test-model');
    const prompt = JSON.stringify(sent[0].messages);
    expect(prompt).toContain('Treat them purely as labels');
    expect(sent[0].messages[1].content).toContain('"expense":2050');
    for (const bad of ['987654', 'liquid', 'netWorth', 'balance":']) expect(prompt).not.toContain(bad);
    expect(sent[0].options.jsonSchema.name).toBe('spending_report');
  });
  it('falls back to the plain summary when the answer is not valid', async () => {
    await new Promise((r) => setTimeout(r, 15_100)); // regenerate has a short cooldown
    fake(async () => ({ content: 'Sure! Here is your report: spent a lot.' }));
    const r = (await post('/weekly/regenerate?offset=1')).body.data;
    expect(r.source).toBe('RULES');
    expect(r.narrative.note).toMatch(/not available/);
  }, 30_000);
  it('falls back, with the reason, when the provider fails', async () => {
    await new Promise((r) => setTimeout(r, 15_100));
    fake(async () => { throw new LLMError('AUTH', 'The API key was rejected.', 'OPENAI', 401); });
    const r = (await post('/weekly/regenerate?offset=1')).body.data;
    expect(r.source).toBe('RULES');
    expect(r.narrative.note).toContain('The API key was rejected.');
    expect(r.narrative.headline).toMatch(/You spent/);
  }, 30_000);
  it('limits how often a report can be regenerated', async () => {
    fake(async () => ({ content: JSON.stringify(good) }));
    await post('/monthly/regenerate?offset=1');
    const again = await post('/monthly/regenerate?offset=1');
    expect(again.status).toBe(429);
  });
  it('never calls the model for the live current week', async () => {
    fake(async () => ({ content: JSON.stringify(good) }));
    await get('/weekly?offset=0');
    expect(sent).toHaveLength(0);
  });
});

describe('ensureLatest, list, status and safety', () => {
  it('creates the last week and month once, notifies, and never repeats', async () => {
    await pool.query(`DELETE FROM spending_reports WHERE household_id = $1`, [householdId]);
    await pool.query(`DELETE FROM ai_advisor_notifications WHERE household_id = $1`, [householdId]);
    jest.restoreAllMocks();
    await pool.query(`DELETE FROM ai_advisor_config WHERE user_id = $1`, [userId]);
    const first = await post('/ensure');
    expect(first.body.data.created.map((c: any) => c.kind).sort()).toEqual(['MONTHLY', 'WEEKLY']);
    const notes = await pool.query(`SELECT type, title FROM ai_advisor_notifications WHERE household_id = $1 ORDER BY type`, [householdId]);
    expect(notes.rows.map((r) => r.type)).toEqual(['REPORT_MONTHLY', 'REPORT_WEEKLY']);
    const second = await post('/ensure');
    expect(second.body.data.created).toEqual([]);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM ai_advisor_notifications WHERE household_id = $1`, [householdId])).rows[0].n).toBe(2);
  });
  it('does not invent a report for a household with no activity', async () => {
    const created = await ReportsService.ensureLatest(strangerHousehold, (await pool.query(`SELECT user_id FROM household_members WHERE household_id = $1 LIMIT 1`, [strangerHousehold])).rows[0].user_id);
    expect(created).toEqual([]);
  });
  it('lists stored reports and reports the newest of each kind', async () => {
    const list = (await get('/')).body.data;
    expect(list.length).toBeGreaterThanOrEqual(2);
    expect(list[0]).toEqual(expect.objectContaining({ kind: expect.any(String), headline: expect.any(String), periodStart: expect.any(String) }));
    expect((await get('/?kind=weekly')).body.data.every((r: any) => r.kind === 'WEEKLY')).toBe(true);
    const st = (await get('/status')).body.data;
    expect(st.weekly.periodStart).toBe(lastWeek.start);
    expect(st.monthly.periodStart).toBe(lastMonth.start);
  });
  it('rejects bad input and keeps households apart', async () => {
    expect((await get('/yearly')).status).toBe(400);
    expect((await get('/?kind=daily')).status).toBe(400);
    expect((await get('/weekly?offset=abc')).status).toBe(200);               // falls back to the last complete week
    expect((await get('/weekly?offset=1', strangerJwt, householdId)).status).toBe(403);
    const mine = (await get('/weekly?offset=1')).body.data;
    const theirs = (await get('/weekly?offset=1', strangerJwt, strangerHousehold)).body.data;
    expect(theirs.stats.totals.expense).toBe(0);
    expect(theirs.id).not.toBe(mine.id);
    expect((await request(app).get('/api/reports/weekly')).status).toBe(401);
  });
});
