import { QueryHelper } from '../../database/queryHelper.js';
import { TransactionsService } from '../transactions/transactions.service.js';
import { parseSms, ParsedTransaction } from './parser/smsParser.js';
import { AITransactionParser } from './parser/AITransactionParser.js';
import { ClassificationService } from '../classification/classification.service.js';

function httpError(status: number, code: string, message: string) {
  return Object.assign(new Error(message), { status, code });
}

/**
 * Map a parser type onto a ledger transaction_type. Parsers can emit WITHDRAWAL / UNKNOWN (not valid
 * ledger types) and TRANSFER, which must never be booked as a bare row: without a transfers record it
 * counts as neither debit nor credit and the money silently vanishes from balances.
 */
function toLedgerType(parsedType: string | null | undefined, direction: string | null | undefined): 'EXPENSE' | 'INCOME' | 'FEE' | 'REFUND' {
  if (parsedType === 'FEE' || parsedType === 'REFUND' || parsedType === 'EXPENSE' || parsedType === 'INCOME') return parsedType;
  return direction === 'CREDIT' ? 'INCOME' : 'EXPENSE';
}

/** Types that are reliable enough to book without a human looking at them. */
const AUTO_APPROVABLE = new Set(['EXPENSE', 'INCOME', 'FEE', 'REFUND', 'WITHDRAWAL']);
/** Flags that always need a human: money that is really an investment, a card-bill payment, foreign currency, or unclear direction. */
const NEEDS_HUMAN_FLAGS = new Set(['INVESTMENT', 'CARD_BILL_PAYMENT', 'FOREIGN_CURRENCY', 'AMBIGUOUS_DIRECTION']);

const MAX_BODY = 2000;
const PAIR_WINDOW_SECONDS = 300;

interface RawCandidate { messageHash?: unknown; sender?: unknown; body?: unknown; receivedAt?: unknown }

/** Reject malformed messages one by one, so a single bad item never fails its whole batch. */
export function validateRaw(raw: RawCandidate): { ok: true; hash: string; sender: string; body: string; receivedAt: Date } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Not a message object' };
  if (typeof raw.messageHash !== 'string' || raw.messageHash.length < 4 || raw.messageHash.length > 100) return { ok: false, error: 'messageHash is required (4 to 100 characters)' };
  if (typeof raw.body !== 'string' || raw.body.trim() === '') return { ok: false, error: 'body is required' };
  if (raw.body.length > MAX_BODY) return { ok: false, error: `body is longer than ${MAX_BODY} characters` };
  const sender = typeof raw.sender === 'string' ? raw.sender.slice(0, 100) : '';
  const receivedAt = new Date(String(raw.receivedAt));
  if (Number.isNaN(receivedAt.getTime())) return { ok: false, error: 'receivedAt must be a valid date' };
  if (receivedAt.getTime() > Date.now() + 86_400_000) return { ok: false, error: 'receivedAt is in the future' };
  return { ok: true, hash: raw.messageHash, sender, body: raw.body, receivedAt };
}

const ENUM_TYPES = new Set(['EXPENSE', 'INCOME', 'TRANSFER', 'WITHDRAWAL', 'FEE', 'REFUND', 'UNKNOWN']);

/**
 * The AI fallback reads untrusted SMS text, so its output is checked field by field and only used to fill what the
 * rules were unsure about. The date, flags and note always come from the deterministic parser.
 */
export function mergeAiResult(det: ParsedTransaction, ai: ParsedTransaction | null): ParsedTransaction {
  if (!ai || ai.isFinancial !== true) return det;
  const amount = typeof ai.amount === 'number' && Number.isFinite(ai.amount) && ai.amount > 0 && ai.amount < 1e10 ? ai.amount : det.amount;
  const direction = ai.direction === 'DEBIT' || ai.direction === 'CREDIT' ? ai.direction : det.direction;
  const type = ENUM_TYPES.has(String(ai.transactionType)) && ai.transactionType !== 'UNKNOWN' ? ai.transactionType : det.transactionType;
  const merchant = typeof ai.merchant === 'string' && ai.merchant.trim() ? ai.merchant.trim().slice(0, 60) : det.merchant;
  const suffix = typeof ai.accountSuffix === 'string' && /^\d{3,4}$/.test(ai.accountSuffix) ? ai.accountSuffix : det.accountSuffix;
  const ref = typeof ai.referenceNumber === 'string' && /^[A-Za-z0-9]{6,}$/.test(ai.referenceNumber) ? ai.referenceNumber : det.referenceNumber;
  const conf = typeof ai.confidence === 'number' && ai.confidence >= 0 && ai.confidence <= 1 ? ai.confidence : det.confidence;
  return { ...det, amount, direction, transactionType: direction && type === 'UNKNOWN' ? (direction === 'DEBIT' ? 'EXPENSE' : 'INCOME') : type, merchant, accountSuffix: suffix, referenceNumber: ref, confidence: Math.max(det.confidence, Math.min(conf, 0.9)) };
}

const IGNORE_CLASS: Record<string, string> = { otp: 'OTP', promotional: 'PROMOTIONAL' };

export class AutomationService {

  /**
   * Same real-world payment seen twice? Checked in order, cheapest signal first:
   * 1. the same bank reference number;
   * 2. two alerts from DIFFERENT senders within minutes (the bank's SMS and the UPI app's SMS);
   * 3. a manually entered or imported transaction with the same amount, date, type and account, matched one-to-one so
   *    two real purchases of the same amount on one day are not both swallowed by a single manual entry.
   * Two separate alerts from the same sender are treated as separate payments: dropping a real transaction is worse
   * than showing one extra card to review.
   */
  static async findDuplicate(
    householdId: string, p: { amount: number; ymd: string; type: string; accountId: string | null; reference: string | null; sender: string; receivedAt: Date }
  ): Promise<{ duplicate: false } | { duplicate: true; reason: string; recordCandidate: boolean }> {
    if (p.reference) {
      const sameRef = await QueryHelper.queryOne<{ id: string }>(
        `SELECT id FROM transaction_candidates WHERE household_id = $1 AND reference_number = $2 AND amount = $3 AND status IN ('NEEDS_REVIEW', 'APPROVED') LIMIT 1`,
        [householdId, p.reference, p.amount]
      );
      if (sameRef) return { duplicate: true, reason: 'SAME_REFERENCE', recordCandidate: false };
    }

    const pair = await QueryHelper.queryOne<{ id: string }>(
      `SELECT c.id FROM transaction_candidates c
       JOIN sms_ingestion_events e ON e.transaction_candidate_id = c.id
       WHERE c.household_id = $1 AND c.amount = $2 AND c.transaction_date = $3 AND c.transaction_type = $4
         AND c.status IN ('NEEDS_REVIEW', 'APPROVED')
         AND ($5::uuid IS NULL OR c.account_id IS NULL OR c.account_id = $5::uuid)
         AND (c.reference_number IS NULL OR $6::text IS NULL OR c.reference_number = $6::text)
         AND e.sender IS DISTINCT FROM $7
         AND ABS(EXTRACT(EPOCH FROM (e.received_at - $8::timestamptz))) <= ${PAIR_WINDOW_SECONDS}
       LIMIT 1`,
      [householdId, p.amount, p.ymd, p.type, p.accountId, p.reference, p.sender, p.receivedAt.toISOString()]
    );
    if (pair) return { duplicate: true, reason: 'SAME_PAYMENT_TWO_ALERTS', recordCandidate: false };

    const counts = await QueryHelper.queryOne<{ manual: string; sms: string }>(
      `SELECT
         (SELECT COUNT(*) FROM transactions t WHERE t.household_id = $1 AND t.amount = $2 AND t.transaction_date = $3 AND t.transaction_type = $4
            AND t.status <> 'VOID' AND t.source_type <> 'SMS' AND ($5::uuid IS NULL OR t.account_id = $5::uuid))::text AS manual,
         (SELECT COUNT(*) FROM transaction_candidates c WHERE c.household_id = $1 AND c.amount = $2 AND c.transaction_date = $3 AND c.transaction_type = $4
            AND c.status IN ('NEEDS_REVIEW', 'APPROVED', 'DUPLICATE') AND ($5::uuid IS NULL OR c.account_id IS NULL OR c.account_id = $5::uuid))::text AS sms`,
      [householdId, p.amount, p.ymd, p.type, p.accountId]
    );
    if (Number(counts?.manual || 0) > Number(counts?.sms || 0)) return { duplicate: true, reason: 'MATCHES_EXISTING_ENTRY', recordCandidate: true };
    return { duplicate: false };
  }

  static async syncCandidates(householdId: string, userId: string, deviceId: string, candidates: any[]) {
    const results: any[] = [];

    // Ensure device is registered
    await QueryHelper.query(
      `INSERT INTO device_registrations (user_id, device_id, platform, app_version) 
       VALUES ($1, $2, 'android', '1.0.0') 
       ON CONFLICT (user_id, device_id) DO UPDATE SET last_seen_at = CURRENT_TIMESTAMP`,
      [userId, deviceId]
    );

    // Fetch user settings
    const settings = await QueryHelper.queryOne<{ approval_mode: string, confidence_threshold: number, ai_enabled: boolean }>(
      `SELECT * FROM automatic_transaction_settings WHERE user_id = $1`, [userId]
    ) || { approval_mode: 'MANUAL_APPROVAL', confidence_threshold: 0.95, ai_enabled: false };

    for (const raw of candidates) {
      const v = validateRaw(raw);
      if (!v.ok) { results.push({ messageHash: typeof raw?.messageHash === 'string' ? raw.messageHash : null, status: 'ERROR', error: v.error }); continue; }
      let currentEventId: string | null = null;
      try {
        // 1. Audit Log
        const inserted = await QueryHelper.queryOne<{ id: string }>(
          `INSERT INTO sms_ingestion_events (user_id, device_id, message_hash, sender, received_at, processing_status)
           VALUES ($1, $2, $3, $4, $5, 'PROCESSING')
           ON CONFLICT (user_id, message_hash) DO NOTHING
           RETURNING id`,
          [userId, deviceId, v.hash, v.sender, v.receivedAt.toISOString()]
        );
        let eventId = inserted?.id || null;
        if (!eventId) {
          // Already seen: only retry messages whose previous processing failed.
          const prior = await QueryHelper.queryOne<{ id: string; processing_status: string }>(
            `SELECT id, processing_status FROM sms_ingestion_events WHERE user_id = $1 AND message_hash = $2`,
            [userId, v.hash]
          );
          if (prior?.processing_status === 'FAILED') {
            eventId = prior.id;
            await QueryHelper.update('sms_ingestion_events', eventId, { processing_status: 'PROCESSING' });
          }
        }

        if (!eventId) {
          results.push({ messageHash: v.hash, status: 'DUPLICATE_EVENT' });
          continue;
        }
        currentEventId = eventId;

        // 2. Parse
        let parsed: ParsedTransaction = parseSms(v.body, v.sender, v.receivedAt);

        if (parsed.isFinancial && parsed.confidence < settings.confidence_threshold && settings.ai_enabled) {
          parsed = mergeAiResult(parsed, await AITransactionParser.parse(v.body, v.sender, v.receivedAt));
        }

        if (!parsed.isFinancial || !parsed.amount) {
          await QueryHelper.update('sms_ingestion_events', eventId, {
            processing_status: 'IGNORED', classification: IGNORE_CLASS[parsed.ignoredReason || ''] || 'NON_FINANCIAL', error_reason: parsed.ignoredReason || 'no_amount',
          });
          results.push({ messageHash: v.hash, status: 'IGNORED', reason: parsed.ignoredReason });
          continue;
        }

        const flags = parsed.flags || [];
        const ledgerType = parsed.transactionType === 'TRANSFER' ? 'TRANSFER' : toLedgerType(parsed.transactionType, parsed.direction);
        const ymd = (parsed.transactionDate as Date).toISOString().split('T')[0];

        // 3. Category classification & Account Matching
        let categoryId = null;
        let categoryConfidence = 0;
        if (parsed.merchant && ledgerType !== 'TRANSFER') {
          const classResult = await ClassificationService.classify(householdId, parsed.merchant, parsed.amount || 0);
          categoryId = classResult.categoryId;
          categoryConfidence = classResult.confidence === 'USER_RULE' ? 1.0 : 0.8;
        }

        // Basic account matching based on suffix (prefer the sender's own accounts)
        let accountId: string | null = null;
        if (parsed.accountSuffix) {
          const acc = await QueryHelper.queryOne<{ id: string }>(
            `SELECT id FROM accounts
             WHERE household_id = $1 AND is_active = true
               AND (account_number_masked ILIKE $2 OR name ILIKE $3)
             ORDER BY (account_number_masked ILIKE $2) DESC, (owner_user_id = $4) DESC
             LIMIT 1`,
            [householdId, `%${parsed.accountSuffix}`, `%${parsed.accountSuffix}%`, userId]
          );
          if (acc) accountId = acc.id;
        }

        // 4. Deduplication
        let alreadyExists: string | null = null;
        const dup = await this.findDuplicate(householdId, { amount: parsed.amount, ymd, type: ledgerType, accountId, reference: parsed.referenceNumber, sender: v.sender, receivedAt: v.receivedAt });
        if (dup.duplicate) {
          alreadyExists = dup.reason;
          if (!dup.recordCandidate) {
            await QueryHelper.update('sms_ingestion_events', eventId, { processing_status: 'IGNORED', classification: 'DUPLICATE_TRANSACTION', error_reason: dup.reason });
            results.push({ messageHash: v.hash, status: 'DUPLICATE_TRANSACTION', reason: dup.reason });
            continue;
          }
        }

        // 5. Candidate Creation
        let status = alreadyExists ? 'DUPLICATE' : 'NEEDS_REVIEW';
        if (
          !alreadyExists &&
          settings.approval_mode === 'AUTO_APPROVE_HIGH_CONFIDENCE' &&
          parsed.confidence >= settings.confidence_threshold &&
          accountId &&
          parsed.amount &&
          AUTO_APPROVABLE.has(parsed.transactionType) &&
          !flags.some((f) => NEEDS_HUMAN_FLAGS.has(f))
        ) {
          status = 'APPROVED';
        }

        // A retry after a half-finished attempt must reuse the row it already wrote.
        let candidate = await QueryHelper.queryOne<any>(`SELECT * FROM transaction_candidates WHERE user_id = $1 AND source_reference = $2`, [userId, v.hash]);
        if (!candidate) {
          candidate = await QueryHelper.insert('transaction_candidates', {
            household_id: householdId,
            user_id: userId,
            device_id: deviceId,
            source_type: 'SMS',
            source_reference: v.hash,
            account_id: accountId,
            amount: parsed.amount,
            currency: parsed.currency,
            direction: parsed.direction,
            transaction_type: ledgerType,
            merchant: parsed.merchant,
            description: parsed.note ?? (alreadyExists ? 'Matches an entry you already have (same amount, date and account).' : null),
            transaction_date: ymd,
            reference_number: parsed.referenceNumber,
            confidence: parsed.confidence,
            category_suggestion: categoryId,
            category_confidence: categoryConfidence,
            status: status
          });
        }

        await QueryHelper.update('sms_ingestion_events', eventId, {
          processing_status: 'CANDIDATE_CREATED',
          classification: 'FINANCIAL',
          transaction_candidate_id: candidate.id,
          ...(alreadyExists ? { error_reason: alreadyExists } : {}),
        });

        if (alreadyExists) {
          results.push({ messageHash: v.hash, status: 'DUPLICATE_TRANSACTION', reason: alreadyExists, candidateId: candidate.id });
          continue;
        }

        // 5. Auto-approval execution
        if (status === 'APPROVED') {
          await TransactionsService.createTransaction(householdId, userId, {
            account_id: accountId,
            category_id: categoryId,
            transaction_type: toLedgerType(parsed.transactionType, parsed.direction),
            amount: parsed.amount,
            currency: parsed.currency,
            transaction_date: ymd,
            merchant_name: parsed.merchant,
            description: parsed.merchant || `SMS transaction from ${v.sender || 'bank'}`,
            source_type: 'SMS',
            source_reference: v.hash,
            source_candidate_id: candidate.id
          });
        }

        results.push({ messageHash: v.hash, status: 'CANDIDATE_CREATED', candidateId: candidate.id });

      } catch (err: any) {
        if (currentEventId) {
          // Mark as FAILED so the device can resend it instead of it being dropped as a duplicate.
          await QueryHelper.update('sms_ingestion_events', currentEventId, { processing_status: 'FAILED', error_reason: String(err.message).slice(0, 300) }).catch(() => {});
        }
        results.push({ messageHash: v.hash, status: 'ERROR', error: err.message });
      }
    }

    return results;
  }

  /** The phone reports a finished scan (even one that found nothing new), so "last synced" survives a reinstall or a new phone. */
  static async recordScan(userId: string, deviceId: string, info: { scanStartedAt?: string; scanned: number; matched: number; created: number; ignored: number; duplicates: number; errors: number; trigger?: string }) {
    const started = info.scanStartedAt ? new Date(info.scanStartedAt) : null;
    const startedOk = started && !Number.isNaN(started.getTime()) && started.getTime() > Date.parse('2020-01-01') && started.getTime() <= Date.now() + 5 * 60_000;
    const stored = { ...info, scanStartedAt: startedOk ? started!.toISOString() : null };
    await QueryHelper.query(
      `INSERT INTO device_registrations (user_id, device_id, platform, app_version, last_scan_at, last_scan_info)
       VALUES ($1, $2, 'android', '1.0.0', NOW(), $3)
       ON CONFLICT (user_id, device_id) DO UPDATE SET last_scan_at = NOW(), last_scan_info = $3, last_seen_at = NOW()`,
      [userId, deviceId, JSON.stringify(stored)]
    );
    return this.syncState(userId);
  }

  /** Where the SMS sync stands: when the last scan finished, the newest message already processed, and what waits for approval. */
  static async syncState(userId: string, householdId?: string) {
    const [scan, latest, pending] = await Promise.all([
      QueryHelper.queryOne<{ last_scan_at: string; last_scan_info: any }>(
        `SELECT last_scan_at, last_scan_info FROM device_registrations WHERE user_id = $1 AND last_scan_at IS NOT NULL ORDER BY last_scan_at DESC LIMIT 1`, [userId]),
      QueryHelper.queryOne<{ latest: string | null; total: string }>(
        `SELECT MAX(received_at) AS latest, COUNT(*)::text AS total FROM sms_ingestion_events WHERE user_id = $1`, [userId]),
      householdId
        ? QueryHelper.queryOne<{ n: number; oldest: string | null }>(
            `SELECT COUNT(*)::int AS n, MIN(transaction_date) AS oldest FROM transaction_candidates WHERE household_id = $1 AND status = 'NEEDS_REVIEW'`, [householdId])
        : Promise.resolve(null),
    ]);
    return {
      lastScanAt: scan?.last_scan_at ?? null,
      lastScanStartedAt: scan?.last_scan_info?.scanStartedAt ?? null,
      lastScanInfo: scan?.last_scan_info ?? null,
      latestMessageAt: latest?.latest ?? null,
      messagesProcessed: Number(latest?.total || 0),
      pendingDrafts: pending?.n ?? null,
      oldestPendingDate: pending?.oldest ?? null,
    };
  }

  static async getCandidates(householdId: string) {
    return QueryHelper.query(`SELECT * FROM transaction_candidates WHERE household_id = $1 AND status = 'NEEDS_REVIEW' ORDER BY transaction_date DESC NULLS LAST, created_at DESC LIMIT 500`, [householdId]);
  }

  static async approveCandidate(id: string, householdId: string, userId: string, overrides: any) {
    overrides = overrides || {};
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpError(404, 'CANDIDATE_NOT_FOUND', 'Candidate not found or not in review state');
    const candidate = await QueryHelper.queryOne(`SELECT * FROM transaction_candidates WHERE id = $1 AND household_id = $2`, [id, householdId]);
    if (!candidate || candidate.status !== 'NEEDS_REVIEW') {
      const error: any = new Error('Candidate not found or not in review state');
      error.status = 404;
      error.code = 'CANDIDATE_NOT_FOUND';
      throw error;
    }

    // Prevent duplicate approval
    const exists = await QueryHelper.queryOne(`SELECT id FROM transactions WHERE source_candidate_id = $1`, [id]);
    if (exists) {
      await QueryHelper.update('transaction_candidates', id, { status: 'DUPLICATE' }, 'household_id = $1', [householdId]);
      const error: any = new Error('Candidate already processed');
      error.status = 409;
      error.code = 'CANDIDATE_ALREADY_PROCESSED';
      throw error;
    }

    // A foreign-currency amount booked as rupees would corrupt the account balance.
    if (candidate.currency && candidate.currency !== 'INR') {
      throw httpError(400, 'FOREIGN_CURRENCY', `This amount is in ${candidate.currency}, not rupees. Add it manually with the rupee amount from your statement.`);
    }

    const requestedType = overrides.transaction_type || candidate.transaction_type;
    if (requestedType === 'TRANSFER') {
      const error: any = new Error('Transfers must be recorded via the Transfers page so both accounts are updated');
      error.status = 400;
      error.code = 'USE_TRANSFER_SERVICE';
      throw error;
    }

    const txData = {
      account_id: overrides.account_id || candidate.account_id,
      category_id: overrides.category_id || candidate.category_suggestion,
      transaction_type: toLedgerType(requestedType, candidate.direction),
      amount: overrides.amount || candidate.amount,
      currency: overrides.currency || candidate.currency,
      transaction_date: overrides.transaction_date || candidate.transaction_date,
      merchant_name: overrides.merchant || candidate.merchant,
      description: overrides.description || candidate.description || candidate.merchant || 'SMS transaction',
      source_type: 'SMS',
      source_reference: candidate.source_reference,
      source_candidate_id: id
    };

    const transaction = await TransactionsService.createTransaction(householdId, userId, txData);

    await QueryHelper.update('transaction_candidates', id, { status: 'APPROVED' }, 'household_id = $1', [householdId]);

    return transaction;
  }

  static async rejectCandidate(id: string, householdId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpError(404, 'CANDIDATE_NOT_FOUND', 'Candidate not found');
    return QueryHelper.update('transaction_candidates', id, { status: 'REJECTED' }, 'household_id = $1', [householdId]);
  }
}
