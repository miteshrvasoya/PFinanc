import { QueryHelper } from '../../database/queryHelper.js';
import { accessibleAccountSql, assertAccountInHousehold } from '../../middleware/rbac.js';
import { toLocalDateString } from '../../utils/date.js';
import { REMIND_CHOICES, daysUntil, reminderText, remindersDue } from './reminders.js';
import { Cycle, Detected, PayMethod, SubLite, addCycle, detectSubscriptions, findLeaks, groupByMerchant, merchantKey, nextOnOrAfter, toDay, totals, yearlyEquivalent } from './detect.js';

const CYCLES: Cycle[] = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'];
const METHODS: PayMethod[] = ['UPI', 'CARD', 'AUTOPAY', 'OTHER'];
const STATUSES = ['ACTIVE', 'PAUSED', 'CANCELLED'];
const LOOKBACK_DAYS = 460; // about 15 months: room for a yearly charge plus the one before it

const bad = (code: string, message: string, status = 400) => Object.assign(new Error(message), { status, code });
const ymd = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : null);

interface Row {
  id: string; name: string; merchant_key: string; amount: string; cycle: Cycle; next_due: string | null; payment_method: PayMethod;
  category: string | null; source: 'MANUAL' | 'DETECTED'; status: string; notes: string | null; account_id: string | null; remind_days: number;
}

export class SubscriptionsService {
  /** Expenses from accounts this person can see, newest 15 months. */
  private static async charges(householdId: string, userId: string, today: string) {
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
    const rows = await QueryHelper.query<any>(
      `SELECT to_char(t.transaction_date, 'YYYY-MM-DD') AS date, t.amount::float AS amount, t.merchant_name AS merchant, t.description, a.account_type AS "accountType"
       FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE t.household_id = $1 AND t.status = 'CONFIRMED' AND t.transaction_type IN ('EXPENSE', 'FEE')
         AND t.transaction_date >= $3 AND ${accessibleAccountSql('a', '$2')}
       ORDER BY t.transaction_date`,
      [householdId, userId, from]
    );
    return rows as Array<{ date: string; amount: number; merchant: string | null; description: string | null; accountType: string }>;
  }

  private static async savedRows(householdId: string, userId: string) {
    return QueryHelper.query<Row>(
      `SELECT id, name, merchant_key, amount::float::text AS amount, cycle, to_char(next_due, 'YYYY-MM-DD') AS next_due, payment_method, category, source, status, notes, account_id, remind_days
       FROM subscriptions WHERE household_id = $1 AND user_id = $2 ORDER BY created_at`,
      [householdId, userId]
    );
  }

  /** Everything the Subscriptions screen shows. Reading it also files new, clearly recurring charges automatically. */
  static async overview(householdId: string, userId: string, now = toLocalDateString()) {
    const charges = await this.charges(householdId, userId, now);
    const detected = detectSubscriptions(charges, now);
    let saved = await this.savedRows(householdId, userId);
    const known = new Set(saved.map((r) => r.merchant_key));

    // Automatic detection: steady, repeated charges are added; weaker guesses wait for a tap.
    const auto = detected.filter((d) => d.confidence === 'high' && !known.has(d.key));
    for (const d of auto) {
      await QueryHelper.query(
        `INSERT INTO subscriptions (household_id, user_id, name, merchant_key, amount, cycle, next_due, payment_method, category, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'DETECTED') ON CONFLICT (household_id, user_id, merchant_key) DO NOTHING`,
        [householdId, userId, d.name, d.key, d.amount, d.cycle, d.nextDue, d.paymentMethod, d.category]
      );
    }
    if (auto.length) saved = await this.savedRows(householdId, userId);

    const groups = groupByMerchant(charges);
    const findGroup = (key: string) => {
      if (groups.has(key)) return groups.get(key)!;
      if (key.length < 4) return undefined;
      for (const [k, g] of groups) if (k.length >= 4 && (k.includes(key) || key.includes(k))) return g;
      return undefined;
    };

    const subscriptions = [];
    for (const r of saved) {
      if (r.status === 'DISMISSED') continue;
      let amount = Number(r.amount);
      const g = findGroup(r.merchant_key);
      const days = g ? [...new Set(g.rows.map((x) => x.date))].sort() : [];
      const lastCharged = days.length ? days[days.length - 1] : null;
      let previousAmount: number | null = null;
      if (g && days.length >= 2) {
        const byDay = new Map(g.rows.map((x) => [x.date, x.amount]));
        const latest = byDay.get(days[days.length - 1])!;
        const prev = days.slice(0, -1).map((d) => byDay.get(d)!).sort((a, b) => a - b);
        const typical = prev[Math.floor(prev.length / 2)];
        if (Math.abs(latest - typical) > typical * 0.02) previousAmount = typical;
        if (r.source === 'DETECTED' && r.status === 'ACTIVE' && Math.abs(latest - amount) > 0.005) {
          amount = latest;
          await QueryHelper.query(`UPDATE subscriptions SET amount = $1, updated_at = NOW() WHERE id = $2`, [latest, r.id]);
        }
      }
      const anchor = lastCharged ? addCycle(lastCharged, r.cycle) : r.next_due;
      const nextDue = r.status === 'ACTIVE' && anchor ? nextOnOrAfter(anchor, r.cycle, now) : r.next_due;
      subscriptions.push({
        id: r.id, name: r.name, amount, cycle: r.cycle, paymentMethod: r.payment_method, category: r.category, source: r.source,
        status: r.status, notes: r.notes, accountId: r.account_id, nextDue, lastCharged, previousAmount,
        remindDays: r.remind_days, daysUntil: r.status === 'ACTIVE' && nextDue ? daysUntil(nextDue, now) : null,
        yearlyCost: Math.round(yearlyEquivalent(amount, r.cycle)),
      });
    }

    const lite: SubLite[] = subscriptions.map((s) => ({ id: s.id, name: s.name, amount: s.amount, cycle: s.cycle, category: s.category, status: s.status, lastCharged: s.lastCharged, nextDue: s.nextDue, previousAmount: s.previousAmount }));
    const savedKeys = new Set(saved.map((r) => r.merchant_key));
    const suggestions: Detected[] = detected.filter((d) => !savedKeys.has(d.key));
    const upcoming = subscriptions
      .filter((s) => s.status === 'ACTIVE' && s.nextDue && toDay(s.nextDue) - toDay(now) <= 30 && toDay(s.nextDue) >= toDay(now))
      .sort((a, b) => a.nextDue!.localeCompare(b.nextDue!))
      .map((s) => ({ id: s.id, name: s.name, amount: s.amount, dueOn: s.nextDue }));

    // Reading the list also files any renewal reminder that has come due (once per charge).
    await this.sendDueReminders(householdId, userId, subscriptions, now).catch((e) => console.warn('[subscriptions] reminders failed:', (e as Error).message));

    return { subscriptions, suggestions, leaks: findLeaks(lite, now), upcoming, totals: totals(subscriptions), remindChoices: REMIND_CHOICES };
  }

  private static clean(input: any, partial = false) {
    const out: Record<string, unknown> = {};
    if (!partial || input.name !== undefined) {
      const name = String(input.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!name) throw bad('NAME_REQUIRED', 'Give the subscription a name.');
      out.name = name;
    }
    if (!partial || input.amount !== undefined) {
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) throw bad('INVALID_AMOUNT', 'Enter the amount charged each time, more than zero.');
      out.amount = Math.round(amount * 100) / 100;
    }
    if (!partial || input.cycle !== undefined) {
      const cycle = input.cycle ?? 'MONTHLY';
      if (!CYCLES.includes(cycle)) throw bad('INVALID_CYCLE', `Cycle must be one of ${CYCLES.join(', ')}.`);
      out.cycle = cycle;
    }
    if (input.paymentMethod !== undefined) {
      if (!METHODS.includes(input.paymentMethod)) throw bad('INVALID_METHOD', `Payment method must be one of ${METHODS.join(', ')}.`);
      out.payment_method = input.paymentMethod;
    }
    if (input.nextDue !== undefined) {
      if (input.nextDue === null || input.nextDue === '') out.next_due = null;
      else if (/^\d{4}-\d{2}-\d{2}$/.test(String(input.nextDue)) && !Number.isNaN(Date.parse(String(input.nextDue)))) out.next_due = String(input.nextDue);
      else throw bad('INVALID_DATE', 'Next due date must look like 2026-12-31.');
    }
    if (input.status !== undefined) {
      if (!STATUSES.includes(input.status)) throw bad('INVALID_STATUS', `Status must be one of ${STATUSES.join(', ')}.`);
      out.status = input.status;
    }
    if (input.remindDays !== undefined) {
      const d = Number(input.remindDays);
      if (!Number.isInteger(d) || d < 0 || d > 14) throw bad('INVALID_REMINDER', 'Choose how many days before (0 to 14). Use 0 to turn the reminder off.');
      out.remind_days = d;
    }
    if (input.notes !== undefined) out.notes = input.notes ? String(input.notes).slice(0, 1000) : null;
    if (input.category !== undefined) out.category = input.category ? String(input.category).slice(0, 40) : null;
    return out;
  }

  /** Add one by hand, or confirm a detected suggestion (pass `source: 'DETECTED'` and its `key`). */
  static async create(householdId: string, userId: string, input: any) {
    const f = this.clean(input);
    if (input.accountId) await assertAccountInHousehold(input.accountId, householdId);
    const fromKey = typeof input.key === 'string' && input.key.trim() ? input.key.trim().toLowerCase().slice(0, 120) : null;
    const key = fromKey || merchantKey(f.name as string, null).key || (f.name as string).toLowerCase().slice(0, 120);
    const source = input.source === 'DETECTED' ? 'DETECTED' : 'MANUAL';
    // The same service added twice, or one that was dismissed or cancelled before, is brought back and updated rather than duplicated.
    const existing = await QueryHelper.queryOne<{ id: string; status: string }>(
      `SELECT id, status FROM subscriptions WHERE household_id = $1 AND user_id = $2 AND merchant_key = $3`, [householdId, userId, key]);
    if (existing && existing.status === 'ACTIVE') throw bad('ALREADY_TRACKED', `${f.name} is already in your list.`, 409);
    const cols = { ...f, account_id: input.accountId || null, status: 'ACTIVE', source };
    if (existing) {
      const keys = Object.keys(cols);
      await QueryHelper.query(`UPDATE subscriptions SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`, [existing.id, ...Object.values(cols)]);
      return { id: existing.id };
    }
    const row = await QueryHelper.queryOne<{ id: string }>(
      `INSERT INTO subscriptions (household_id, user_id, merchant_key, account_id, name, amount, cycle, next_due, payment_method, category, source, notes, remind_days)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [householdId, userId, key, input.accountId || null, f.name, f.amount, f.cycle, f.next_due ?? null, f.payment_method ?? 'OTHER', f.category ?? null, source, f.notes ?? null, f.remind_days ?? 3]
    );
    return { id: row!.id };
  }

  /**
   * Files an in-app notification for each active subscription whose charge is within its reminder window.
   * The reminders table makes it once per charge date, so opening the app or the daily job never repeats it.
   */
  static async sendDueReminders(householdId: string, userId: string, subs: Array<{ id: string; name: string; amount: number; status: string; nextDue: string | null; remindDays: number; paymentMethod?: string }>, today = toLocalDateString()) {
    let sent = 0;
    for (const s of remindersDue(subs, today)) {
      const first = await QueryHelper.queryOne<{ subscription_id: string }>(
        `INSERT INTO subscription_reminders (subscription_id, due_date) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING subscription_id`, [s.id, s.nextDue]);
      if (!first) continue;
      const t = reminderText(s);
      await QueryHelper.query(
        `INSERT INTO ai_advisor_notifications (user_id, household_id, title, body, type) VALUES ($1, $2, $3, $4, 'SUBSCRIPTION_RENEWAL')`,
        [userId, householdId, t.title, t.body]
      );
      sent++;
    }
    return sent;
  }

  private static async owned(id: string, householdId: string, userId: string) {
    const row = await QueryHelper.queryOne<{ id: string; source: string }>(`SELECT id, source FROM subscriptions WHERE id = $1 AND household_id = $2 AND user_id = $3`, [id, householdId, userId]);
    if (!row) throw bad('SUBSCRIPTION_NOT_FOUND', 'Subscription not found.', 404);
    return row;
  }

  static async update(id: string, householdId: string, userId: string, input: any) {
    await this.owned(id, householdId, userId);
    const f = this.clean(input, true);
    if (input.accountId !== undefined) {
      if (input.accountId) await assertAccountInHousehold(input.accountId, householdId);
      f.account_id = input.accountId || null;
    }
    const keys = Object.keys(f);
    if (!keys.length) throw bad('NOTHING_TO_UPDATE', 'Nothing to change.');
    await QueryHelper.query(`UPDATE subscriptions SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`, [id, ...Object.values(f)]);
    return { id };
  }

  /** Manual entries are deleted; detected ones are kept as "dismissed" so the same charges are not suggested again. */
  static async remove(id: string, householdId: string, userId: string) {
    const row = await this.owned(id, householdId, userId);
    if (row.source === 'DETECTED') await QueryHelper.query(`UPDATE subscriptions SET status = 'DISMISSED', updated_at = NOW() WHERE id = $1`, [id]);
    else await QueryHelper.query(`DELETE FROM subscriptions WHERE id = $1`, [id]);
  }

  /** "This is not a subscription" for a suggestion. */
  static async dismissSuggestion(householdId: string, userId: string, input: any) {
    const f = this.clean({ name: input.name, amount: input.amount, cycle: input.cycle });
    const key = String(input.key || '').trim().toLowerCase().slice(0, 120);
    if (!key) throw bad('KEY_REQUIRED', 'Missing the suggestion to dismiss.');
    await QueryHelper.query(
      `INSERT INTO subscriptions (household_id, user_id, merchant_key, name, amount, cycle, source, status)
       VALUES ($1,$2,$3,$4,$5,$6,'DETECTED','DISMISSED') ON CONFLICT (household_id, user_id, merchant_key) DO UPDATE SET status = 'DISMISSED', updated_at = NOW()`,
      [householdId, userId, key, f.name, f.amount, f.cycle]
    );
  }
}
