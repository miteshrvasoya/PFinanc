import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';

let jwt = '', otherJwt = '', userId = '', householdId = '';
const auth = (t = jwt) => ({ Authorization: `Bearer ${t}` });
const ids: Record<string, string> = {};

beforeAll(async () => {
  await runMigrations();
  await runSeed();
  const a = await request(app).post('/api/auth/register').send({ email: `n1_${Date.now()}@test.local`, password: 'Password@123', name: 'Notif One' });
  jwt = a.body.data.token; userId = a.body.data.user.id; householdId = a.body.data.defaultHouseholdId;
  const b = await request(app).post('/api/auth/register').send({ email: `n2_${Date.now()}@test.local`, password: 'Password@123', name: 'Notif Two' });
  otherJwt = b.body.data.token;
  const add = async (key: string, type: string, title: string) => {
    ids[key] = (await pool.query(`INSERT INTO ai_advisor_notifications (user_id, household_id, type, title, body) VALUES ($1,$2,$3,$4,'Body') RETURNING id`, [userId, householdId, type, title])).rows[0].id;
  };
  await add('report', 'AI_REPORT_READY', 'Your check-up is ready');
  await add('failed', 'AI_RUN_FAILED', 'Check-up failed');
  await add('started', 'AI_RUN_STARTED', 'Analyzing…');
});
afterAll(async () => { await pool.end(); });

describe('/api/notifications', () => {
  it('lists notifications in the shape the app expects, without "started" progress notices', async () => {
    const r = await request(app).get('/api/notifications').set(auth());
    expect(r.status).toBe(200);
    const titles = r.body.data.map((n: any) => n.title);
    expect(titles).toEqual(expect.arrayContaining(['Your check-up is ready', 'Check-up failed']));
    expect(titles).not.toContain('Analyzing…');
    expect(r.body.data[0]).toMatchObject({ type: 'SYSTEM', message: 'Body', is_read: false, link_type: 'advisor' });
  });
  it('marks one read, then all read', async () => {
    expect((await request(app).put(`/api/notifications/${ids.report}/read`).set(auth()).send({})).status).toBe(200);
    let list = (await request(app).get('/api/notifications').set(auth())).body.data;
    expect(list.find((n: any) => n.id === ids.report).is_read).toBe(true);
    expect(list.find((n: any) => n.id === ids.failed).is_read).toBe(false);
    expect((await request(app).post('/api/notifications/read-all').set(auth()).send({})).status).toBe(200);
    list = (await request(app).get('/api/notifications').set(auth())).body.data;
    expect(list.every((n: any) => n.is_read)).toBe(true);
  });
  it('is private to the user and rejects bad ids', async () => {
    expect((await request(app).get('/api/notifications').set(auth(otherJwt))).body.data).toEqual([]);
    expect((await request(app).put(`/api/notifications/${ids.report}/read`).set(auth(otherJwt)).send({})).status).toBe(404);
    expect((await request(app).delete(`/api/notifications/${ids.report}`).set(auth(otherJwt))).status).toBe(404);
    expect((await request(app).delete('/api/notifications/not-an-id').set(auth())).status).toBe(404);
    expect((await request(app).get('/api/notifications')).status).toBe(401);
  });
  it('deletes one', async () => {
    expect((await request(app).delete(`/api/notifications/${ids.failed}`).set(auth())).status).toBe(200);
    const list = (await request(app).get('/api/notifications').set(auth())).body.data;
    expect(list.map((n: any) => n.id)).not.toContain(ids.failed);
  });
});
