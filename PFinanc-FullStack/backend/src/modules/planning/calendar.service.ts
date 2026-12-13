import { QueryHelper } from '../../database/queryHelper.js';
import { isPrivilegedRole } from '../../middleware/rbac.js';
import { toLocalDateString } from '../../utils/date.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { CardsService } from './cards.service.js';
import { InsuranceService } from './insurance.service.js';
import { Cycle, daysBetween, nextOccurrence } from './common.js';

export interface CalendarItem {
  id: string; kind: 'SUBSCRIPTION' | 'LOAN' | 'RENT' | 'INSURANCE' | 'CARD' | 'FD';
  title: string; detail: string; amount: number; direction: 'OUT' | 'IN'; date: string; daysUntil: number; overdue: boolean; remindDays: number;
}

const FIXED_REMIND = { LOAN: 3, RENT: 3, FD: 7 } as const;
const RENT_CYCLE: Record<string, Cycle> = { MONTHLY: 'MONTHLY', QUARTERLY: 'QUARTERLY', HALF_YEARLY: 'HALF_YEARLY', YEARLY: 'YEARLY', ANNUALLY: 'YEARLY' };
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
export const when = (d: number) => (d < 0 ? `${-d} day${d === -1 ? '' : 's'} ago` : d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

export class CalendarService {
  /** Everything with money moving in the next `days` days, soonest first. Overdue insurance premiums (up to 30 days) stay at the top. */
  static async upcoming(householdId: string, userId: string, role: string, days = 30, today = toLocalDateString()) {
    const horizon = Math.min(365, Math.max(1, Math.floor(days) || 30));
    const items: CalendarItem[] = [];
    const add = (i: Omit<CalendarItem, 'daysUntil' | 'overdue'>) => {
      const daysUntil = daysBetween(today, i.date);
      if (daysUntil <= horizon && daysUntil >= -30) items.push({ ...i, daysUntil, overdue: daysUntil < 0 });
    };

    const [subs, loans, rents, ins, cards, fds] = await Promise.all([
      SubscriptionsService.overview(householdId, userId, today).catch(() => ({ subscriptions: [] as any[] })),
      QueryHelper.query<any>(`SELECT id, name, loan_type, counterparty, emi_amount::float AS emi, to_char(start_date,'YYYY-MM-DD') AS start_date, to_char(end_date,'YYYY-MM-DD') AS end_date FROM loans WHERE household_id = $1 AND status = 'ACTIVE' AND emi_amount > 0 AND start_date IS NOT NULL`, [householdId]),
      QueryHelper.query<any>(`SELECT id, name, rent_type, frequency, amount::float AS amount, to_char(start_date,'YYYY-MM-DD') AS start_date, to_char(end_date,'YYYY-MM-DD') AS end_date FROM rent_agreements WHERE household_id = $1 AND status = 'ACTIVE' AND start_date IS NOT NULL`, [householdId]),
      InsuranceService.list(householdId, today),
      CardsService.list(householdId, userId, today),
      QueryHelper.query<any>(`SELECT id, institution_name, maturity_amount::float AS amount, to_char(maturity_date,'YYYY-MM-DD') AS maturity_date FROM fixed_deposits WHERE household_id = $1 AND status = 'ACTIVE' ${isPrivilegedRole(role) ? '' : 'AND owner_user_id = $2'}`, isPrivilegedRole(role) ? [householdId] : [householdId, userId]),
    ]);

    for (const s of subs.subscriptions) {
      if (s.status === 'ACTIVE' && s.nextDue) add({ id: s.id, kind: 'SUBSCRIPTION', title: s.name, detail: `${s.cycle.toLowerCase().replace('_', ' ')} · ${s.paymentMethod === 'OTHER' ? 'payment' : s.paymentMethod.toLowerCase()}`, amount: s.amount, direction: 'OUT', date: s.nextDue, remindDays: s.remindDays });
    }
    for (const l of loans) {
      const date = nextOccurrence(l.start_date, 'MONTHLY', today);
      if (l.end_date && date > l.end_date) continue;
      const lent = l.loan_type === 'LENT_TO_PERSON';
      add({ id: l.id, kind: 'LOAN', title: l.name, detail: lent ? `EMI from ${l.counterparty || 'borrower'}` : `EMI${l.counterparty ? ` · ${l.counterparty}` : ''}`, amount: l.emi, direction: lent ? 'IN' : 'OUT', date, remindDays: FIXED_REMIND.LOAN });
    }
    for (const r of rents) {
      const date = nextOccurrence(r.start_date, RENT_CYCLE[String(r.frequency).toUpperCase()] ?? 'MONTHLY', today);
      if (r.end_date && date > r.end_date) continue;
      add({ id: r.id, kind: 'RENT', title: r.name, detail: r.rent_type === 'PAID' ? 'Rent to pay' : 'Rent to receive', amount: r.amount, direction: r.rent_type === 'PAID' ? 'OUT' : 'IN', date, remindDays: FIXED_REMIND.RENT });
    }
    for (const p of ins.policies) {
      if (p.status === 'ACTIVE' && p.nextPremiumDate) add({ id: p.id, kind: 'INSURANCE', title: `${p.insurer}${p.policyName ? ` ${p.policyName}` : ''}`, detail: `${p.policyType.toLowerCase()} insurance premium`, amount: p.premiumAmount, direction: 'OUT', date: p.nextPremiumDate, remindDays: p.remindDays });
    }
    for (const c of cards.cards) {
      if (c.nextDue && c.outstanding > 0) add({ id: c.accountId, kind: 'CARD', title: `${c.name} bill`, detail: `Credit card due${c.utilization != null ? ` · ${c.utilization}% of limit used` : ''}`, amount: c.outstanding, direction: 'OUT', date: c.nextDue, remindDays: c.remindDays });
    }
    for (const f of fds) add({ id: f.id, kind: 'FD', title: `${f.institution_name} FD matures`, detail: 'Fixed deposit maturity', amount: f.amount, direction: 'IN', date: f.maturity_date, remindDays: FIXED_REMIND.FD });

    items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    const within = items.filter((i) => i.daysUntil >= 0);
    return {
      today, days: horizon, items,
      totals: { out: Math.round(within.filter((i) => i.direction === 'OUT').reduce((t, i) => t + i.amount, 0)), in: Math.round(within.filter((i) => i.direction === 'IN').reduce((t, i) => t + i.amount, 0)), overdue: items.filter((i) => i.overdue).length },
    };
  }

  /** Files one in-app reminder per person per item per due date (subscriptions have their own). Returns how many were filed. */
  static async fileReminders(householdId: string, userId: string, role: string, today = toLocalDateString()) {
    const cal = await this.upcoming(householdId, userId, role, 30, today);
    let sent = 0;
    for (const i of cal.items) {
      if (i.kind === 'SUBSCRIPTION' || i.remindDays <= 0 || i.daysUntil < 0 || i.daysUntil > i.remindDays) continue;
      const first = await QueryHelper.queryOne<{ ref_id: string }>(
        `INSERT INTO due_reminders (user_id, kind, ref_id, due_date) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING ref_id`, [userId, i.kind, i.id, i.date]);
      if (!first) continue;
      const verb = i.direction === 'OUT' ? 'is due' : 'arrives';
      await QueryHelper.query(
        `INSERT INTO ai_advisor_notifications (user_id, household_id, title, body, type) VALUES ($1,$2,$3,$4,'DUE_REMINDER')`,
        [userId, householdId, `${i.title} ${verb} ${when(i.daysUntil)}`, `${inr(i.amount)} ${i.direction === 'OUT' ? 'to pay' : 'expected'} on ${i.date}. ${i.direction === 'OUT' ? 'Keep the balance ready.' : ''}`.trim()]);
      sent++;
    }
    return sent;
  }
}
