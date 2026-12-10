import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { cleanPermissions, effectivePermissions } from '../src/modules/households/permissions.js';

const stamp = Date.now();
let owner = '', hh = '';
const people: Record<string, { token: string; memberId: string; userId: string }> = {};
const as = (t: string) => ({ Authorization: `Bearer ${t}`, 'x-household-id': hh });

async function invite(name: string, role: string, permissions?: any) {
  const inv = await request(app).post('/api/invitations').set(as(owner)).send({ email: `${name}_${stamp}@fam.local`, name, role, permissions });
  expect(inv.status).toBe(201);
  const acc = await request(app).post(`/api/invitations/public/${inv.body.data.token}/accept`).send({ password: 'Password@123' });
  expect(acc.status).toBe(200);
  const list = await request(app).get(`/api/households/${hh}`).set(as(owner));
  const m = list.body.data.members.find((x: any) => x.email === `${name}_${stamp}@fam.local`);
  people[name] = { token: acc.body.data.token, memberId: m.id, userId: m.user_id };
  return m;
}

beforeAll(async () => {
  await runMigrations(); await runSeed();
  const reg = await request(app).post('/api/auth/register').send({ email: `famowner_${stamp}@fam.local`, password: 'Password@123', name: 'Fam Owner' });
  owner = reg.body.data.token; hh = reg.body.data.defaultHouseholdId;
});
afterAll(async () => { await pool.end(); });

describe('permission rules', () => {
  it('gives owners and admins everything and keeps viewers read-only', () => {
    expect(effectivePermissions('ADMIN', { add_transactions: false })).toEqual({ add_transactions: true, view_investments: true, use_ai: true });
    expect(effectivePermissions('MEMBER', { view_investments: false })).toMatchObject({ view_investments: false, add_transactions: true });
    expect(effectivePermissions('VIEWER', { add_transactions: true }).add_transactions).toBe(false);
  });
  it('rejects unknown switches and non-boolean values', () => {
    expect(() => cleanPermissions({ delete_everything: true })).toThrow();
    expect(() => cleanPermissions({ use_ai: 'yes' })).toThrow();
    expect(cleanPermissions(null)).toEqual({});
  });
});

describe('inviting and joining', () => {
  it('invites a member with some switches off and applies them on joining', async () => {
    const m = await invite('asha', 'MEMBER', { view_investments: false });
    expect(m).toMatchObject({ role: 'MEMBER', status: 'ACTIVE' });
    expect(m.effective_permissions).toMatchObject({ view_investments: false, add_transactions: true });
  });
  it('rejects an unknown switch on the invitation', async () => {
    const r = await request(app).post('/api/invitations').set(as(owner)).send({ email: `bad_${stamp}@fam.local`, role: 'MEMBER', permissions: { fly: true } });
    expect(r.status).toBe(400);
  });
  it('a new invitation for the same email replaces the earlier one', async () => {
    const email = `dup_${stamp}@fam.local`;
    const a = await request(app).post('/api/invitations').set(as(owner)).send({ email, role: 'MEMBER' });
    const b = await request(app).post('/api/invitations').set(as(owner)).send({ email, role: 'VIEWER' });
    expect((await request(app).get(`/api/invitations/public/${a.body.data.token}`)).status).toBe(404);
    expect((await request(app).get(`/api/invitations/public/${b.body.data.token}`)).status).toBe(200);
  });
  it('members cannot read the invitation list (it holds the join codes)', async () => {
    expect((await request(app).get('/api/invitations').set(as(people.asha.token))).status).toBe(403);
    expect((await request(app).get('/api/invitations').set(as(owner))).status).toBe(200);
  });
});

describe('switches are enforced', () => {
  it('blocks investments for a member whose switch is off, allows it for others', async () => {
    const r = await request(app).get('/api/investments/portfolio').set(as(people.asha.token));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('PERMISSION_OFF');
    expect((await request(app).get('/api/investments/portfolio').set(as(owner))).status).toBe(200);
  });
  it('the owner can turn a switch on and off again', async () => {
    const on = await request(app).patch(`/api/households/${hh}/members/${people.asha.memberId}`).set(as(owner)).send({ permissions: { view_investments: true } });
    expect(on.status).toBe(200);
    expect((await request(app).get('/api/investments/portfolio').set(as(people.asha.token))).status).toBe(200);
    await request(app).patch(`/api/households/${hh}/members/${people.asha.memberId}`).set(as(owner)).send({ permissions: { view_investments: false } });
    expect((await request(app).get('/api/investments/portfolio').set(as(people.asha.token))).status).toBe(403);
  });
  it('blocks adding transactions when that switch is off but still lets the member read', async () => {
    await request(app).patch(`/api/households/${hh}/members/${people.asha.memberId}`).set(as(owner)).send({ permissions: { add_transactions: false } });
    const w = await request(app).post('/api/transactions').set(as(people.asha.token)).send({});
    expect(w.status).toBe(403);
    expect(w.body.error.code).toBe('PERMISSION_OFF');
    expect((await request(app).get('/api/transactions').set(as(people.asha.token))).status).toBe(200);
  });
  it('blocks the AI advisor when its switch is off', async () => {
    await request(app).patch(`/api/households/${hh}/members/${people.asha.memberId}`).set(as(owner)).send({ permissions: { use_ai: false } });
    expect((await request(app).post('/api/voice/parse').set(as(people.asha.token)).send({ text: 'x' })).status).toBe(403);
  });
});

describe('managing members', () => {
  it('who can do what: members cannot manage anyone; admins cannot touch admins or change roles', async () => {
    await invite('ravi', 'ADMIN');
    await invite('meera', 'ADMIN');
    await invite('kiran', 'VIEWER');
    const memberTry = await request(app).patch(`/api/households/${hh}/members/${people.kiran.memberId}`).set(as(people.asha.token)).send({ permissions: { use_ai: false } });
    expect(memberTry.status).toBe(403);
    const adminOnAdmin = await request(app).patch(`/api/households/${hh}/members/${people.meera.memberId}`).set(as(people.ravi.token)).send({ status: 'SUSPENDED' });
    expect(adminOnAdmin.status).toBe(403);
    const adminRole = await request(app).patch(`/api/households/${hh}/members/${people.kiran.memberId}`).set(as(people.ravi.token)).send({ role: 'MEMBER' });
    expect(adminRole.status).toBe(403);
    const adminSwitch = await request(app).patch(`/api/households/${hh}/members/${people.kiran.memberId}`).set(as(people.ravi.token)).send({ permissions: { use_ai: false } });
    expect(adminSwitch.status).toBe(200);
  });
  it('nobody changes the owner or themselves', async () => {
    const list = await request(app).get(`/api/households/${hh}`).set(as(owner));
    const ownerMember = list.body.data.members.find((m: any) => m.role === 'OWNER');
    expect((await request(app).patch(`/api/households/${hh}/members/${ownerMember.id}`).set(as(people.ravi.token)).send({ status: 'SUSPENDED' })).status).toBe(400);
    expect((await request(app).delete(`/api/households/${hh}/members/${ownerMember.id}`).set(as(people.ravi.token))).status).toBe(400);
    expect((await request(app).patch(`/api/households/${hh}/members/${people.ravi.memberId}`).set(as(people.ravi.token)).send({ status: 'SUSPENDED' })).status).toBe(400);
  });
  it('the owner changes a role', async () => {
    const r = await request(app).patch(`/api/households/${hh}/members/${people.kiran.memberId}`).set(as(owner)).send({ role: 'MEMBER' });
    expect(r.status).toBe(200);
    expect(r.body.data.role).toBe('MEMBER');
  });
  it('suspending locks someone out at once and reactivating lets them back in', async () => {
    expect((await request(app).get('/api/accounts').set(as(people.kiran.token))).status).toBe(200);
    await request(app).patch(`/api/households/${hh}/members/${people.kiran.memberId}`).set(as(owner)).send({ status: 'SUSPENDED' });
    expect((await request(app).get('/api/accounts').set(as(people.kiran.token))).status).toBe(403);
    await request(app).patch(`/api/households/${hh}/members/${people.kiran.memberId}`).set(as(owner)).send({ status: 'ACTIVE' });
    expect((await request(app).get('/api/accounts').set(as(people.kiran.token))).status).toBe(200);
  });
  it('removing a member ends their access, and they can be invited again', async () => {
    const del = await request(app).delete(`/api/households/${hh}/members/${people.kiran.memberId}`).set(as(owner));
    expect(del.status).toBe(200);
    expect((await request(app).get('/api/accounts').set(as(people.kiran.token))).status).toBe(403);
    const inv = await request(app).post('/api/invitations').set(as(owner)).send({ email: `kiran_${stamp}@fam.local`, role: 'VIEWER' });
    expect((await request(app).post(`/api/invitations/public/${inv.body.data.token}/accept`).send({ password: 'Password@123' })).status).toBe(200);
  });
  it('a member can leave, the owner cannot', async () => {
    expect((await request(app).post(`/api/households/${hh}/leave`).set(as(people.asha.token))).status).toBe(200);
    expect((await request(app).get('/api/accounts').set(as(people.asha.token))).status).toBe(403);
    const r = await request(app).post(`/api/households/${hh}/leave`).set(as(owner));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('OWNER_CANNOT_LEAVE');
  });
  it('ownership can be handed over; the old owner becomes an admin', async () => {
    expect((await request(app).post(`/api/households/${hh}/transfer-ownership`).set(as(people.ravi.token)).send({ member_id: people.meera.memberId })).status).toBe(403);
    const r = await request(app).post(`/api/households/${hh}/transfer-ownership`).set(as(owner)).send({ member_id: people.ravi.memberId });
    expect(r.status).toBe(200);
    const after = await request(app).get(`/api/households/${hh}`).set(as(people.ravi.token));
    expect(after.body.data.my_role).toBe('OWNER');
    expect(after.body.data.members.find((m: any) => m.email === `famowner_${stamp}@fam.local`).role).toBe('ADMIN');
  });
});
