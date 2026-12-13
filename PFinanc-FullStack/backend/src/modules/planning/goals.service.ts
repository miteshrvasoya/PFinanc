import { QueryHelper } from '../../database/queryHelper.js';
import { logAudit } from '../../utils/audit.js';
import { toLocalDateString } from '../../utils/date.js';
import { bad, fromDay, isYmd, money, toDay } from './common.js';

const STATUSES = ['ACTIVE', 'PAUSED', 'CANCELLED'];

export interface GoalInput { targetAmount: number; targetDate: string | null; saved: number; recentPerMonth: number; status: string }

/** Pure: how far along a goal is, what it needs, and whether the current pace gets there in time. */
export function goalProgress(g: GoalInput, today: string) {
  const remaining = Math.max(0, g.targetAmount - g.saved);
  const achieved = g.saved >= g.targetAmount;
  const monthsLeft = g.targetDate ? Math.max(0, (toDay(g.targetDate) - toDay(today)) / 30.4375) : null;
  const neededPerMonth = !achieved && monthsLeft != null ? (monthsLeft > 0 ? Math.ceil(remaining / monthsLeft) : remaining) : null;
  let projectedDate: string | null = null;
  if (!achieved && g.recentPerMonth > 0) projectedDate = fromDay(toDay(today) + Math.ceil((remaining / g.recentPerMonth) * 30.4375));
  let pace: 'ACHIEVED' | 'ON_TRACK' | 'BEHIND' | 'NO_DEADLINE' | 'NOT_STARTED' = 'NO_DEADLINE';
  if (achieved) pace = 'ACHIEVED';
  else if (g.targetDate) {
    if (g.recentPerMonth <= 0) pace = 'NOT_STARTED';
    else pace = projectedDate && toDay(projectedDate) <= toDay(g.targetDate) ? 'ON_TRACK' : 'BEHIND';
  }
  return {
    saved: g.saved, remaining, percent: Math.min(100, Math.round((g.saved / g.targetAmount) * 1000) / 10),
    achieved, monthsLeft: monthsLeft == null ? null : Math.round(monthsLeft * 10) / 10, neededPerMonth, projectedDate, pace,
  };
}

export class GoalsService {
  static async list(householdId: string, today = toLocalDateString()) {
    const rows = await QueryHelper.query<any>(
      `SELECT g.id, g.name, g.target_amount::float AS target_amount, to_char(g.target_date, 'YYYY-MM-DD') AS target_date, g.starting_amount::float AS starting_amount, g.status, g.notes,
              COALESCE((SELECT SUM(c.amount) FROM goal_contributions c WHERE c.goal_id = g.id), 0)::float AS contributed,
              COALESCE((SELECT SUM(c.amount) FROM goal_contributions c WHERE c.goal_id = g.id AND c.contributed_on > $2::date - 90), 0)::float AS last90
       FROM goals g WHERE g.household_id = $1 ORDER BY g.status, g.target_date NULLS LAST, g.created_at`,
      [householdId, today]
    );
    const goals = rows.map((r) => ({
      id: r.id, name: r.name, targetAmount: r.target_amount, targetDate: r.target_date, startingAmount: r.starting_amount, status: r.status, notes: r.notes,
      ...goalProgress({ targetAmount: r.target_amount, targetDate: r.target_date, saved: r.starting_amount + r.contributed, recentPerMonth: r.last90 / 3, status: r.status }, today),
    }));
    const live = goals.filter((g) => g.status === 'ACTIVE');
    return { goals, totals: { activeCount: live.length, saved: live.reduce((t, g) => t + g.saved, 0), target: live.reduce((t, g) => t + g.targetAmount, 0), neededPerMonth: live.reduce((t, g) => t + (g.neededPerMonth || 0), 0) } };
  }

  private static clean(input: any, partial = false) {
    const o: Record<string, unknown> = {};
    if (!partial || input.name !== undefined) {
      const n = String(input.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!n) throw bad('NAME_REQUIRED', 'Give the goal a name.');
      o.name = n;
    }
    if (!partial || input.targetAmount !== undefined) o.target_amount = money(input.targetAmount, 'Target');
    if (input.startingAmount !== undefined) o.starting_amount = money(input.startingAmount, 'Starting amount', { allowZero: true });
    if (input.targetDate !== undefined) {
      if (input.targetDate === null || input.targetDate === '') o.target_date = null;
      else if (isYmd(input.targetDate)) o.target_date = input.targetDate;
      else throw bad('INVALID_DATE', 'Target date must look like 2027-03-31.');
    }
    if (input.status !== undefined) { if (!STATUSES.includes(input.status)) throw bad('INVALID_STATUS', `Status must be one of ${STATUSES.join(', ')}.`); o.status = input.status; }
    if (input.notes !== undefined) o.notes = input.notes ? String(input.notes).slice(0, 1000) : null;
    return o;
  }

  static async create(householdId: string, userId: string, input: any) {
    const f = this.clean(input);
    const row = await QueryHelper.queryOne<{ id: string }>(
      `INSERT INTO goals (household_id, created_by, name, target_amount, target_date, starting_amount, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [householdId, userId, f.name, f.target_amount, f.target_date ?? null, f.starting_amount ?? 0, f.notes ?? null]);
    await logAudit(householdId, userId, 'GOAL', row!.id, 'CREATE', null, { name: f.name });
    return { id: row!.id };
  }

  private static async owned(id: string, householdId: string) {
    const r = await QueryHelper.queryOne<{ id: string }>(`SELECT id FROM goals WHERE id = $1 AND household_id = $2`, [id, householdId]);
    if (!r) throw bad('GOAL_NOT_FOUND', 'Goal not found.', 404);
  }

  static async update(id: string, householdId: string, userId: string, input: any) {
    await this.owned(id, householdId);
    const f = this.clean(input, true);
    const keys = Object.keys(f);
    if (!keys.length) throw bad('NOTHING_TO_UPDATE', 'Nothing to change.');
    await QueryHelper.query(`UPDATE goals SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = NOW() WHERE id = $1 AND household_id = $2`, [id, householdId, ...Object.values(f)]);
    await logAudit(householdId, userId, 'GOAL', id, 'UPDATE', null, f);
    return { id };
  }

  static async remove(id: string, householdId: string, userId: string) {
    await this.owned(id, householdId);
    await QueryHelper.query(`DELETE FROM goals WHERE id = $1 AND household_id = $2`, [id, householdId]);
    await logAudit(householdId, userId, 'GOAL', id, 'DELETE', null, null);
  }

  /** Put money towards a goal (a negative amount takes money back out). */
  static async contribute(id: string, householdId: string, userId: string, input: any, today = toLocalDateString()) {
    await this.owned(id, householdId);
    const raw = Number(input.amount);
    if (!Number.isFinite(raw) || raw === 0 || Math.abs(raw) > 1e9) throw bad('INVALID_AMOUNT', 'Enter an amount, more than zero (or negative to take money out).');
    const on = input.date ? (isYmd(input.date) ? input.date : (() => { throw bad('INVALID_DATE', 'Date must look like 2026-12-31.'); })()) : today;
    if (raw < 0) {
      const saved = await QueryHelper.queryOne<{ s: number }>(`SELECT (g.starting_amount + COALESCE((SELECT SUM(amount) FROM goal_contributions WHERE goal_id = g.id), 0))::float AS s FROM goals g WHERE g.id = $1`, [id]);
      if ((saved?.s ?? 0) + raw < 0) throw bad('INSUFFICIENT_SAVED', 'You cannot take out more than the goal holds.');
    }
    const row = await QueryHelper.queryOne<{ id: string }>(
      `INSERT INTO goal_contributions (goal_id, amount, contributed_on, note, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [id, Math.round(raw * 100) / 100, on, input.note ? String(input.note).slice(0, 200) : null, userId]);
    return { id: row!.id };
  }

  static async contributions(id: string, householdId: string) {
    await this.owned(id, householdId);
    return QueryHelper.query(`SELECT id, amount::float AS amount, to_char(contributed_on, 'YYYY-MM-DD') AS date, note FROM goal_contributions WHERE goal_id = $1 ORDER BY contributed_on DESC, created_at DESC LIMIT 100`, [id]);
  }

  static async removeContribution(goalId: string, contributionId: string, householdId: string) {
    await this.owned(goalId, householdId);
    const r = await QueryHelper.queryOne<{ id: string }>(`DELETE FROM goal_contributions WHERE id = $1 AND goal_id = $2 RETURNING id`, [contributionId, goalId]);
    if (!r) throw bad('CONTRIBUTION_NOT_FOUND', 'Entry not found.', 404);
  }
}
