import request from 'supertest';
import { app } from '../src/app.js';
import { config } from '../src/config/env.js';
import { pool } from '../src/database/db.js';
import { runMigrations } from '../src/database/migrate.js';
import { runSeed } from '../src/database/seed.js';
import { buildPrompt, extractJson, matchByName, toDraft } from '../src/modules/voice/voice.service.js';

const accounts = [{ id: 'a1', name: 'HDFC Savings' }, { id: 'a2', name: 'Cash' }];
const categories = [{ id: 'c1', name: 'Food & Dining', category_type: 'EXPENSE' }, { id: 'c2', name: 'Salary', category_type: 'INCOME' }];

describe('voice parsing helpers', () => {
  it('reads JSON even with code fences and chatter around it', () => {
    expect(extractJson('Sure!\n```json\n{"amount": 5}\n```')).toEqual({ amount: 5 });
    expect(() => extractJson('no json here')).toThrow();
  });
  it('matches names loosely but never guesses', () => {
    expect(matchByName(accounts, 'hdfc')?.id).toBe('a1');
    expect(matchByName(accounts, 'ICICI')).toBeNull();
    expect(matchByName(accounts, null)).toBeNull();
  });
  it('builds a draft: Gujarati transcript, ids resolved, future dates and bad amounts rejected', () => {
    const d = toDraft({ transcript: 'મેં ચાર સો રૂપિયા ચા પર ખર્ચ્યા', language: 'gu', transaction_type: 'expense', amount: '400', merchant_name: 'Chai', date: '2099-01-01', account: 'cash', category: 'food', confidence: 3 }, accounts, categories, '2026-12-10', 'm');
    expect(d).toMatchObject({ amount: 400, transaction_type: 'EXPENSE', transaction_date: '2026-12-10', account_id: 'a2', category_id: 'c1', confidence: 1, language: 'gu' });
    expect(d.transcript).toContain('ચા');
    expect(toDraft({ amount: -5 }, accounts, categories, '2026-12-10', 'm').amount).toBeNull();
  });
  it('does not pick an income category for an expense', () => {
    expect(toDraft({ transaction_type: 'EXPENSE', category: 'salary' }, accounts, categories, '2026-12-10', 'm').category_id).toBeNull();
  });
  it('tells the model about the date, languages and the lists', () => {
    const p = buildPrompt('2026-12-10', accounts, categories);
    expect(p).toContain('Gujarati');
    expect(p).toContain('2026-12-10');
    expect(p).toContain('HDFC Savings');
  });
});

describe('POST /api/voice/parse', () => {
  let jwt = '';
  const realFetch = global.fetch;
  const ok = (content: string) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) }) as any;
  const body = { audio_base64: Buffer.from('fake audio').toString('base64'), format: 'm4a' };
  const post = (b: any) => request(app).post('/api/voice/parse').set('Authorization', `Bearer ${jwt}`).send(b);

  beforeAll(async () => {
    await runMigrations(); await runSeed();
    const reg = await request(app).post('/api/auth/register').send({ email: `voice_${Date.now()}@test.local`, password: 'Password@123', name: 'Voice Tester' });
    jwt = reg.body.data.token;
  });
  afterEach(() => { global.fetch = realFetch; (config.openRouter as any).apiKey = 'test-key'; });
  afterAll(async () => { await pool.end(); });

  it('requires login', async () => {
    expect((await request(app).post('/api/voice/parse').send(body)).status).toBe(401);
  });
  it('explains when no API key is set', async () => {
    (config.openRouter as any).apiKey = '';
    const r = await post(body);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('VOICE_NOT_CONFIGURED');
  });
  it('sends the audio to the voice model and returns a draft', async () => {
    (config.openRouter as any).apiKey = 'test-key';
    let sent: any;
    global.fetch = (async (_u: any, init: any) => { sent = JSON.parse(init.body); return ok('{"transcript":"ચા 20 રૂપિયા","language":"gu","transaction_type":"EXPENSE","amount":20,"merchant_name":"Tea stall","description":"Tea","date":"2026-12-10","account":null,"category":null,"confidence":0.9}'); }) as any;
    const r = await post(body);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ amount: 20, transcript: 'ચા 20 રૂપિયા', language: 'gu', model: config.voice.model });
    expect(sent.model).toBe(config.voice.model);
    expect(sent.messages[0].content[1]).toMatchObject({ type: 'input_audio', input_audio: { format: 'm4a' } });
  });
  it('accepts typed text without audio', async () => {
    (config.openRouter as any).apiKey = 'test-key';
    let sent: any;
    global.fetch = (async (_u: any, init: any) => { sent = JSON.parse(init.body); return ok('{"transcript":"","amount":850,"transaction_type":"EXPENSE","confidence":0.8}'); }) as any;
    const r = await post({ text: 'paid 850 at blue tokai' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ amount: 850, transcript: 'paid 850 at blue tokai' });
    expect(sent.messages[0].content).toHaveLength(1);
  });
  it('rejects empty, oversized or unknown-format input', async () => {
    (config.openRouter as any).apiKey = 'test-key';
    expect((await post({})).status).toBe(400);
    expect((await post({ ...body, format: 'exe' })).status).toBe(400);
    expect((await post({ audio_base64: 'A'.repeat(12 * 1024 * 1024), format: 'm4a' })).status).toBe(413);
  });
  it('falls back to the second model, and reports a clean error when all fail', async () => {
    (config.openRouter as any).apiKey = 'test-key';
    const prev = config.voice.fallbackModel; (config.voice as any).fallbackModel = 'fallback/model';
    const used: string[] = [];
    global.fetch = (async (_u: any, init: any) => { const m = JSON.parse(init.body).model; used.push(m); return m === 'fallback/model' ? ok('{"transcript":"x","amount":5}') : { ok: false, status: 429, json: async () => ({ error: { message: 'rate limited' } }) }; }) as any;
    const r = await post(body);
    expect(r.status).toBe(200);
    expect(used).toEqual([config.voice.model, 'fallback/model']);
    global.fetch = (async () => ({ ok: false, status: 500, json: async () => ({}) })) as any;
    const bad = await post(body);
    expect(bad.status).toBe(502);
    expect(bad.body.error.code).toBe('VOICE_PROVIDER');
    (config.voice as any).fallbackModel = prev;
  });
});
