import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { periodWindow } from '../src/modules/budgets/budgets.service.js';

const stamp = Date.now();
let tok = '', hh = '', acct = '', cat = '', sub = '';
const h = () => ({ Authorization: `Bearer ${tok}`, 'x-household-id': hh });
const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  await runMigrations(); await runSeed();
  const r = await request(app).post('/api/auth/register').send({ email: `bud_${stamp}@test.local`, password: 'Password@123', name: 'Budgeter' });
  tok = r.body.data.token; hh = r.body.data.defaultHouseholdId;
  acct = (await request(app).post('/api/accounts').set(h()).send({ name: 'Bank', account_type: 'BANK', opening_balance: 100000 })).body.data.id;
  cat = (await request(app).post('/api/categories').set(h()).send({ name: `Food ${stamp}`, type: 'EXPENSE' })).body.data.id;
  sub = (await request(app).post('/api/categories').set(h()).send({ name: `Snacks ${stamp}`, type: 'EXPENSE', parent_category_id: cat })).body.data.id;
});
afterAll(async () => { await pool.end(); });

describe('budget periods', () => {
  it('finds the week, month and year around a date', () => {
    const d = new Date(Date.UTC(2026, 11, 28)); // Monday
    expect(periodWindow('WEEKLY', d)).toEqual({ start: '2026-12-28', end: '2027-01-03' });
    expect(periodWindow('MONTHLY', d)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(periodWindow('YEARLY', d)).toEqual({ start: '2026-01-01', end: '2026-12-31' });
    expect(periodWindow('WEEKLY', new Date(Date.UTC(2026, 11, 27))).start).toBe('2026-12-21'); // Sunday belongs to the week before
  });
});

describe('budget status', () => {
  it('counts spending in the category and its sub-categories this period only', async () => {
    const b = await request(app).post('/api/budgets').set(h()).send({ category_id: cat, amount: 5000, period: 'YEARLY' });
    expect(b.status).toBe(200);
    const add = (category_id: string, amount: number, date = today()) =>
      request(app).post('/api/transactions').set(h()).send({ account_id: acct, transaction_type: 'EXPENSE', amount, category_id, transaction_date: date, description: 'x', status: 'CONFIRMED' });
    await add(cat, 1000); await add(sub, 500); await add(cat, 9999, '2001-01-01');
    const s = await request(app).get('/api/budgets/status').set(h());
    expect(s.status).toBe(200);
    const row = s.body.data.find((x: any) => x.id === b.body.data.id);
    expect(row).toMatchObject({ amount: 5000, spent: 1500, remaining: 3500, percent: 30 });
  });
  it('can be edited and deleted', async () => {
    const list = (await request(app).get('/api/budgets/status').set(h())).body.data;
    const id = list[0].id;
    expect((await request(app).patch(`/api/budgets/${id}`).set(h()).send({ amount: 1500 })).status).toBe(200);
    expect((await request(app).get('/api/budgets/status').set(h())).body.data.find((x: any) => x.id === id).percent).toBe(100);
    expect((await request(app).delete(`/api/budgets/${id}`).set(h())).status).toBe(200);
  });
});
