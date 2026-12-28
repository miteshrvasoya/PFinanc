import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { summarise } from '../src/modules/audit/audit.routes.js';

const stamp = Date.now();
let owner = '', hh = '', member = '';
const h = (t = owner) => ({ Authorization: `Bearer ${t}`, 'x-household-id': hh });

beforeAll(async () => {
  await runMigrations(); await runSeed();
  const r = await request(app).post('/api/auth/register').send({ email: `aud_${stamp}@test.local`, password: 'Password@123', name: 'Auditor' });
  owner = r.body.data.token; hh = r.body.data.defaultHouseholdId;
  const inv = await request(app).post('/api/invitations').set(h()).send({ email: `audm_${stamp}@test.local`, name: 'Member', role: 'MEMBER' });
  member = (await request(app).post(`/api/invitations/public/${inv.body.data.token}/accept`).send({ password: 'Password@123' })).body.data.token;
  await request(app).post('/api/budgets').set(h()).send({ amount: 7000, period: 'MONTHLY' });
});
afterAll(async () => { await pool.end(); });

describe('audit trail', () => {
  it('describes a change in plain words', () => {
    expect(summarise('BUDGET', null, { amount: 7000 })).toBe('₹7,000');
    expect(summarise('GOAL', null, { name: 'Trip', target_amount: 50000 })).toBe('Trip • ₹50,000');
    expect(summarise('SOME_THING', null, null)).toBe('some thing');
  });
  it('lets an owner see the household changes', async () => {
    const r = await request(app).get('/api/audit').set(h());
    expect(r.status).toBe(200);
    expect(r.body.data.scope).toBe('household');
    expect(r.body.data.items.some((i: any) => i.entity === 'BUDGET' && i.action === 'CREATE' && i.by === 'Auditor')).toBe(true);
  });
  it('shows a member only their own changes', async () => {
    const r = await request(app).get('/api/audit').set(h(member));
    expect(r.body.data.scope).toBe('mine');
    expect(r.body.data.items.every((i: any) => i.by === 'Member')).toBe(true);
  });
  it('filters, pages and needs a login', async () => {
    expect((await request(app).get('/api/audit?action=UPDATE').set(h())).body.data.items.every((i: any) => i.action === 'UPDATE')).toBe(true);
    expect((await request(app).get('/api/audit?limit=1').set(h())).body.data.items.length).toBeLessThanOrEqual(1);
    expect((await request(app).get('/api/audit')).status).toBe(401);
  });
});
