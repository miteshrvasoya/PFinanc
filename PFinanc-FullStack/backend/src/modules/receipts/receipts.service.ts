import { QueryHelper } from '../../database/queryHelper.js';
import { config } from '../../config/env.js';
import { VoiceDraft, VoiceError, callModel, extractJson, istToday, toDraft } from '../voice/voice.service.js';

/**
 * Receipt scanning: a photo of a bill or receipt becomes a draft expense the person checks and confirms.
 * Nothing is saved here. It uses an image-capable OpenRouter model (RECEIPT_MODEL) and the same draft shape as voice entry.
 */
interface Named { id: string; name: string; category_type?: string | null }

export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function buildReceiptPrompt(today: string, accounts: Named[], categories: Named[]) {
  return `You read a photo of a shop bill, restaurant bill, fuel slip, invoice or payment receipt and turn it into one expense.
Today's date is ${today}.

Reply with ONLY one JSON object, no markdown:
{
  "transcript": string,            // one short line describing what the receipt is, e.g. "Bill from Blue Tokai, 2 coffees"
  "language": "en",
  "transaction_type": "EXPENSE",
  "amount": number | null,         // the final amount paid in rupees (the grand total, after tax and discounts). null if you cannot read it
  "merchant_name": string | null,  // shop name, in English letters
  "description": string | null,    // short note in English, e.g. "Dinner" or "Petrol"
  "date": "YYYY-MM-DD",            // the date printed on the receipt; today if none is readable
  "account": string | null,        // only if the receipt shows how it was paid (card or UPI name) and it matches the account list, else null
  "category": string | null,       // pick the closest name from the category list, or null
  "confidence": number             // 0 to 1; low when the photo is blurry or the total is a guess
}
Never invent an amount. If this is not a receipt, set amount to null and confidence below 0.3.

Accounts: ${accounts.map((a) => a.name).join(', ') || '(none)'}
Categories: ${categories.map((c) => c.name).join(', ') || '(none)'}`;
}

export class ReceiptsService {
  static async parse(householdId: string, input: { imageBase64?: string; mime?: string }): Promise<VoiceDraft> {
    const apiKey = config.openRouter.apiKey;
    if (!apiKey) throw new VoiceError(503, 'RECEIPT_NOT_CONFIGURED', 'Receipt scanning needs OPENROUTER_API_KEY on the server. Ask whoever runs the backend to add it.');
    const mime = String(input.mime || 'image/jpeg').toLowerCase();
    const base64 = String(input.imageBase64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    if (!base64) throw new VoiceError(400, 'RECEIPT_NO_IMAGE', 'Send a photo of the receipt.');
    if (!MIMES.has(mime)) throw new VoiceError(400, 'RECEIPT_BAD_FORMAT', 'Use a JPEG, PNG or WebP photo.');
    if (Math.floor(base64.length * 0.75) > MAX_IMAGE_BYTES) throw new VoiceError(413, 'RECEIPT_TOO_LARGE', 'That photo is too large. Try a smaller one.');

    const [accounts, categories] = await Promise.all([
      QueryHelper.query<Named>(`SELECT id, name FROM accounts WHERE household_id = $1 AND is_active = true ORDER BY name`, [householdId]),
      QueryHelper.query<Named>(`SELECT id, name, type AS category_type FROM categories WHERE (household_id = $1 OR household_id IS NULL) AND is_active = true ORDER BY name`, [householdId]),
    ]);
    const today = istToday();
    const prompt = buildReceiptPrompt(today, accounts, categories);
    const models = [config.receipts.model, config.receipts.fallbackModel].filter(Boolean) as string[];
    let lastErr: unknown;
    for (const model of models) {
      try {
        const reply = await callModel(model, apiKey, prompt, undefined, { base64, mime });
        const draft = toDraft(extractJson(reply), accounts, categories, today, model);
        draft.transaction_type = 'EXPENSE';
        return draft;
      } catch (e) { lastErr = e; }
    }
    throw lastErr instanceof VoiceError ? lastErr : new VoiceError(502, 'RECEIPT_PROVIDER', 'The receipt model could not be reached.');
  }
}
