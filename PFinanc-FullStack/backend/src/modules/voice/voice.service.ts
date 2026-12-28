import { QueryHelper } from '../../database/queryHelper.js';
import { config } from '../../config/env.js';

/**
 * Voice entry: a spoken sentence (Gujarati, Hindi, English or a mix) becomes a draft transaction the person can edit and confirm.
 * One request to an audio-capable OpenRouter model (VOICE_MODEL) returns the transcript and the fields together.
 * Nothing is saved here; the app saves through the normal transactions API after the person confirms.
 */

export interface VoiceDraft {
  transcript: string;
  amount: number | null;
  transaction_type: 'EXPENSE' | 'INCOME';
  merchant_name: string | null;
  description: string | null;
  transaction_date: string;
  account_id: string | null;
  category_id: string | null;
  confidence: number;
  language: string | null;
  model: string;
}

interface Named { id: string; name: string; category_type?: string | null }

const AUDIO_FORMATS = new Set(['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'aiff']);
export const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

export class VoiceError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Best match by exact then contained name. Returns null rather than guessing. */
export function matchByName<T extends Named>(list: T[], wanted: string | null | undefined): T | null {
  const w = norm(wanted || '');
  if (!w) return null;
  return list.find((x) => norm(x.name) === w)
    ?? list.find((x) => norm(x.name).includes(w) || w.includes(norm(x.name)))
    ?? null;
}

export function buildPrompt(today: string, accounts: Named[], categories: Named[], text?: string) {
  return `You turn a spoken or typed money note into one transaction. The person may speak Gujarati, Hindi, English or a mix (Hinglish, Gujarati written in English letters).
Today's date is ${today}.
${text ? `The note is: """${text}"""` : 'The note is in the attached audio. Listen to it and write down exactly what was said, in the language and script it was spoken in.'}

Reply with ONLY one JSON object, no markdown:
{
  "transcript": string,            // what was said, as spoken
  "language": "gu" | "hi" | "en" | "mixed",
  "transaction_type": "EXPENSE" | "INCOME",
  "amount": number | null,         // rupees. "pachaas" or "પચાસ" = 50, "doso" = 200, "hazaar" = 1000, "lakh" = 100000. null if no amount was said
  "merchant_name": string | null,  // shop or person, in English letters
  "description": string | null,    // short note in English
  "date": "YYYY-MM-DD",            // resolve "yesterday", "kal", "gaikal", "આજે" from today's date; use today if none was said
  "account": string | null,        // pick the closest name from the account list, or null
  "category": string | null,       // pick the closest name from the category list, or null
  "confidence": number             // 0 to 1; low when the audio was unclear or the amount is a guess
}
Never invent an amount. If the audio has no money information, set amount to null and confidence below 0.3.

Accounts: ${accounts.map((a) => a.name).join(', ') || '(none)'}
Categories: ${categories.map((c) => c.name).join(', ') || '(none)'}`;
}

/** Pulls the JSON object out of a reply that may have extra words or code fences around it. */
export function extractJson(content: string): any {
  const cleaned = content.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new VoiceError(502, 'VOICE_BAD_REPLY', 'The voice model did not return a usable answer.');
  try { return JSON.parse(cleaned.slice(start, end + 1)); }
  catch { throw new VoiceError(502, 'VOICE_BAD_REPLY', 'The voice model did not return a usable answer.'); }
}

export function toDraft(raw: any, accounts: Named[], categories: Named[], today: string, model: string): VoiceDraft {
  const amountNum = Number(raw?.amount);
  const type: 'EXPENSE' | 'INCOME' = String(raw?.transaction_type).toUpperCase() === 'INCOME' ? 'INCOME' : 'EXPENSE';
  const wantedCat = matchByName(categories.filter((c) => !c.category_type || c.category_type === type || c.category_type === 'BOTH'), raw?.category);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw?.date)) && String(raw.date) <= today ? String(raw.date) : today;
  const conf = Number(raw?.confidence);
  return {
    transcript: String(raw?.transcript || '').trim(),
    amount: Number.isFinite(amountNum) && amountNum > 0 ? Math.round(amountNum * 100) / 100 : null,
    transaction_type: type,
    merchant_name: raw?.merchant_name ? String(raw.merchant_name).slice(0, 120) : null,
    description: raw?.description ? String(raw.description).slice(0, 240) : null,
    transaction_date: date,
    account_id: matchByName(accounts, raw?.account)?.id ?? null,
    category_id: wantedCat?.id ?? null,
    confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0.5,
    language: ['gu', 'hi', 'en', 'mixed'].includes(raw?.language) ? raw.language : null,
    model,
  };
}

export const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export async function callModel(model: string, apiKey: string, prompt: string, audio?: { base64: string; format: string }, image?: { base64: string; mime: string }) {
  const content: any[] = [{ type: 'text', text: prompt }];
  if (audio) content.push({ type: 'input_audio', input_audio: { data: audio.base64, format: audio.format } });
  if (image) content.push({ type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } });
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': config.openRouter.siteUrl,
      'X-Title': config.openRouter.appName,
    },
    body: JSON.stringify({ model, messages: [{ role: 'user', content }], temperature: 0, max_tokens: 800 }),
    signal: AbortSignal.timeout(45_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new VoiceError(res.status === 429 ? 429 : 502, 'VOICE_PROVIDER', `The voice model failed: ${String(msg).slice(0, 160)}`);
  }
  return String(data?.choices?.[0]?.message?.content || '');
}

export class VoiceService {
  static async parse(householdId: string, input: { audioBase64?: string; format?: string; text?: string }): Promise<VoiceDraft> {
    const apiKey = config.openRouter.apiKey;
    if (!apiKey) throw new VoiceError(503, 'VOICE_NOT_CONFIGURED', 'Voice entry needs OPENROUTER_API_KEY on the server. Ask whoever runs the backend to add it.');

    const text = (input.text || '').trim();
    let audio: { base64: string; format: string } | undefined;
    if (!text) {
      const format = String(input.format || 'm4a').toLowerCase().replace(/^\./, '');
      const base64 = String(input.audioBase64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
      if (!base64) throw new VoiceError(400, 'VOICE_NO_INPUT', 'Send a recording or some text.');
      if (!AUDIO_FORMATS.has(format)) throw new VoiceError(400, 'VOICE_BAD_FORMAT', `Audio format "${format}" is not supported.`);
      if (Math.floor(base64.length * 0.75) > MAX_AUDIO_BYTES) throw new VoiceError(413, 'VOICE_TOO_LONG', 'That recording is too long. Keep it under a minute.');
      audio = { base64, format };
    } else if (text.length > 600) {
      throw new VoiceError(400, 'VOICE_TOO_LONG', 'That note is too long.');
    }

    const [accounts, categories] = await Promise.all([
      QueryHelper.query<Named>(`SELECT id, name FROM accounts WHERE household_id = $1 AND is_active = true ORDER BY name`, [householdId]),
      QueryHelper.query<Named>(`SELECT id, name, type AS category_type FROM categories WHERE (household_id = $1 OR household_id IS NULL) AND is_active = true ORDER BY name`, [householdId]),
    ]);
    const today = istToday();
    const prompt = buildPrompt(today, accounts, categories, text || undefined);

    const models = [config.voice.model, config.voice.fallbackModel].filter(Boolean) as string[];
    let lastErr: unknown;
    for (const model of models) {
      try {
        const reply = await callModel(model, apiKey, prompt, audio);
        const draft = toDraft(extractJson(reply), accounts, categories, today, model);
        if (!draft.transcript && text) draft.transcript = text;
        return draft;
      } catch (e) { lastErr = e; }
    }
    throw lastErr instanceof VoiceError ? lastErr : new VoiceError(502, 'VOICE_PROVIDER', 'The voice model could not be reached.');
  }
}
