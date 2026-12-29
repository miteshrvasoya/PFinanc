import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { parseTable, tableFromCsv, parseSide, toNumber } from '../src/modules/investments/broker-import/brokerFormats.js';
import { BrokerImportService, decideHolding, nameKey, Resolvers } from '../src/modules/investments/broker-import/brokerImport.service.js';
import { HoldingsService } from '../src/modules/investments/holdings/holdings.service.js';

const stamp = Date.now();
const tag = stamp.toString(36); // keeps names unique across runs on a reused test database
const XLSX_B64 = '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'; // one sheet: Stock Name, ISIN, Quantity, Average buy price / Sheet Co Ltd, INE999Z01009, 4, 25.5
let tok = '', hh = '', userId = '';
const h = () => ({ Authorization: `Bearer ${tok}`, 'x-household-id': hh });
const offline: Resolvers = { stockSymbol: async () => null, mfScheme: async () => null };
const isin = (n: number) => `INE${String(stamp).slice(-6)}${String(n).padStart(3, '0')}`;
const qty = async (account: string, secName: string) => {
  const rows = await HoldingsService.calculateHoldings({ householdId: hh, accountId: account });
  return rows.find((x) => x.name === secName)?.current_quantity ?? 0;
};

const GROWW_HOLDINGS = (a: number, b: number) =>
  `Name,Mr Test\nHoldings statement as on 28-12-2026\n\nStock Name,ISIN,Quantity,Average buy price,Buy value,Closing price,Closing value,Unrealised P&L\n` +
  `Alpha${tag} Industries Ltd,${isin(1)},${a},100.00,${a * 100},120.00,${a * 120},0\nBeta${tag} Bank Limited,${isin(2)},${b},50.50,${b * 50.5},60,${b * 60},0\nTotal,,,,,,,\n`;

beforeAll(async () => {
  await runMigrations(); await runSeed();
  const r = await request(app).post('/api/auth/register').send({ email: `bi_${stamp}@test.local`, password: 'Password@123', name: 'Importer' });
  tok = r.body.data.token; hh = r.body.data.defaultHouseholdId;
  userId = (await pool.query('SELECT id FROM users WHERE email = $1', [`bi_${stamp}@test.local`])).rows[0].id;
});
afterAll(async () => { await pool.end(); });

describe('reading broker files', () => {
  it('understands numbers, sides and names', () => {
    expect(toNumber('₹1,234.50')).toBe(1234.5);
    expect(toNumber('(12)')).toBe(-12);
    expect(toNumber('-')).toBeNull();
    expect(parseSide('Redemption')).toBe('SELL');
    expect(parseSide('SIP purchase')).toBe('BUY');
    expect(parseSide('Dividend payout')).toBe('IGNORE');
    expect(nameKey('HDFC Flexi Cap Fund - Direct Plan - Growth')).toBe(nameKey('Hdfc flexi cap direct growth'));
  });
  it('finds the headings below a few title lines and skips the totals row', () => {
    const f = parseTable(tableFromCsv(GROWW_HOLDINGS(10, 5)));
    expect(f.kind).toBe('HOLDINGS'); expect(f.assetType).toBe('STOCK');
    expect(f.rows).toHaveLength(2);
    expect(f.rows[0]).toMatchObject({ name: `Alpha${tag} Industries Ltd`, quantity: 10, avgPrice: 100, price: 120 });
    expect(f.skipped.map((s) => s.reason)).toEqual(['Totals row']);
  });
  it('reads a mutual fund file by its units and folio columns', () => {
    const f = parseTable(tableFromCsv('Scheme Name,Folio No,Units,Average NAV,Current NAV,Invested Value\nHDFC Flexi Cap Fund - Direct Plan - Growth,123/45,10.5,100,120,1050\n'));
    expect(f.assetType).toBe('MUTUAL_FUND');
    expect(f.rows[0]).toMatchObject({ quantity: 10.5, avgPrice: 100, price: 120, invested: 1050, folio: '123/45' });
  });
  it('reads an orders file and leaves out rejected orders and dividends', () => {
    const f = parseTable(tableFromCsv('Stock name,Symbol,ISIN,Type,Quantity,Value,Exchange,Exchange Order Id,Executed at,Order status\n' +
      'Alpha,ALPHA,INE000A01011,BUY,10,1000,NSE,111,25-12-2026 10:15 AM,Executed\nAlpha,ALPHA,INE000A01011,SELL,4,520,NSE,112,26-12-2026 11:00 AM,Executed\nAlpha,ALPHA,INE000A01011,BUY,3,300,NSE,113,26-12-2026 11:00 AM,Rejected\n'));
    expect(f.kind).toBe('ORDERS');
    expect(f.rows).toHaveLength(2);
    expect(f.rows[1]).toMatchObject({ side: 'SELL', quantity: 4, price: 130, date: '2026-12-26', reference: '112' });
    expect(f.skipped[0].reason).toMatch(/rejected/);
  });
  it('explains a file it cannot read', () => {
    expect(() => parseTable(tableFromCsv('foo,bar\n1,2\n'))).toThrow(/column headings/);
  });
});

describe('deciding what a holdings row means', () => {
  it('classifies new, more, less and same', () => {
    expect(decideHolding({ statementQty: 10, currentQty: 0, assetType: 'STOCK' })).toBe('NEW');
    expect(decideHolding({ statementQty: 15, currentQty: 10, assetType: 'STOCK' })).toBe('ADD');
    expect(decideHolding({ statementQty: 4, currentQty: 10, assetType: 'STOCK' })).toBe('REDUCE');
    expect(decideHolding({ statementQty: 10, currentQty: 10, assetType: 'STOCK' })).toBe('UNCHANGED');
    expect(decideHolding({ statementQty: 10.0002, currentQty: 10, assetType: 'MUTUAL_FUND' })).toBe('UNCHANGED');
  });
});

describe('importing holdings, again and again', () => {
  let account = '';
  const run = (csv: string, extra: any = {}) => ({ broker: `Groww${stamp}`, content: csv, ...extra });

  it('previews without writing, then creates the account, stocks and opening buys', async () => {
    const p = await BrokerImportService.preview(hh, userId, run(GROWW_HOLDINGS(10, 5)), offline);
    expect(p.account.willCreate).toBe(true);
    expect(p.summary).toMatchObject({ new: 2, add: 0, reduce: 0 });
    expect((await pool.query(`SELECT 1 FROM accounts WHERE institution_name = $1`, [`Groww${stamp}`])).rowCount).toBe(0);

    const r = await BrokerImportService.commit(hh, userId, run(GROWW_HOLDINGS(10, 5)), offline);
    expect(r).toMatchObject({ buys: 2, sells: 0, created: { account: true, securities: 2 } });
    account = (await pool.query(`SELECT id FROM accounts WHERE institution_name = $1`, [`Groww${stamp}`])).rows[0].id;
    expect(await qty(account, `Alpha${tag} Industries Ltd`)).toBe(10);
    expect(await qty(account, `Beta${tag} Bank Limited`)).toBe(5);
  });

  it('does nothing when the same file is imported again', async () => {
    const p = await BrokerImportService.preview(hh, userId, run(GROWW_HOLDINGS(10, 5)), offline);
    expect(p.summary).toMatchObject({ new: 0, add: 0, reduce: 0, unchanged: 2 });
    const r = await BrokerImportService.commit(hh, userId, run(GROWW_HOLDINGS(10, 5)), offline);
    expect(r).toMatchObject({ buys: 0, sells: 0, unchanged: 2 });
    expect(await qty(account, `Alpha${tag} Industries Ltd`)).toBe(10);
  });

  it('records a buy for more units and a sell for fewer', async () => {
    const r = await BrokerImportService.commit(hh, userId, run(GROWW_HOLDINGS(15, 2)), offline);
    expect(r).toMatchObject({ buys: 1, sells: 1, created: { account: false, securities: 0 } });
    expect(await qty(account, `Alpha${tag} Industries Ltd`)).toBe(15);
    expect(await qty(account, `Beta${tag} Bank Limited`)).toBe(2);
  });

  it('leaves a holding alone when it is missing from the file, unless asked to close it', async () => {
    const onlyAlpha = `Stock Name,ISIN,Quantity,Average buy price\nAlpha${tag} Industries Ltd,${isin(1)},15,100\n`;
    const p = await BrokerImportService.preview(hh, userId, run(onlyAlpha), offline);
    expect(p.summary.close).toBe(1);
    expect(p.warnings.join(' ')).toMatch(/not in this file/);
    await BrokerImportService.commit(hh, userId, run(onlyAlpha), offline);
    expect(await qty(account, `Beta${tag} Bank Limited`)).toBe(2);
    const r = await BrokerImportService.commit(hh, userId, run(onlyAlpha, { closeMissing: true }), offline);
    expect(r.sells).toBe(1);
    expect(await qty(account, `Beta${tag} Bank Limited`)).toBe(0);
  });

  it('skips rows the person unticked', async () => {
    const csv = `Stock Name,ISIN,Quantity,Average buy price\nAlpha${tag} Industries Ltd,${isin(1)},20,100\nGamma${tag} Corp,${isin(3)},7,10\n`;
    const r = await BrokerImportService.commit(hh, userId, run(csv, { skip: ['2'] }), offline);
    expect(r).toMatchObject({ buys: 1, created: { securities: 0 } });
    expect(await qty(account, `Alpha${tag} Industries Ltd`)).toBe(20);
    expect((await pool.query(`SELECT 1 FROM securities WHERE isin = $1`, [isin(3)])).rowCount).toBe(0);
  });

  it('matches a stock already in the app by its symbol when the file has no ISIN', async () => {
    const sym = (await pool.query(`SELECT symbol FROM securities WHERE isin = $1`, [isin(1)])).rows[0].symbol;
    const csv = `Name,Symbol,Quantity,Average price\nSome other label,${sym},20,100\n`;
    const p = await BrokerImportService.preview(hh, userId, run(csv), offline);
    expect(p.rows[0].securityId).not.toBeNull();
    expect(p.rows[0].action).toBe('UNCHANGED');
  });
});

describe('importing orders', () => {
  const orders = (extra = '') => 'Stock name,Symbol,ISIN,Type,Quantity,Value,Exchange,Exchange Order Id,Executed at,Order status\n' +
    `Delta${tag} Ltd,DELTA${stamp % 1000},${isin(4)},BUY,10,1000,NSE,A1,20-12-2026 10:00 AM,Executed\nDelta${tag} Ltd,DELTA${stamp % 1000},${isin(4)},BUY,5,600,NSE,A2,21-12-2026 10:00 AM,Executed\nDelta${tag} Ltd,DELTA${stamp % 1000},${isin(4)},SELL,3,420,NSE,A3,22-12-2026 10:00 AM,Executed\n` + extra;
  const input = { broker: `Zerodha${stamp}`, content: orders() };
  let account = '';

  it('adds each trade once and recognises them the second time', async () => {
    const r = await BrokerImportService.commit(hh, userId, input, offline);
    expect(r).toMatchObject({ buys: 2, sells: 1 });
    account = (await pool.query(`SELECT id FROM accounts WHERE institution_name = $1`, [`Zerodha${stamp}`])).rows[0].id;
    expect(await qty(account, `Delta${tag} Ltd`)).toBe(12);
    const again = await BrokerImportService.preview(hh, userId, input, offline);
    expect(again.summary).toMatchObject({ trades: 0, duplicates: 3 });
    expect((await BrokerImportService.commit(hh, userId, input, offline)).buys).toBe(0);
    expect(await qty(account, `Delta${tag} Ltd`)).toBe(12);
  });

  it('adds only the new trades from a longer file', async () => {
    const more = { ...input, content: orders(`Delta${tag} Ltd,DELTA${stamp % 1000},${isin(4)},BUY,8,880,NSE,A4,23-12-2026 10:00 AM,Executed\n`) };
    const r = await BrokerImportService.commit(hh, userId, more, offline);
    expect(r).toMatchObject({ buys: 1, sells: 0, duplicates: 3 });
    expect(await qty(account, `Delta${tag} Ltd`)).toBe(20);
  });
});

describe('over the API', () => {
  it('previews and commits mutual funds, and does not touch the Angel One account', async () => {
    const csv = `Scheme Name,Folio No,Units,Average NAV,Current NAV\nOmega${tag} Growth Fund - Direct Plan - Growth,1/1,12.345,100,110\n`;
    const p = await request(app).post('/api/investments/broker-import/preview').set(h()).send({ broker: `Groww MF ${stamp}`, content: csv });
    expect(p.status).toBe(200);
    expect(p.body.data).toMatchObject({ assetType: 'MUTUAL_FUND', account: { willCreate: true } });
    expect(p.body.data.rows[0]).toMatchObject({ action: 'NEW', side: 'BUY', quantity: 12.345 });
    const c = await request(app).post('/api/investments/broker-import/commit').set(h()).send({ broker: `Groww MF ${stamp}`, content: csv });
    expect(c.status).toBe(201);
    expect(c.body.data.buys).toBe(1);
    const sec = await pool.query(`SELECT security_type, exchange FROM securities WHERE name LIKE 'Omega${tag} Growth Fund%'`);
    expect(sec.rows[0]).toMatchObject({ security_type: 'MUTUAL_FUND', exchange: 'AMFI' });
  });

  it('accepts an .xlsx file', async () => {
    const p = await request(app).post('/api/investments/broker-import/preview').set(h()).send({ broker: `Upstox${stamp}`, file_base64: XLSX_B64, filename: 'holdings.xlsx' });
    expect(p.status).toBe(200);
    expect(p.body.data.rows[0]).toMatchObject({ name: 'Sheet Co Ltd', quantity: 4, action: 'NEW' });
  });

  it('answers a bad file with a plain message, and needs an account or a broker', async () => {
    const bad = await request(app).post('/api/investments/broker-import/preview').set(h()).send({ broker: 'Groww', content: 'a,b\n1,2' });
    expect(bad.status).toBe(400); expect(bad.body.error.code).toBe('NO_HEADER');
    const none = await request(app).post('/api/investments/broker-import/preview').set(h()).send({ content: GROWW_HOLDINGS(1, 1) });
    expect(none.status).toBe(400); expect(none.body.error.code).toBe('BROKER_REQUIRED');
    expect((await request(app).post('/api/investments/broker-import/preview').send({})).status).toBe(401);
  });

  it('refuses the Angel One synced account', async () => {
    const r = await request(app).post('/api/investments/broker-import/preview').set(h()).send({ broker: 'Angel One', content: GROWW_HOLDINGS(1, 1) });
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('ACCOUNT_SYNCED');
  });
});
