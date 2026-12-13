import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { goalProgress } from '../src/modules/planning/goals.service.js';
import { scoreHealth } from '../src/modules/planning/health.service.js';
import { cardSummary } from '../src/modules/planning/cards.service.js';
import { nextDayOfMonth, nextOccurrence } from '../src/modules/planning/common.js';

const TODAY = '2026-12-10';

describe('dates', () => {
  it('finds the next day of the month, clamped to short months', () => {
    expect(nextDayOfMonth(15, '2026-12-10')).toBe('2026-12-15');
    expect(nextDayOfMonth(5, '2026-12-10')).toBe('2027-01-05');
    expect(nextDayOfMonth(31, '2027-02-10')).toBe('2027-02-28');
  });
  it('finds the next occurrence of a cycle', () => {
    expect(nextOccurrence('2026-01-20', 'MONTHLY', TODAY)).toBe('2026-12-20');
    expect(nextOccurrence('2026-12-10', 'MONTHLY', TODAY)).toBe('2026-12-10');
  });
});

describe('goal progress', () => {
  const g = (o: any = {}) => ({ targetAmount: 120000, targetDate: '2027-12-10', saved: 0, recentPerMonth: 0, status: 'ACTIVE', ...o });
  it('reports pace', () => {
    expect(goalProgress(g({ saved: 120000 }), TODAY).pace).toBe('ACHIEVED');
    expect(goalProgress(g(), TODAY).pace).toBe('NOT_STARTED');
    expect(goalProgress(g({ saved: 30000, recentPerMonth: 10000 }), TODAY)).toMatchObject({ pace: 'ON_TRACK', percent: 25 });
    expect(goalProgress(g({ saved: 30000, recentPerMonth: 1000 }), TODAY).pace).toBe('BEHIND');
    expect(goalProgress(g({ targetDate: null, saved: 100, recentPerMonth: 100 }), TODAY).pace).toBe('NO_DEADLINE');
  });
});

describe('credit card summary', () => {
  it('works out utilization and due dates', () => {
    expect(cardSummary({ outstanding: 15000, limit: 50000, statementDay: 5, dueDay: 25 }, TODAY)).toMatchObject({ utilization: 30, utilizationLevel: 'GOOD', available: 35000, nextDue: '2026-12-25', daysUntilDue: 15, nextStatement: '2027-01-05' });
    expect(cardSummary({ outstanding: 40000, limit: 50000, statementDay: null, dueDay: null }, TODAY)).toMatchObject({ utilizationLevel: 'HIGH', nextDue: null });
    expect(cardSummary({ outstanding: 100, limit: null, statementDay: null, dueDay: null }, TODAY).utilization).toBeNull();
  });
});

describe('health score', () => {
  const base = { monthlyIncome: 100000, monthlyExpense: 60000, liquid: 360000, monthlyEmi: 0, lifeCover: 12000000, hasHealthCover: true };
  it('scores a healthy household high', () => {
    const r = scoreHealth({ ...base, monthlyExpense: 50000, liquid: 300000 });
    expect(r.overall).toBeGreaterThanOrEqual(80);
    expect(r.grade).toBe('Excellent');
  });
  it('flags weak spots', () => {
    const r = scoreHealth({ monthlyIncome: 100000, monthlyExpense: 98000, liquid: 20000, monthlyEmi: 45000, lifeCover: 0, hasHealthCover: false });
    expect(r.overall!).toBeLessThan(30);
    expect(r.parts.find((p) => p.key === 'insurance')!.score).toBe(0);
  });
  it('ignores what it cannot measure', () => {
    const r = scoreHealth({ monthlyIncome: 0, monthlyExpense: 0, liquid: 0, monthlyEmi: 0, lifeCover: 0, hasHealthCover: false });
    expect(r.parts.find((p) => p.key === 'savings')!.score).toBeNull();
    expect(r.overall).toBe(0);
  });
});

// ── the API ──────────────────────────────────────────────────────────────────
const stamp = Date.now();
let owner = '', hh = '', other = '', otherHh = '', viewer = '', card = '';
const h = (t = owner, x = hh) => ({ Authorization: `Bearer ${t}`, 'x-household-id': x });
const plus = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

beforeAll(async () => {
  await runMigrations(); await runSeed();
  const r = await request(app).post('/api/auth/register').send({ email: `plan_${stamp}@test.local`, password: 'Password@123', name: 'Planner' });
  owner = r.body.data.token; hh = r.body.data.defaultHouseholdId;
  const o = await request(app).post('/api/auth/register').send({ email: `plan2_${stamp}@test.local`, password: 'Password@123', name: 'Stranger' });
  other = o.body.data.token; otherHh = o.body.data.defaultHouseholdId;
  const inv = await request(app).post('/api/invitations').set(h()).send({ email: `planv_${stamp}@test.local`, name: 'Viewer', role: 'VIEWER' });
  const acc = await request(app).post(`/api/invitations/public/${inv.body.data.token}/accept`).send({ password: 'Password@123' });
  viewer = acc.body.data.token;
  card = (await request(app).post('/api/accounts').set(h()).send({ name: 'HDFC Card', account_type: 'CREDIT_CARD', account_number: '4111111111111111', opening_balance: 0 })).body.data.id;
  await request(app).post('/api/transactions').set(h()).send({ account_id: card, transaction_type: 'EXPENSE', amount: 12000, transaction_date: plus(-3), description: 'Shopping', status: 'CONFIRMED' });
});
afterAll(async () => { await pool.end(); });

describe('insurance API', () => {
  let id = '';
  it('creates, masks the number, lists with totals', async () => {
    const r = await request(app).post('/api/insurance').set(h()).send({ policyType: 'HEALTH', insurer: 'Star Health', premiumAmount: 24000, premiumCycle: 'YEARLY', sumAssured: 1000000, nextPremiumDate: plus(5), policyNumber: 'P/123456789', remindDays: 7 });
    expect(r.status).toBe(201);
    id = r.body.data.id;
    const l = await request(app).get('/api/insurance').set(h());
    expect(l.body.data.policies[0]).toMatchObject({ insurer: 'Star Health', daysUntilPremium: 5, yearlyPremium: 24000 });
    expect(JSON.stringify(l.body.data)).not.toContain('P/123456789');
    expect(l.body.data.totals.healthCover).toBe(1000000);
  });
  it('rejects bad input', async () => {
    const r = await request(app).post('/api/insurance').set(h()).send({ policyType: 'HEALTH', insurer: '', premiumAmount: -1, premiumCycle: 'YEARLY' });
    expect(r.status).toBe(400);
  });
  it('marks a premium paid and moves the date a cycle on', async () => {
    const r = await request(app).post(`/api/insurance/${id}/paid`).set(h());
    expect(r.status).toBe(200);
    const l = await request(app).get('/api/insurance').set(h());
    expect(l.body.data.policies[0].daysUntilPremium).toBeGreaterThan(300);
  });
  it('keeps households apart and blocks viewers from writing', async () => {
    expect((await request(app).patch(`/api/insurance/${id}`).set(h(other, otherHh)).send({ insurer: 'x' })).status).toBe(404);
    expect((await request(app).post('/api/insurance').set(h(viewer)).send({ policyType: 'TERM', insurer: 'LIC', premiumAmount: 1, premiumCycle: 'YEARLY' })).status).toBe(403);
    expect((await request(app).get('/api/insurance').set(h(viewer))).status).toBe(200);
  });
});

describe('goals API', () => {
  it('creates, contributes, tracks progress and undoes', async () => {
    const c = await request(app).post('/api/goals').set(h()).send({ name: 'Emergency fund', targetAmount: 100000, targetDate: plus(365) });
    expect(c.status).toBe(201);
    const id = c.body.data.id;
    const k = await request(app).post(`/api/goals/${id}/contributions`).set(h()).send({ amount: 25000, note: 'Bonus' });
    expect(k.status).toBe(201);
    const l = await request(app).get('/api/goals').set(h());
    expect(l.body.data.goals[0]).toMatchObject({ saved: 25000, percent: 25 });
    expect((await request(app).post(`/api/goals/${id}/contributions`).set(h()).send({ amount: -50000 })).status).toBe(400);
    const list = await request(app).get(`/api/goals/${id}/contributions`).set(h());
    expect((await request(app).delete(`/api/goals/${id}/contributions/${list.body.data[0].id}`).set(h())).status).toBe(200);
    expect((await request(app).get('/api/goals').set(h(other, otherHh))).body.data.goals).toHaveLength(0);
  });
});

describe('cards, calendar and health', () => {
  it('shows the outstanding bill and saves card details', async () => {
    const s = await request(app).put(`/api/cards/${card}`).set(h()).send({ creditLimit: 50000, statementDay: 5, dueDay: 25, remindDays: 3 });
    expect(s.status).toBe(200);
    const l = await request(app).get('/api/cards').set(h());
    expect(l.body.data.cards[0]).toMatchObject({ name: 'HDFC Card', outstanding: 12000, creditLimit: 50000, utilization: 24 });
    expect((await request(app).put(`/api/cards/${card}`).set(h()).send({ dueDay: 40 })).status).toBe(400);
  });
  it('lists upcoming money and files each reminder only once', async () => {
    await request(app).put(`/api/cards/${card}`).set(h()).send({ creditLimit: 50000, statementDay: 5, dueDay: Number(plus(2).slice(8)), remindDays: 5 });
    await request(app).post('/api/insurance').set(h()).send({ policyType: 'TERM', insurer: 'LIC', premiumAmount: 5000, premiumCycle: 'YEARLY', nextPremiumDate: plus(4), remindDays: 7 });
    await request(app).post('/api/loans').set(h()).send({ name: 'Car loan', loan_type: 'BORROWED_FROM_BANK', principal_amount: 500000, emi_amount: 12000, start_date: '2025-01-15', status: 'ACTIVE' });
    const a = await request(app).get('/api/calendar?days=45').set(h());
    expect(a.status).toBe(200);
    const kinds = a.body.data.items.map((i: any) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['CARD', 'INSURANCE']));
    expect(a.body.data.totals.out).toBeGreaterThan(0);
    const dates = a.body.data.items.map((i: any) => i.date);
    expect([...dates].sort()).toEqual(dates);
    await request(app).get('/api/calendar').set(h());
    const n = await request(app).get('/api/notifications').set(h());
    const due = (n.body.data.notifications ?? n.body.data).filter((x: any) => x.type === 'DUE_REMINDER' || x.link_type === 'calendar');
    expect(due.length).toBeGreaterThanOrEqual(2);
    const again = await request(app).get('/api/calendar').set(h());
    const n2 = await request(app).get('/api/notifications').set(h());
    expect(((n2.body.data.notifications ?? n2.body.data).filter((x: any) => x.link_type === 'calendar')).length).toBe(due.length);
    expect(again.status).toBe(200);
  });
  it('returns a health score', async () => {
    const r = await request(app).get('/api/health-score').set(h());
    expect(r.status).toBe(200);
    expect(r.body.data.parts).toHaveLength(4);
  });
});
