import { parseSms, ParsedTransaction } from './smsParser.js';

export type { ParsedTransaction } from './smsParser.js';

/** Thin wrapper kept for existing callers; the logic lives in the pure `parseSms`. */
export class DeterministicTransactionParser {
  static async parse(body: string, sender: string, receivedAt: Date, _householdId?: string): Promise<ParsedTransaction> {
    return parseSms(body, sender, receivedAt);
  }
}
