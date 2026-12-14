import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { InvTxn, classifySecurity, matchFifo, summarizeGains, termOf } from '../src/modules/tax/capitalGains.js';
import { advanceTaxSchedule, computeRegime, slabTax, NEW_SLABS } from '../src/modules/tax/incomeTax.js';
import { fyLabel, fyRange, fyStartOf, heldMoreThanYears } from '../src/modules/tax/fy.js';

const t = (o: Partial<InvTxn>): InvTxn => ({ id: Math.random().toString(36), accountId: 'a', securityId: 's', symbol: 'ABC', name: 'ABC Ltd', taxClass: 'EQUITY', type: 'BUY', date: '2024-01-01', quantity: 10, gross: 1000, fees: 0, ...o });
const none = { c80: 0, d80: 0, d80Limit: 50000, npsSelf: 0, npsEmployer: 0, homeLoanInterest: 0, hra: 0, other: 0 };

describe('financial year', () => {
  it('works out the year from a date', () => {
    expect(fyStartOf('2026-03-31')).toBe(2025);
    expect(fyStartOf('2026-04-01')).toBe(2026);
    expect(fyRange(2025)).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(fyLabel(2025)).toBe('FY 2025-26');
  });
  it('needs more than a year for long term', () => {
    expect(heldMoreThanYears('2024-01-15', '2025-01-15', 1)).toBe(false);
    expect(heldMoreThanYears('2024-01-15', '2025-01-16', 1)).toBe(true);
  });
});

describe('classification and terms', () => {
  it('guesses the tax class', () => {
    expect(classifySecurity({ security_type: 'STOCK', name: 'Infosys' })).toBe('EQUITY');
    expect(classifySecurity({ security_type: 'MUTUAL_FUND', name: 'Parag Parikh Flexi Cap Fund' })).toBe('EQUITY');
    expect(classifySecurity({ security_type: 'MUTUAL_FUND', name: 'HDFC Liquid Fund' })).toBe('NON_EQUITY');
    expect(classifySecurity({ security_type: 'MUTUAL_FUND', name: 'Motilal Nasdaq 100 FoF' })).toBe('NON_EQUITY');
    expect(classifySecurity({ security_type: 'ETF', name: 'Nippon Gold BeES' })).toBe('GOLD_LISTED');
    expect(classifySecurity({ security_type: 'MUTUAL_FUND', name: 'X Fund', metadata: { taxClass: 'NON_EQUITY' } })).toBe('NON_EQUITY');
  });
  it('sets short and long term', () => {
    expect(termOf('EQUITY', '2024-01-01', '2024-12-31')).toEqual({ term: 'SHORT', slab: false });
    expect(termOf('EQUITY', '2024-01-01', '2025-01-02')).toEqual({ term: 'LONG', slab: false });
    expect(termOf('NON_EQUITY', '2023-06-01', '2030-01-01')).toEqual({ term: 'SHORT', slab: true });
    expect(termOf('NON_EQUITY', '2022-01-01', '2024-06-01')).toEqual({ term: 'LONG', slab: false });
    expect(termOf('GOLD_LISTED', '2024-01-01', '2024-06-01')).toEqual({ term: 'SHORT', slab: true });
  });
});

describe('matching sales to purchases', () => {
  it('uses the oldest units first and splits across lots', () => {
    const { rows } = matchFifo([
      t({ id: 'b1', date: '2023-01-10', quantity: 10, gross: 1000 }),
      t({ id: 'b2', date: '2024-05-01', quantity: 10, gross: 2000 }),
      t({ id: 's1', type: 'SELL', date: '2025-06-01', quantity: 15, gross: 4500, fees: 30 }),
    ]);
    expect(rows).toHaveLength(2);
    // proceeds per unit (4500-30)/15 = 298
    expect(rows[0]).toMatchObject({ quantity: 10, buyValue: 1000, sellValue: 2980, gain: 1980, term: 'LONG' });
    expect(rows[1]).toMatchObject({ quantity: 5, buyValue: 1000, sellValue: 1490, gain: 490, term: 'LONG' });
  });
  it('keeps accounts apart, counts bonus at zero cost and reports sales it cannot match', () => {
    const r = matchFifo([
      t({ accountId: 'a', date: '2024-01-01', quantity: 5, gross: 500 }),
      t({ accountId: 'a', type: 'BONUS', date: '2024-02-01', quantity: 5, gross: 0 }),
      t({ accountId: 'a', type: 'SELL', date: '2024-03-01', quantity: 10, gross: 2000 }),
      t({ accountId: 'b', type: 'SELL', date: '2024-03-02', quantity: 4, gross: 800 }),
    ]);
    expect(r.rows.reduce((x, y) => x + y.gain, 0)).toBe(1500);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('4');
  });
  it('lists what is still held', () => {
    const r = matchFifo([t({ date: '2024-01-01', quantity: 10, gross: 1000 }), t({ type: 'SELL', date: '2024-02-01', quantity: 4, gross: 600 })]);
    expect(r.open[0].lots[0]).toMatchObject({ quantity: 6, cost: 600 });
  });
});

describe('tax on gains', () => {
  const row = (gain: number, term: 'SHORT' | 'LONG', sellDate = '2025-08-01', taxClass: any = 'EQUITY', slab = false) => ({ securityId: 's', symbol: 'X', name: 'X', taxClass, buyDate: '2020-01-01', sellDate, quantity: 1, buyValue: 0, sellValue: gain, gain, holdingDays: 400, term, slab } as any);
  it('takes the exemption off long-term equity gains, then 12.5% and 20%', () => {
    const s = summarizeGains([row(325000, 'LONG'), row(50000, 'SHORT')], 2025);
    expect(s.equity).toMatchObject({ exemptionUsed: 125000, taxableLong: 200000, taxableShort: 50000 });
    expect(s.equity.tax).toBe(35000); // 200000*12.5% + 50000*20%
    expect(s.cess).toBe(1400);
    expect(s.totalTax).toBe(36400);
  });
  it('sets short-term loss off against long-term gain, but long-term loss only against long-term', () => {
    const a = summarizeGains([row(-20000, 'SHORT'), row(200000, 'LONG')], 2025);
    expect(a.equity.taxableLong).toBe(55000); // 200000-20000-125000
    const b = summarizeGains([row(-20000, 'LONG'), row(30000, 'SHORT')], 2025);
    expect(b.equity.taxableShort).toBe(30000);
    expect(b.equity.carryForwardLoss).toBe(20000);
  });
  it('uses the old rates for sales before 23 July 2024', () => {
    const s = summarizeGains([row(200000, 'LONG', '2024-05-01'), row(10000, 'SHORT', '2024-05-01')], 2024);
    expect(s.equity.exemption).toBe(125000);
    expect(s.equity.tax).toBe(Math.round((75000 * 0.10 + 10000 * 0.15) * 100) / 100);
  });
  it('sends slab-taxed gains to income instead of taxing them flat', () => {
    const s = summarizeGains([row(40000, 'SHORT', '2025-08-01', 'NON_EQUITY', true), row(10000, 'SHORT', '2025-08-01', 'GOLD_LISTED', true), row(80000, 'LONG', '2025-08-01', 'GOLD_LISTED')], 2025);
    expect(s.slabIncome).toBe(50000);
    expect(s.goldListed.tax).toBe(10000);
  });
});

describe('income tax', () => {
  it('computes slab tax', () => { expect(slabTax(1500000, NEW_SLABS)).toBe(105000); });
  it('new regime: nothing to pay up to 12.75 lakh of salary, with relief just above', () => {
    expect(computeRegime('NEW', { gross: 1275000, deductions: none, slabGains: 0, specialTax: 0 }).totalTax).toBe(0);
    const r = computeRegime('NEW', { gross: 1300000, deductions: none, slabGains: 0, specialTax: 0 });
    expect(r.taxableIncome).toBe(1225000);
    expect(r.slabTax - r.rebate).toBe(25000); // tax is capped at the income above 12 lakh
    expect(r.totalTax).toBe(26000); // plus 4% cess
  });
  it('old regime uses deductions and caps them', () => {
    const r = computeRegime('OLD', { gross: 1500000, deductions: { ...none, c80: 400000, npsSelf: 80000, d80: 90000, d80Limit: 50000, homeLoanInterest: 300000 }, slabGains: 0, specialTax: 0 });
    expect(r.deductionsUsed).toBe(150000 + 50000 + 50000 + 200000);
    expect(r.taxableIncome).toBe(1500000 - 50000 - 450000);
    expect(r.slabTax).toBe(12500 + 100000 + 0.3 * 0); // 5% of 2.5L + 20% of 5L = 112500
  });
  it('adds slab gains to income and special tax on top', () => {
    const base = computeRegime('NEW', { gross: 2000000, deductions: none, slabGains: 0, specialTax: 0 });
    const more = computeRegime('NEW', { gross: 2000000, deductions: none, slabGains: 100000, specialTax: 10000 });
    expect(more.totalTax).toBeGreaterThan(base.totalTax + 10000);
    expect(more.specialTax).toBe(10000);
  });
  it('lays out advance tax only above 10,000', () => {
    expect(advanceTaxSchedule(2025, 9000)).toEqual([]);
    expect(advanceTaxSchedule(2025, 100000).map((x) => x.cumulativeAmount)).toEqual([15000, 45000, 75000, 100000]);
  });
});

// ── the API ──────────────────────────────────────────────────────────────────
const stamp = Date.now();
let owner = '', hh = '', other = '', otherHh = '', viewer = '', demat = '';
const h = (tok = owner, x = hh) => ({ Authorization: `Bearer ${tok}`, 'x-household-id': x });

beforeAll(async () => {
  await runMigrations(); await runSeed();
  const r = await request(app).post('/api/auth/register').send({ email: `tax_${stamp}@test.local`, password: 'Password@123', name: 'Taxpayer' });
  owner = r.body.data.token; hh = r.body.data.defaultHouseholdId;
  const o = await request(app).post('/api/auth/register').send({ email: `tax2_${stamp}@test.local`, password: 'Password@123', name: 'Stranger' });
  other = o.body.data.token; otherHh = o.body.data.defaultHouseholdId;
  const inv = await request(app).post('/api/invitations').set(h()).send({ email: `taxv_${stamp}@test.local`, name: 'Viewer', role: 'VIEWER' });
  viewer = (await request(app).post(`/api/invitations/public/${inv.body.data.token}/accept`).send({ password: 'Password@123' })).body.data.token;
  const acc = await request(app).post('/api/accounts').set(h()).send({ name: 'Demat', account_type: 'BROKERAGE', account_number: '9876543210123456', opening_balance: 0 });
  demat = acc.body.data.id;
  const sec = await pool.query(`INSERT INTO securities (symbol, name, security_type, exchange, asset_class) VALUES ($1,'Tax Test Ltd','STOCK','NSE','EQUITY') RETURNING id`, [`TAX${stamp}`]);
  const sid = sec.rows[0].id;
  const ins = (type: string, date: string, qty: number, gross: number) => pool.query(
    `INSERT INTO investment_transactions (household_id, investment_account_id, security_id, transaction_type, transaction_date, quantity, price_per_unit, gross_amount, net_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)`, [hh, demat, sid, type, date, qty, gross / qty, gross]);
  await ins('BUY', '2023-05-01', 100, 100000);
  await ins('SELL', '2025-06-10', 60, 180000);
  await pool.query(`INSERT INTO security_prices (security_id, price_date, close) VALUES ($1, CURRENT_DATE, 2500)`, [sid]);
});
afterAll(async () => { await pool.end(); });

describe('tax API', () => {
  it('reports capital gains for the year, with a CSV', async () => {
    const r = await request(app).get('/api/tax/capital-gains?fy=2025').set(h());
    expect(r.status).toBe(200);
    expect(r.body.data.rows).toHaveLength(1);
    expect(r.body.data.rows[0]).toMatchObject({ quantity: 60, buyValue: 60000, sellValue: 180000, gain: 120000, term: 'LONG' });
    expect(r.body.data.summary.equity).toMatchObject({ exemptionUsed: 120000, taxableLong: 0 });
    expect((await request(app).get('/api/tax/capital-gains?fy=2024').set(h())).body.data.rows).toHaveLength(0);
    const csv = await request(app).get('/api/tax/capital-gains?fy=2025&format=csv').set(h());
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\n')[1]).toContain('Tax Test Ltd');
    expect((await request(app).get('/api/tax/capital-gains?fy=abc').set(h())).status).toBe(400);
  });
  it('finds what is left of the exemption and what is unrealised', async () => {
    const r = await request(app).get('/api/tax/harvest?fy=2025').set(h());
    expect(r.status).toBe(200);
    expect(r.body.data.exemptionLeft).toBe(5000);
    expect(r.body.data.holdings[0]).toMatchObject({ quantity: 40, cost: 40000, value: 100000, longTermGain: 60000 });
  });
  it('saves a profile and compares the regimes', async () => {
    const bad = await request(app).put('/api/tax/profile?fy=2025').set(h()).send({ grossIncome: -5 });
    expect(bad.status).toBe(400);
    const p = await request(app).put('/api/tax/profile?fy=2025').set(h()).send({ grossIncome: 1800000, ded80cManual: 100000, npsSelf: 50000 });
    expect(p.status).toBe(200);
    const r = await request(app).get('/api/tax/planner?fy=2025').set(h());
    expect(r.status).toBe(200);
    expect(r.body.data.regimes.NEW.totalTax).toBeGreaterThan(0);
    expect(r.body.data.regimes.OLD.deductionsUsed).toBe(150000);
    expect(['NEW', 'OLD']).toContain(r.body.data.better);
    expect(r.body.data.advanceTax).toHaveLength(4);
    expect(r.body.data.opportunities.find((o: any) => o.key === '80C').room).toBe(50000);
  });
  it('keeps households apart and blocks viewers from writing', async () => {
    expect((await request(app).get('/api/tax/capital-gains?fy=2025').set(h(other, otherHh))).body.data.rows).toHaveLength(0);
    const v = await request(app).get('/api/tax/capital-gains?fy=2025').set(h(viewer));
    expect(v.status).toBe(200);
    expect(v.body.data.rows).toHaveLength(0); // the demat account is not shared with the viewer
    expect((await request(app).get('/api/tax/planner?fy=2025').set(h(viewer))).status).toBe(200);
    expect((await request(app).put('/api/tax/profile?fy=2025').set(h(viewer)).send({ grossIncome: 1 })).status).toBe(403);
    expect((await request(app).get('/api/tax/planner?fy=2025').set(h(other, otherHh))).body.data.profile.saved).toBe(false);
  });
});
