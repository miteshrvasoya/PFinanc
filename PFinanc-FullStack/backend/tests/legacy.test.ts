import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { assetGaps, CHECKLISTS, ASSET_KINDS, FORGOTTEN_MONEY } from '../src/modules/legacy/guide.js';
import { last4, parseCode, switchState } from '../src/modules/legacy/legacy.service.js';
import { familyPage } from '../src/modules/legacy/familyPage.js';

const TODAY = '2026-12-10';
describe('nominee gaps', () => {
  const a = (o: any) => ({ kind: 'BANK_ACCOUNT', nominee_status: 'NOMINATED', nominee_name: 'Asha', nominee_updated_on: '2024-01-01', documents_location: null, ...o });
  it('flags a missing or unconfirmed nominee as high', () => {
    expect(assetGaps(a({ nominee_status: 'NONE' }), TODAY)[0]).toMatchObject({ code: 'NO_NOMINEE', severity: 'high' });
    expect(assetGaps(a({ nominee_status: 'UNKNOWN' }), TODAY)[0]).toMatchObject({ code: 'NOMINEE_UNKNOWN', severity: 'high' });
  });
  it('flags an old nominee at five years, not before', () => {
    expect(assetGaps(a({ nominee_updated_on: '2021-12-09' }), TODAY).map((g) => g.code)).toContain('NOMINEE_OUTDATED');
    expect(assetGaps(a({ nominee_updated_on: '2021-12-11' }), TODAY)).toEqual([]);
    expect(assetGaps(a({ nominee_updated_on: null }), TODAY).map((g) => g.code)).toEqual(['NOMINEE_DATE_UNKNOWN']);
    expect(assetGaps(a({ nominee_name: null }), TODAY).map((g) => g.code)).toEqual(['NOMINEE_NAME_MISSING']);
  });
  it('does not ask loans or cards for a nominee, but asks where insurance papers are', () => {
    expect(assetGaps(a({ kind: 'LOAN', nominee_status: 'UNKNOWN' }), TODAY)).toEqual([]);
    expect(assetGaps(a({ kind: 'CREDIT_CARD', nominee_status: 'NONE' }), TODAY)).toEqual([]);
    expect(assetGaps(a({ kind: 'INSURANCE' }), TODAY).map((g) => g.code)).toEqual(['NO_DOCUMENTS_LOCATION']);
  });
  it('has claim steps for every kind of asset and a non-empty forgotten-money guide', () => {
    for (const k of ASSET_KINDS) { expect(CHECKLISTS[k].steps.length).toBeGreaterThan(0); expect(CHECKLISTS[k].documents.length).toBeGreaterThan(0); }
    expect(FORGOTTEN_MONEY.map((g) => g.link?.url).filter(Boolean).every((u) => u!.startsWith('https://'))).toBe(true);
  });
});

describe('the switch', () => {
  const base = { enabled: true, lastCheckIn: '2026-01-01T00:00:00Z', checkInDays: 30, graceDays: 14 };
  it('moves from active to warning to released by time alone', () => {
    expect(switchState(base, new Date('2026-01-30T23:00:00Z')).state).toBe('ACTIVE'); // due on 31 Jan;
    expect(switchState(base, new Date('2026-01-31T00:00:00Z')).state).toBe('WARNING');
    expect(switchState(base, new Date('2026-02-13T23:00:00Z')).state).toBe('WARNING');
    expect(switchState(base, new Date('2026-02-14T00:00:00Z')).state).toBe('RELEASED');
    expect(switchState({ ...base, enabled: false }, new Date('2030-01-01T00:00:00Z')).state).toBe('OFF');
  });
});

describe('helpers', () => {
  it('keeps only the last 4 characters of a number', () => {
    expect(last4('5010 0012 3445 21')).toBe('4521');
    expect(last4('ab')).toBe('AB');
    expect(last4('')).toBeNull();
    expect(last4(undefined)).toBeNull();
  });
  it('reads a code however it was typed', () => {
    expect(parseCode('pf-abcd2345-wxyz-2345-6789')).toEqual({ id: 'ABCD2345', secret: 'WXYZ23456789' });
    expect(parseCode(' PF ABCD2345 WXYZ 2345 6789 ')).toEqual({ id: 'ABCD2345', secret: 'WXYZ23456789' });
    expect(parseCode('PF-ABCD2345-WXYZ')).toBeNull();
    expect(parseCode('PF-ABCD2340-WXYZ-2345-6789')).toBeNull(); // 0 and 1 are never in a code
    expect(parseCode(null)).toBeNull();
  });
  it('draws the family page without innerHTML', () => {
    const html = familyPage();
    expect(html).not.toMatch(/innerHTML|document\.write|eval\(/);
    expect(html).toContain('/api/legacy/access');
  });
});

// ── the API, on real data ────────────────────────────────────────────────────
let jwt = '', householdId = '', strangerJwt = '', strangerHousehold = '', acc = '', userId = '';
const h = (t = jwt, hh = householdId) => ({ Authorization: `Bearer ${t}`, 'x-household-id': hh });
const api = (m: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string, body?: any, t = jwt, hh = householdId) => (request(app) as any)[m](`/api/legacy${url}`).set(h(t, hh)).send(body);
const pub = (code: unknown) => request(app).post('/api/legacy/access').send({ code });

beforeAll(async () => {
  await runMigrations();
  await runSeed();
  const reg = await request(app).post('/api/auth/register').send({ email: `leg_${Date.now()}@test.local`, password: 'Password@123', name: 'Asha Mehta' });
  jwt = reg.body.data.token; householdId = reg.body.data.defaultHouseholdId; userId = reg.body.data.user.id;
  const s = await request(app).post('/api/auth/register').send({ email: `leg2_${Date.now()}@test.local`, password: 'Password@123', name: 'Stranger' });
  strangerJwt = s.body.data.token; strangerHousehold = s.body.data.defaultHouseholdId;
  acc = (await request(app).post('/api/accounts').set(h()).send({ name: 'HDFC Savings', account_type: 'BANK', institution_name: 'HDFC Bank', account_number: '50100012344521', opening_balance: 1000 })).body.data.id;
});
afterAll(async () => { await pool.end(); });

describe('family asset map API', () => {
  let bankId = '';
  let code = '';
  it('adds an asset, keeps only the last 4 digits and reports the nominee gap', async () => {
    const r = await api('post', '/assets', { kind: 'BANK_ACCOUNT', institution: 'HDFC Bank', title: 'Salary account', refLast4: '5010 0012 3445 21', nomineeStatus: 'NONE', approxValue: 250000 });
    expect(r.status).toBe(201);
    bankId = r.body.data.id;
    const map = (await api('get', '/map')).body.data;
    const a = map.assets.find((x: any) => x.id === bankId);
    expect(a.ref_last4).toBe('4521');
    expect(a.gaps[0]).toMatchObject({ code: 'NO_NOMINEE', severity: 'high' });
    expect(map.summary).toMatchObject({ total: 1, noNominee: 1, needAttention: 1, approxValue: 250000 });
    const stored = await pool.query(`SELECT ref_last4 FROM legacy_assets WHERE id = $1`, [bankId]);
    expect(JSON.stringify(stored.rows)).not.toContain('50100012');
  });
  it('edits an asset and clears the gap; rejects bad input', async () => {
    expect((await api('patch', `/assets/${bankId}`, { nomineeStatus: 'NOMINATED', nomineeName: 'Ravi', nomineeRelation: 'Husband', nomineeUpdatedOn: '2025-03-01' })).status).toBe(200);
    expect((await api('get', '/map')).body.data.assets[0].gaps).toEqual([]);
    expect((await api('post', '/assets', { kind: 'BOAT', institution: 'x' })).status).toBe(400);
    expect((await api('post', '/assets', { kind: 'LOAN', institution: '' })).status).toBe(400);
    expect((await api('post', '/assets', { kind: 'EPF', institution: 'EPFO', approxValue: 'lots' })).status).toBe(400);
    expect((await api('post', '/assets', { kind: 'EPF', institution: 'EPFO', nomineeUpdatedOn: 'soon' })).status).toBe(400);
    expect((await api('patch', `/assets/${bankId}`, {})).status).toBe(400);
  });
  it('suggests PFinanc accounts and adds them in one go, once', async () => {
    const s = (await api('get', '/suggestions')).body.data;
    expect(s.accounts.map((x: any) => x.id)).toContain(acc);
    const first = s.accounts.find((x: any) => x.id === acc);
    expect(first).toMatchObject({ kind: 'BANK_ACCOUNT', institution: 'HDFC Bank', refLast4: '4521' });
    expect((await api('post', '/suggestions/import', { accountIds: [acc] })).body.data.added).toBe(1);
    expect((await api('get', '/suggestions')).body.data.accounts.map((x: any) => x.id)).not.toContain(acc);
    expect((await api('post', '/suggestions/import', { accountIds: [acc] })).body.data.added).toBe(0);
  });
  it('will not turn the switch on with nobody to receive it', async () => {
    const r = await api('put', '/switch', { enabled: true });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NO_CONTACTS');
  });
  it('adds a trusted person and gives the access code once', async () => {
    const r = await api('post', '/contacts', { name: 'Ravi Mehta', relation: 'Husband', phone: '9999999999' });
    expect(r.status).toBe(201);
    code = r.body.data.accessCode;
    expect(code).toMatch(/^PF-[A-Z2-9]{8}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const map = (await api('get', '/map')).body.data;
    expect(map.contacts[0]).toMatchObject({ name: 'Ravi Mehta' });
    expect(JSON.stringify(map)).not.toContain(code.split('-')[2]); // the secret is never shown again
    expect((await api('post', '/contacts', { name: '' })).status).toBe(400);
  });
  it('keeps the map closed while the owner is checking in', async () => {
    expect((await api('put', '/switch', { enabled: true, checkInDays: 30, graceDays: 7, message: 'The folder is in the blue cupboard.' })).status).toBe(200);
    const r = await pub(code);
    expect(r.status).toBe(423);
    expect(JSON.stringify(r.body)).not.toContain('HDFC');
    expect((await api('get', '/switch')).body.data.state).toBe('ACTIVE');
  });
  it('says the same thing for wrong, malformed and unknown codes', async () => {
    const [a, b, c] = await Promise.all([pub('nonsense'), pub('PF-AAAAAAAA-BBBB-CCCC-DDDD'), pub(undefined)]);
    for (const r of [a, b, c]) { expect(r.status).toBe(403); expect(r.body.error.code).toBe('INVALID_CODE'); }
  });
  it('opens to the family after the owner stops checking in, and logs it', async () => {
    await pool.query(`UPDATE legacy_switch SET last_check_in = NOW() - INTERVAL '38 days' WHERE user_id = $1`, [userId]);
    expect((await api('get', '/switch')).body.data.state).toBe('RELEASED');
    const r = await pub(code.toLowerCase());
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ ownerName: 'Asha Mehta', message: 'The folder is in the blue cupboard.' });
    expect(r.body.data.assets.map((x: any) => x.institution)).toContain('HDFC Bank');
    expect(r.body.data.checklists.BANK_ACCOUNT.steps.length).toBeGreaterThan(0);
    expect(r.body.data.forgottenMoney.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.body.data)).not.toMatch(/5010|50100012/);
    const log = (await api('get', '/map')).body.data.accessLog;
    expect(log[0]).toMatchObject({ contact_name: 'Ravi Mehta', ok: true, reason: 'OPENED' });
  });
  it('closes again when the owner checks in', async () => {
    const r = await api('post', '/switch/check-in');
    expect(r.body.data.state).toBe('ACTIVE');
    expect((await pub(code)).status).toBe(423);
  });
  it('matches the owner preview to what the family sees', async () => {
    const prev = (await api('get', '/preview')).body.data;
    await pool.query(`UPDATE legacy_switch SET last_check_in = NOW() - INTERVAL '90 days' WHERE user_id = $1`, [userId]);
    expect((await pub(code)).body.data).toEqual(prev);
  });
  it('locks a contact after repeated wrong tries, then a reset code works', async () => {
    const [id, secret] = [code.split('-')[1], code.split('-').slice(2).join('')];
    const wrong = `PF-${id}-${secret === 'AAAAAAAAAAAA' ? 'BBBB-BBBB-BBBB' : 'AAAA-AAAA-AAAA'}`;
    for (let i = 0; i < 5; i++) expect((await pub(wrong)).status).toBe(403);
    expect((await pub(code)).status).toBe(429); // even the right code waits out the lock
    const contactId = (await api('get', '/map')).body.data.contacts[0].id;
    const reset = await api('post', `/contacts/${contactId}/reset-code`);
    expect(reset.status).toBe(200);
    expect((await pub(code)).status).toBe(403); // the old code is dead
    expect((await pub(reset.body.data.accessCode)).status).toBe(200);
  });
  it('is private: another person cannot see or change this map; it needs a login', async () => {
    const other = (await api('get', '/map', undefined, strangerJwt, strangerHousehold)).body.data;
    expect(other.assets).toEqual([]);
    expect((await api('patch', `/assets/${bankId}`, { notes: 'x' }, strangerJwt, strangerHousehold)).status).toBe(404);
    expect((await api('delete', `/assets/${bankId}`, undefined, strangerJwt, strangerHousehold)).status).toBe(404);
    expect((await request(app).get('/api/legacy/map')).status).toBe(401);
  });
  it('switches itself off when the last trusted person is removed', async () => {
    const contactId = (await api('get', '/map')).body.data.contacts[0].id;
    expect((await api('delete', `/contacts/${contactId}`)).status).toBe(200);
    expect((await api('get', '/switch')).body.data.enabled).toBe(false);
  });
  it('serves the free guide and the family page without a login', async () => {
    const g = await request(app).get('/api/legacy/guide');
    expect(g.status).toBe(200);
    expect(g.body.data.forgottenMoney.length).toBeGreaterThan(3);
    const page = await request(app).get('/api/legacy/open');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/html/);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
  });
  it('deletes an asset', async () => {
    expect((await api('delete', `/assets/${bankId}`)).status).toBe(200);
    expect((await api('get', '/map')).body.data.assets.map((a: any) => a.id)).not.toContain(bankId);
  });
});
