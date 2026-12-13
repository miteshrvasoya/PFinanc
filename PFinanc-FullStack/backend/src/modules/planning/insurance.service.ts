import { QueryHelper } from '../../database/queryHelper.js';
import { logAudit } from '../../utils/audit.js';
import { toLocalDateString } from '../../utils/date.js';
import { addCycle, bad, daysBetween, isYmd, money } from './common.js';

const TYPES = ['TERM', 'LIFE', 'HEALTH', 'MOTOR', 'HOME', 'TRAVEL', 'OTHER'];
const CYCLES = ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'SINGLE'];
const STATUSES = ['ACTIVE', 'LAPSED', 'MATURED', 'CLOSED'];
const PER_YEAR: Record<string, number> = { MONTHLY: 12, QUARTERLY: 4, HALF_YEARLY: 2, YEARLY: 1, SINGLE: 0 };
const COLS = `id, insured_name, policy_type, insurer, policy_name, policy_number_masked, sum_assured::float AS sum_assured, premium_amount::float AS premium_amount,
  premium_cycle, to_char(next_premium_date, 'YYYY-MM-DD') AS next_premium_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, nominee, status, remind_days, notes`;

const text = (v: unknown, max: number) => (v == null || v === '' ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max) || null);

export class InsuranceService {
  static clean(input: any, partial = false) {
    const o: Record<string, unknown> = {};
    if (!partial || input.policyType !== undefined) {
      if (!TYPES.includes(input.policyType)) throw bad('INVALID_TYPE', `Policy type must be one of ${TYPES.join(', ')}.`);
      o.policy_type = input.policyType;
    }
    if (!partial || input.insurer !== undefined) {
      const v = text(input.insurer, 120);
      if (!v) throw bad('INSURER_REQUIRED', 'Enter the insurance company.');
      o.insurer = v;
    }
    if (!partial || input.premiumAmount !== undefined) o.premium_amount = money(input.premiumAmount, 'Premium');
    if (input.premiumCycle !== undefined || !partial) {
      const c = input.premiumCycle ?? 'YEARLY';
      if (!CYCLES.includes(c)) throw bad('INVALID_CYCLE', `Premium cycle must be one of ${CYCLES.join(', ')}.`);
      o.premium_cycle = c;
    }
    if (input.sumAssured !== undefined) o.sum_assured = input.sumAssured === null || input.sumAssured === '' ? null : money(input.sumAssured, 'Cover', { allowZero: true });
    for (const [k, col] of [['nextPremiumDate', 'next_premium_date'], ['endDate', 'end_date']] as const) {
      if (input[k] !== undefined) {
        if (input[k] === null || input[k] === '') o[col] = null;
        else if (isYmd(input[k])) o[col] = input[k];
        else throw bad('INVALID_DATE', 'Dates must look like 2026-12-31.');
      }
    }
    if (input.status !== undefined) { if (!STATUSES.includes(input.status)) throw bad('INVALID_STATUS', `Status must be one of ${STATUSES.join(', ')}.`); o.status = input.status; }
    if (input.remindDays !== undefined) {
      const d = Number(input.remindDays);
      if (!Number.isInteger(d) || d < 0 || d > 30) throw bad('INVALID_REMINDER', 'Reminder days must be from 0 to 30.');
      o.remind_days = d;
    }
    for (const [k, col, max] of [['insuredName', 'insured_name', 120], ['policyName', 'policy_name', 160], ['policyNumber', 'policy_number_masked', 40], ['nominee', 'nominee', 120], ['notes', 'notes', 1000]] as const) {
      if (input[k] !== undefined) {
        let v = text(input[k], max);
        // Only the last 4 characters of a policy number are kept.
        if (k === 'policyNumber' && v) v = v.length > 4 ? `••••${v.slice(-4)}` : v;
        o[col] = v;
      }
    }
    return o;
  }

  static async list(householdId: string, today = toLocalDateString()) {
    const rows = await QueryHelper.query<any>(`SELECT ${COLS} FROM insurance_policies WHERE household_id = $1 ORDER BY status, next_premium_date NULLS LAST, created_at`, [householdId]);
    const policies = rows.map((r) => ({
      id: r.id, insuredName: r.insured_name, policyType: r.policy_type, insurer: r.insurer, policyName: r.policy_name, policyNumber: r.policy_number_masked,
      sumAssured: r.sum_assured, premiumAmount: r.premium_amount, premiumCycle: r.premium_cycle, nextPremiumDate: r.next_premium_date, endDate: r.end_date,
      nominee: r.nominee, status: r.status, remindDays: r.remind_days, notes: r.notes,
      daysUntilPremium: r.status === 'ACTIVE' && r.next_premium_date ? daysBetween(today, r.next_premium_date) : null,
      yearlyPremium: Math.round(r.premium_amount * PER_YEAR[r.premium_cycle]),
    }));
    const active = policies.filter((p) => p.status === 'ACTIVE');
    const cover = (types: string[]) => active.filter((p) => types.includes(p.policyType)).reduce((t, p) => t + (p.sumAssured || 0), 0);
    return {
      policies,
      totals: { activeCount: active.length, yearlyPremium: active.reduce((t, p) => t + p.yearlyPremium, 0), lifeCover: cover(['TERM', 'LIFE']), healthCover: cover(['HEALTH']) },
    };
  }

  static async create(householdId: string, userId: string, input: any) {
    const f = this.clean(input);
    const row = await QueryHelper.queryOne<{ id: string }>(
      `INSERT INTO insurance_policies (household_id, created_by, insured_name, policy_type, insurer, policy_name, policy_number_masked, sum_assured, premium_amount, premium_cycle, next_premium_date, end_date, nominee, remind_days, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [householdId, userId, f.insured_name ?? null, f.policy_type, f.insurer, f.policy_name ?? null, f.policy_number_masked ?? null, f.sum_assured ?? null, f.premium_amount, f.premium_cycle,
       f.next_premium_date ?? null, f.end_date ?? null, f.nominee ?? null, f.remind_days ?? 7, f.notes ?? null]);
    await logAudit(householdId, userId, 'INSURANCE', row!.id, 'CREATE', null, { insurer: f.insurer, type: f.policy_type });
    return { id: row!.id };
  }

  private static async owned(id: string, householdId: string) {
    const r = await QueryHelper.queryOne<any>(`SELECT ${COLS} FROM insurance_policies WHERE id = $1 AND household_id = $2`, [id, householdId]);
    if (!r) throw bad('POLICY_NOT_FOUND', 'Policy not found.', 404);
    return r;
  }

  static async update(id: string, householdId: string, userId: string, input: any) {
    await this.owned(id, householdId);
    const f = this.clean(input, true);
    const keys = Object.keys(f);
    if (!keys.length) throw bad('NOTHING_TO_UPDATE', 'Nothing to change.');
    await QueryHelper.query(`UPDATE insurance_policies SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = NOW() WHERE id = $1 AND household_id = $2`, [id, householdId, ...Object.values(f)]);
    await logAudit(householdId, userId, 'INSURANCE', id, 'UPDATE', null, f);
    return { id };
  }

  /** "I paid this premium": the next premium date moves forward by one cycle (a single-premium policy has no next date). */
  static async markPaid(id: string, householdId: string, userId: string) {
    const r = await this.owned(id, householdId);
    const next = r.premium_cycle === 'SINGLE' || !r.next_premium_date ? null : addCycle(r.next_premium_date, r.premium_cycle);
    await QueryHelper.query(`UPDATE insurance_policies SET next_premium_date = $3, updated_at = NOW() WHERE id = $1 AND household_id = $2`, [id, householdId, next]);
    await logAudit(householdId, userId, 'INSURANCE', id, 'UPDATE', { next_premium_date: r.next_premium_date }, { next_premium_date: next });
    return { id, nextPremiumDate: next };
  }

  static async remove(id: string, householdId: string, userId: string) {
    await this.owned(id, householdId);
    await QueryHelper.query(`DELETE FROM insurance_policies WHERE id = $1 AND household_id = $2`, [id, householdId]);
    await logAudit(householdId, userId, 'INSURANCE', id, 'DELETE', null, null);
  }
}
