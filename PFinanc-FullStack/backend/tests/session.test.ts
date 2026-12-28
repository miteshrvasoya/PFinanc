import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app.js';
import { config } from '../src/config/env.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';

let token = '', userId = '', email = '';
const sign = (payload: object, expiresIn: any, secret = config.jwt.secret) => jwt.sign(payload, secret, { expiresIn });
const DAY = 86_400;

beforeAll(async () => {
  await runMigrations(); await runSeed();
  email = `sess_${Date.now()}@test.local`;
  const r = await request(app).post('/api/auth/register').send({ email, password: 'Password@123', name: 'Session Tester' });
  token = r.body.data.token; userId = r.body.data.user.id;
});
afterAll(async () => { await pool.end(); });

describe('sessions', () => {
  it('says "session expired" in plain words, not "jwt expired"', async () => {
    const old = sign({ id: userId, email }, -10);
    const r = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${old}`);
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('TOKEN_EXPIRED');
    expect(r.body.error.message).toBe('Your session has expired. Please sign in again.');
    const bad = await request(app).get('/api/auth/me').set('Authorization', 'Bearer not-a-token');
    expect(bad.body.error.code).toBe('INVALID_TOKEN');
    expect(JSON.stringify(bad.body)).not.toMatch(/jwt|malformed|signature/i);
  });

  it('swaps a valid token for a fresh one', async () => {
    const r = await request(app).post('/api/auth/refresh').set('Authorization', `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${r.body.data.token}`)).status).toBe(200);
  });

  it('swaps a token that expired weeks ago, so opening the app after a long time just works', async () => {
    const weeksOld = jwt.sign({ id: userId, email, iat: Math.floor(Date.now() / 1000) - 40 * DAY, exp: Math.floor(Date.now() / 1000) - 33 * DAY }, config.jwt.secret);
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${weeksOld}`)).status).toBe(401);
    const r = await request(app).post('/api/auth/refresh').set('Authorization', `Bearer ${weeksOld}`);
    expect(r.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${r.body.data.token}`)).status).toBe(200);
  });

  it('refuses a token that expired too long ago, a forged one, a missing one and a deactivated user', async () => {
    const ancient = jwt.sign({ id: userId, email, exp: Math.floor(Date.now() / 1000) - 200 * DAY }, config.jwt.secret);
    expect((await request(app).post('/api/auth/refresh').set('Authorization', `Bearer ${ancient}`)).body.error.code).toBe('TOKEN_EXPIRED');
    expect((await request(app).post('/api/auth/refresh').set('Authorization', `Bearer ${sign({ id: userId, email }, '1h', 'another-secret')}`)).body.error.code).toBe('INVALID_TOKEN');
    expect((await request(app).post('/api/auth/refresh')).status).toBe(401);
    await pool.query(`UPDATE users SET status = 'INACTIVE' WHERE id = $1`, [userId]);
    try { expect((await request(app).post('/api/auth/refresh').set('Authorization', `Bearer ${token}`)).status).toBe(401); }
    finally { await pool.query(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`, [userId]); }
  });
});
