import { QueryHelper } from '../../database/queryHelper.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { toLocalDateString } from '../../utils/date.js';
import { bad, daysBetween, nextDayOfMonth } from './common.js';

export interface CardInput { outstanding: number; limit: number | null; statementDay: number | null; dueDay: number | null }

/** Pure: utilization and the next statement and due dates. A utilization above 30% usually lowers a credit score. */
export function cardSummary(c: CardInput, today: string) {
  const utilization = c.limit && c.limit > 0 ? Math.round((c.outstanding / c.limit) * 1000) / 10 : null;
  const nextStatement = c.statementDay ? nextDayOfMonth(c.statementDay, today) : null;
  const nextDue = c.dueDay ? nextDayOfMonth(c.dueDay, today) : null;
  return {
    outstanding: c.outstanding,
    available: c.limit ? Math.max(0, c.limit - c.outstanding) : null,
    utilization,
    utilizationLevel: utilization == null ? null : utilization <= 30 ? 'GOOD' : utilization <= 60 ? 'WATCH' : 'HIGH',
    nextStatement, nextDue,
    daysUntilDue: nextDue ? daysBetween(today, nextDue) : null,
  };
}

export class CardsService {
  static async list(householdId: string, userId: string, today = toLocalDateString()) {
    const accounts = (await AccountsService.listAccounts(householdId, userId)).filter((a) => a.account_type === 'CREDIT_CARD' && a.is_active);
    const details = await QueryHelper.query<any>(`SELECT account_id, credit_limit::float AS credit_limit, statement_day, due_day, remind_days FROM card_details WHERE household_id = $1`, [householdId]);
    const by = new Map(details.map((d) => [d.account_id, d]));
    const cards = accounts.map((a) => {
      const d = by.get(a.id);
      // On a credit card account, spending takes the balance below zero: that is what is owed.
      const outstanding = Math.round(Math.max(0, -a.current_balance) * 100) / 100;
      return {
        accountId: a.id, name: a.name, institution: a.institution_name, last4: a.account_number_masked, ownerName: a.owner_name,
        creditLimit: d?.credit_limit ?? null, statementDay: d?.statement_day ?? null, dueDay: d?.due_day ?? null, remindDays: d?.remind_days ?? 3,
        ...cardSummary({ outstanding, limit: d?.credit_limit ?? null, statementDay: d?.statement_day ?? null, dueDay: d?.due_day ?? null }, today),
      };
    });
    const limit = cards.reduce((t, c) => t + (c.creditLimit || 0), 0);
    const owed = cards.reduce((t, c) => t + c.outstanding, 0);
    return { cards, totals: { outstanding: owed, limit, utilization: limit > 0 ? Math.round((owed / limit) * 1000) / 10 : null } };
  }

  static async save(householdId: string, userId: string, accountId: string, input: any) {
    const visible = (await AccountsService.listAccounts(householdId, userId)).find((a) => a.id === accountId);
    if (!visible) throw bad('ACCOUNT_NOT_FOUND', 'Account not found.', 404);
    if (visible.account_type !== 'CREDIT_CARD') throw bad('NOT_A_CARD', 'This account is not a credit card.');
    const day = (v: unknown, label: string) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 31) throw bad('INVALID_DAY', `${label} must be a day of the month from 1 to 31.`);
      return n;
    };
    let limit: number | null = null;
    if (input.creditLimit !== undefined && input.creditLimit !== null && input.creditLimit !== '') {
      limit = Number(input.creditLimit);
      if (!Number.isFinite(limit) || limit <= 0 || limit > 1e9) throw bad('INVALID_LIMIT', 'Credit limit must be more than zero.');
    }
    const remind = input.remindDays === undefined ? 3 : Number(input.remindDays);
    if (!Number.isInteger(remind) || remind < 0 || remind > 14) throw bad('INVALID_REMINDER', 'Reminder days must be from 0 to 14.');
    await QueryHelper.query(
      `INSERT INTO card_details (account_id, household_id, credit_limit, statement_day, due_day, remind_days) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (account_id) DO UPDATE SET credit_limit = $3, statement_day = $4, due_day = $5, remind_days = $6, updated_at = NOW()`,
      [accountId, householdId, limit, day(input.statementDay, 'Statement day'), day(input.dueDay, 'Due day'), remind]);
    return { accountId };
  }
}
