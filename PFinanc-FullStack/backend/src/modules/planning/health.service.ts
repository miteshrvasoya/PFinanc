import { QueryHelper } from '../../database/queryHelper.js';
import { accessibleAccountSql } from '../../middleware/rbac.js';
import { EXPENSE_REPORT_SQL, INCOME_REPORT_SQL } from '../accounts/ledgerTypes.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { toLocalDateString } from '../../utils/date.js';
import { InsuranceService } from './insurance.service.js';

export interface HealthInputs { monthlyIncome: number; monthlyExpense: number; liquid: number; monthlyEmi: number; lifeCover: number; hasHealthCover: boolean }
export interface HealthPart { key: string; label: string; weight: number; score: number | null; value: string; tip: string }

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Pure: a 0 to 100 score for each part, and the overall score from the parts that could be measured. */
export function scoreHealth(i: HealthInputs) {
  const parts: HealthPart[] = [];

  const rate = i.monthlyIncome > 0 ? (i.monthlyIncome - i.monthlyExpense) / i.monthlyIncome : null;
  parts.push({
    key: 'savings', label: 'Savings rate', weight: 30, score: rate == null ? null : clamp((rate / 0.3) * 100),
    value: rate == null ? 'No income recorded in the last 3 months' : `${Math.round(rate * 100)}% of income saved`,
    tip: rate == null ? 'Record your income to see this.' : rate >= 0.3 ? 'Strong. Keep investing the surplus.' : rate >= 0.1 ? 'Aim to save about 30% of what comes in.' : 'You are spending almost all of what you earn. Review the biggest categories.',
  });

  const months = i.monthlyExpense > 0 ? i.liquid / i.monthlyExpense : null;
  parts.push({
    key: 'emergency', label: 'Emergency fund', weight: 30, score: months == null ? null : clamp((months / 6) * 100),
    value: months == null ? 'No spending recorded yet' : `${Math.round(months * 10) / 10} months of expenses in bank and cash`,
    tip: months == null ? 'Record your spending to see this.' : months >= 6 ? 'You can cover 6 months or more.' : `Build up to 6 months (about ${inr(i.monthlyExpense * 6)}) in a savings account or liquid fund.`,
  });

  const dti = i.monthlyIncome > 0 ? i.monthlyEmi / i.monthlyIncome : null;
  parts.push({
    key: 'debt', label: 'Loan burden', weight: 20, score: dti == null ? null : i.monthlyEmi === 0 ? 100 : clamp(((0.5 - dti) / 0.4) * 100),
    value: dti == null ? 'No income recorded' : i.monthlyEmi === 0 ? 'No loan EMIs' : `${Math.round(dti * 100)}% of income goes to EMIs`,
    tip: dti == null ? '' : dti <= 0.1 ? 'Healthy.' : dti <= 0.3 ? 'Manageable. Avoid new loans until this falls.' : 'EMIs above 30% of income are risky. Prepay the costliest loan first.',
  });

  const annualIncome = i.monthlyIncome * 12;
  const lifeNeeded = annualIncome * 10;
  const lifePart = lifeNeeded > 0 ? Math.min(1, i.lifeCover / lifeNeeded) * 50 : i.lifeCover > 0 ? 50 : 0;
  parts.push({
    key: 'insurance', label: 'Insurance cover', weight: 20, score: clamp(lifePart + (i.hasHealthCover ? 50 : 0)),
    value: `${i.hasHealthCover ? 'Health cover in place' : 'No health policy'}; life cover ${i.lifeCover > 0 ? inr(i.lifeCover) : 'none'}`,
    tip: !i.hasHealthCover ? 'Add a health policy: one hospital bill can wipe out savings.' : lifePart < 50 ? 'Life cover of about 10 times your yearly income protects your family.' : 'Well covered.',
  });

  const known = parts.filter((p) => p.score != null);
  const totalWeight = known.reduce((t, p) => t + p.weight, 0);
  const overall = totalWeight > 0 ? Math.round(known.reduce((t, p) => t + (p.score as number) * p.weight, 0) / totalWeight) : null;
  const grade = overall == null ? 'Not enough data' : overall >= 80 ? 'Excellent' : overall >= 60 ? 'Good' : overall >= 40 ? 'Fair' : 'Needs attention';
  return { overall, grade, parts };
}

export class HealthService {
  static async score(householdId: string, userId: string, today = toLocalDateString()) {
    const [flow, accounts, emi, ins] = await Promise.all([
      QueryHelper.queryOne<{ income: number; expense: number }>(
        `SELECT COALESCE(SUM(CASE WHEN t.transaction_type IN (${INCOME_REPORT_SQL}) THEN t.amount END), 0)::float AS income,
                COALESCE(SUM(CASE WHEN t.transaction_type IN (${EXPENSE_REPORT_SQL}) THEN t.amount END), 0)::float AS expense
         FROM transactions t JOIN accounts a ON a.id = t.account_id
         WHERE t.household_id = $1 AND t.status = 'CONFIRMED' AND t.transaction_date > $3::date - 90 AND t.transaction_date <= $3::date AND ${accessibleAccountSql('a', '$2')}`,
        [householdId, userId, today]),
      AccountsService.listAccounts(householdId, userId),
      QueryHelper.queryOne<{ emi: number }>(`SELECT COALESCE(SUM(emi_amount), 0)::float AS emi FROM loans WHERE household_id = $1 AND status = 'ACTIVE' AND loan_type IN ('BORROWED_FROM_BANK', 'BORROWED_FROM_PERSON', 'OTHER_DEBT')`, [householdId]),
      InsuranceService.list(householdId, today),
    ]);
    const liquid = accounts.filter((a) => a.is_active && ['BANK', 'CASH', 'WALLET'].includes(a.account_type)).reduce((t, a) => t + Math.max(0, a.current_balance), 0);
    const inputs: HealthInputs = {
      monthlyIncome: (flow?.income ?? 0) / 3, monthlyExpense: (flow?.expense ?? 0) / 3, liquid, monthlyEmi: emi?.emi ?? 0,
      lifeCover: ins.totals.lifeCover, hasHealthCover: ins.totals.healthCover > 0,
    };
    return { ...scoreHealth(inputs), basedOn: 'The last 90 days of confirmed transactions and your accounts, loans and insurance.' };
  }
}
