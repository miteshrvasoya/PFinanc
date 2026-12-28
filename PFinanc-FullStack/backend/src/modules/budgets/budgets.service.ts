import { QueryHelper } from '../../database/queryHelper.js';
import { pickFields, notFoundError } from '../../utils/object.js';
import { assertCategoryUsable } from '../../middleware/rbac.js';
import { logAudit } from '../../utils/audit.js';
import { accessibleAccountSql, isPrivilegedRole } from '../../middleware/rbac.js';
import { EXPENSE_REPORT_SQL } from '../accounts/ledgerTypes.js';

/** First and last day (YYYY-MM-DD) of the budget's current week (Mon-Sun), month or year. */
export function periodWindow(period: string, now = new Date()): { start: string; end: string } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  if (period === 'WEEKLY') {
    const back = (d.getUTCDay() + 6) % 7;
    const start = new Date(d);
    start.setUTCDate(d.getUTCDate() - back);
    const end = new Date(start);
    end.setUTCDate(start.getUTCDate() + 6);
    return { start: iso(start), end: iso(end) };
  }
  if (period === 'YEARLY') return { start: `${d.getUTCFullYear()}-01-01`, end: `${d.getUTCFullYear()}-12-31` };
  return {
    start: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))),
    end: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))),
  };
}

export class BudgetsService {
  static async getBudgets(householdId: string) {
    const sql = `
      SELECT b.*, c.name as category_name, c.icon as category_icon, c.color as category_color 
      FROM budgets b 
      LEFT JOIN categories c ON c.id = b.category_id 
      WHERE b.household_id = $1 
      ORDER BY b.created_at DESC
    `;
    return QueryHelper.query(sql, [householdId]);
  }

  /**
   * Every budget with what has been spent against it in its current week/month/year. A budget on a category also counts
   * that category's sub-categories; a budget with no category covers all spending. Members only count accounts they can see.
   */
  static async getStatus(householdId: string, userId: string, role?: string) {
    const budgets = await this.getBudgets(householdId);
    const priv = isPrivilegedRole(role);
    const out = [];
    for (const b of budgets as any[]) {
      const { start, end } = periodWindow(b.period);
      const params: any[] = [householdId, start, end];
      let scope = '';
      if (b.category_id) {
        params.push(b.category_id);
        scope = `AND (t.category_id = $${params.length} OR t.category_id IN (SELECT id FROM categories WHERE parent_category_id = $${params.length}))`;
      }
      let access = '';
      if (!priv) {
        params.push(userId);
        access = `AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = t.account_id AND ${accessibleAccountSql('a', `$${params.length}`)})`;
      }
      const row = await QueryHelper.queryOne<{ spent: number }>(
        `SELECT COALESCE(SUM(t.amount), 0)::FLOAT AS spent FROM transactions t
          WHERE t.household_id = $1 AND t.status = 'CONFIRMED' AND t.transaction_type IN (${EXPENSE_REPORT_SQL})
            AND t.transaction_date >= $2 AND t.transaction_date <= $3 ${scope} ${access}`,
        params
      );
      const amount = Number(b.amount);
      const spent = row?.spent ?? 0;
      out.push({
        ...b, amount, spent, remaining: amount - spent,
        percent: amount > 0 ? Math.round((spent / amount) * 100) : 0,
        window_start: start, window_end: end,
      });
    }
    return out;
  }

  static async createBudget(householdId: string, currentUserId: string, data: any) {
    await assertCategoryUsable(data.category_id, householdId);
    const budget = await QueryHelper.insert('budgets', {
      household_id: householdId,
      category_id: data.category_id || null,
      amount: data.amount,
      period: data.period || 'MONTHLY',
      start_date: data.start_date,
      end_date: data.end_date,
    });

    await logAudit(householdId, currentUserId, 'BUDGET', budget.id, 'CREATE', null, budget);
    return budget;
  }

  static async updateBudget(id: string, householdId: string, currentUserId: string, data: any) {
    const old = await QueryHelper.queryOne('SELECT * FROM budgets WHERE id = $1 AND household_id = $2', [id, householdId]);
    if (!old) throw notFoundError('Budget not found', 'BUDGET_NOT_FOUND');

    const changes = pickFields(data, ['category_id', 'amount', 'period', 'start_date', 'end_date']);
    if ('category_id' in changes) await assertCategoryUsable(changes.category_id, householdId);
    const updated = await QueryHelper.update('budgets', id, changes, 'household_id = $1', [householdId]);
    await logAudit(householdId, currentUserId, 'BUDGET', id, 'UPDATE', old, updated);
    return updated;
  }

  static async deleteBudget(id: string, householdId: string, currentUserId: string) {
    const old = await QueryHelper.queryOne('SELECT * FROM budgets WHERE id = $1 AND household_id = $2', [id, householdId]);
    if (!old) throw notFoundError('Budget not found', 'BUDGET_NOT_FOUND');

    await QueryHelper.query('DELETE FROM budgets WHERE id = $1 AND household_id = $2', [id, householdId]);
    await logAudit(householdId, currentUserId, 'BUDGET', id, 'DELETE', old, null);
    return true;
  }
}
