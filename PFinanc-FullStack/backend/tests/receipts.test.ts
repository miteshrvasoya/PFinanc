import request from 'supertest';
import { app } from '../src/app.js';
import { config } from '../src/config/env.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';

describe('POST /api/receipts/parse', () => {
  let jwt = '';
  const realFetch = global.fetch;
  const ok = (content: string) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) }) as any;
  const photo = { image_base64: Buffer.from('fake jpeg bytes').toString('base64'), mime: 'image/jpeg' };
  const post = (b: any) => request(app).post('/api/receipts/parse').set('Authorization', `Bearer ${jwt}`).send(b);

  beforeAll(async () => {
    await runMigrations(); await runSeed();
    const reg = await request(app).post('/api/auth/register').send({ email: `rcpt_${Date.now()}@test.local`, password: 'Password@123', name: 'Receipt Tester' });
    jwt = reg.body.data.token;
  });
  afterEach(() => { global.fetch = realFetch; (config.openRouter as any).apiKey = 'test-key'; });
  afterAll(async () => { await pool.end(); });

  it('requires login', async () => {
    expect((await request(app).post('/api/receipts/parse').send(photo)).status).toBe(401);
  });
  it('explains when no API key is set', async () => {
    (config.openRouter as any).apiKey = '';
    const r = await post(photo);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('RECEIPT_NOT_CONFIGURED');
  });
  it('rejects a missing photo and an unsupported type', async () => {
    expect((await post({})).body.error.code).toBe('RECEIPT_NO_IMAGE');
    expect((await post({ ...photo, mime: 'application/pdf' })).body.error.code).toBe('RECEIPT_BAD_FORMAT');
  });
  it('sends the photo to the model and returns an expense draft', async () => {
    let sent: any;
    global.fetch = (async (_u: any, init: any) => {
      sent = JSON.parse(init.body);
      return ok('{"transcript":"Bill from Blue Tokai","amount":850,"transaction_type":"INCOME","merchant_name":"Blue Tokai","description":"Coffee","date":"2026-12-10","confidence":0.9}');
    }) as any;
    const r = await post(photo);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ amount: 850, merchant_name: 'Blue Tokai', transaction_type: 'EXPENSE', transaction_date: '2026-12-10' });
    const parts = sent.messages[0].content;
    expect(parts.find((p: any) => p.type === 'image_url').image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(parts[0].text).toContain('receipt');
  });
  it('reports a model failure as a clear error', async () => {
    global.fetch = (async () => ({ ok: false, status: 500, json: async () => ({}) })) as any;
    const r = await post(photo);
    expect(r.status).toBe(502);
  });
});
