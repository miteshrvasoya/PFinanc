import { QueryHelper } from '../../database/queryHelper.js';
import { accessibleAccountSql, isPrivilegedRole } from '../../middleware/rbac.js';
import { INCOME_REPORT_SQL } from '../accounts/ledgerTypes.js';
import { InsuranceService } from '../planning/insurance.service.js';
import { bad, money } from '../planning/common.js';
import { logAudit } from '../../utils/audit.js';
import { toLocalDateString } from '../../utils/date.js';
import { GainRow, InvTxn, classifySecurity, daysToLongTerm, exemptionFor, matchFifo, summarizeGains } from './capitalGains.js';
import { Deductions, LIMITS, advanceTaxSchedule, computeRegime, opportunities } from './incomeTax.js';
import { fyLabel, fyRange } from './fy.js';

const TYPES = ['BUY', 'SIP', 'BONUS', 'SPLIT', 'SELL', 'REDEMPTION'];
const r2 = (n: number) => Math.round(n * 100) / 100;

export class TaxService {
  /** Every confirmed buy, sale and share event the person can see. The whole history is needed so that sales match the right purchases. */
  private static async loadTxns(householdId: string, userId: string, role: string): Promise<InvTxn[]> {
    const priv = isPrivilegedRole(role);
    const rows = await QueryHelper.query<any>(
      `SELECT it.id, it.investment_account_id, it.security_id, s.symbol, s.name, s.security_type, s.metadata, it.transaction_type, to_char(it.transaction_date,'YYYY-MM-DD') AS d,
              COALESCE(it.quantity, 0)::float AS quantity, it.gross_amount::float AS gross, it.fees::float AS fees
       FROM investment_transactions it
       JOIN accounts a ON a.id = it.investment_account_id
       JOIN securities s ON s.id = it.security_id
       WHERE it.household_id = $1 AND it.status = 'CONFIRMED' AND it.transaction_type = ANY($2) ${priv ? '' : `AND ${accessibleAccountSql('a', '$3')}`}
       ORDER BY it.transaction_date, it.created_at`,
      priv ? [householdId, TYPES] : [householdId, TYPES, userId]);
    return rows.map((r) => ({
      id: r.id, accountId: r.investment_account_id, securityId: r.security_id, symbol: r.symbol, name: r.name, taxClass: classifySecurity({ security_type: r.security_type, name: r.name, metadata: r.metadata }),
      type: r.transaction_type, date: r.d, quantity: r.quantity, gross: r.gross, fees: r.fees,
    }));
  }

  static async capitalGains(householdId: string, userId: string, role: string, fy: number) {
    const { from, to } = fyRange(fy);
    const { rows, warnings } = matchFifo(await this.loadTxns(householdId, userId, role));
    const inYear = rows.filter((r) => r.sellDate >= from && r.sellDate <= to).sort((a, b) => a.sellDate.localeCompare(b.sellDate) || a.name.localeCompare(b.name));
    return { fy, label: fyLabel(fy), from, to, rows: inYear, summary: summarizeGains(inYear, fy), warnings, assumptions: ASSUMPTIONS };
  }

  static toCsv(rows: GainRow[]): string {
    const head = ['Security', 'Symbol', 'Tax class', 'Buy date', 'Sell date', 'Quantity', 'Buy value', 'Sell value', 'Gain or loss', 'Days held', 'Term', 'Taxed at slab rate'];
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return [head, ...rows.map((r) => [r.name, r.symbol, r.taxClass, r.buyDate, r.sellDate, r.quantity, r.buyValue, r.sellValue, r.gain, r.holdingDays, r.term, r.slab ? 'Yes' : 'No'])].map((l) => l.map(esc).join(',')).join('\n') + '\n';
  }

  /** Unrealised gains by security, and how much long-term equity gain can still be booked inside this year's exemption. */
  static async harvest(householdId: string, userId: string, role: string, fy: number, today = toLocalDateString()) {
    const txns = await this.loadTxns(householdId, userId, role);
    const { open } = matchFifo(txns);
    const cg = await this.capitalGains(householdId, userId, role, fy);
    const ids = [...new Set(open.map((o) => o.securityId))];
    const prices = ids.length ? await QueryHelper.query<any>(
      `SELECT DISTINCT ON (security_id) security_id, close::float AS close, to_char(price_date,'YYYY-MM-DD') AS d FROM security_prices WHERE security_id = ANY($1) ORDER BY security_id, price_date DESC`, [ids]) : [];
    const price = new Map(prices.map((p) => [p.security_id, p]));
    const holdings = [];
    for (const o of open) {
      const p = price.get(o.securityId);
      if (!p) continue;
      let qty = 0, cost = 0, value = 0, ltGain = 0, stGain = 0, ltQty = 0, soon: { days: number; gain: number } | null = null;
      for (const lot of o.lots) {
        const v = lot.quantity * p.close, g = v - lot.cost;
        qty += lot.quantity; cost += lot.cost; value += v;
        const days = daysToLongTerm(o.taxClass, lot.date, today);
        if (days === 0) { ltGain += g; ltQty += lot.quantity; } else { stGain += g; if (days <= 45 && g > 0 && (!soon || days < soon.days)) soon = { days, gain: g }; }
      }
      holdings.push({ securityId: o.securityId, symbol: o.symbol, name: o.name, taxClass: o.taxClass, quantity: r2(qty), cost: r2(cost), value: r2(value), unrealisedGain: r2(value - cost), longTermGain: r2(ltGain), shortTermGain: r2(stGain), longTermQuantity: r2(ltQty), nearLongTerm: soon ? { inDays: soon.days, gain: r2(soon.gain) } : null, priceDate: p.d });
    }
    const eq = cg.summary.equity;
    const room = Math.max(0, eq.exemption - eq.exemptionUsed);
    const candidates = holdings.filter((h) => h.taxClass === 'EQUITY' && h.longTermGain > 0).sort((a, b) => b.longTermGain - a.longTermGain);
    const losses = holdings.filter((h) => h.taxClass === 'EQUITY' && h.unrealisedGain < 0).sort((a, b) => a.unrealisedGain - b.unrealisedGain);
    const taxableNow = eq.taxableShort + eq.taxableLong;
    return {
      fy, label: fyLabel(fy), exemption: eq.exemption, exemptionUsed: eq.exemptionUsed, exemptionLeft: r2(room),
      longTermCandidates: candidates, lossCandidates: losses, taxableEquityGainsSoFar: r2(taxableNow), holdings,
      ideas: [
        ...(room > 0 && candidates.length ? [`You can still book about ₹${Math.round(Math.min(room, candidates.reduce((t, c) => t + c.longTermGain, 0))).toLocaleString('en-IN')} of long-term equity gains tax-free this year. Selling and buying back resets the purchase price higher.`] : []),
        ...(taxableNow > 0 && losses.length ? [`You have ₹${Math.round(taxableNow).toLocaleString('en-IN')} of taxable equity gains this year. Selling a losing holding before 31 March would reduce it.`] : []),
        ...holdings.filter((h) => h.nearLongTerm).slice(0, 3).map((h) => `${h.name}: a lot turns long-term in ${h.nearLongTerm!.inDays} days. Waiting could move ₹${Math.round(h.nearLongTerm!.gain).toLocaleString('en-IN')} of gain to the lower long-term rate.`),
      ],
    };
  }

  // ── Planner ────────────────────────────────────────────────────────────────
  private static readonly FIELDS = [['grossIncome', 'gross_income', 'Gross income'], ['ded80cManual', 'ded_80c_manual', '80C amount'], ['ded80dManual', 'ded_80d_manual', '80D amount'], ['d80Limit', 'd80_limit', '80D limit'], ['npsSelf', 'nps_self', 'NPS'], ['npsEmployer', 'nps_employer', 'Employer NPS'], ['homeLoanInterest', 'home_loan_interest', 'Home loan interest'], ['hraExemption', 'hra_exemption', 'HRA exemption'], ['otherDeductions', 'other_deductions', 'Other deductions']] as const;

  static async getProfile(householdId: string, fy: number) {
    const r = await QueryHelper.queryOne<any>(`SELECT gross_income::float, ded_80c_manual::float, ded_80d_manual::float, d80_limit::float, nps_self::float, nps_employer::float, home_loan_interest::float, hra_exemption::float, other_deductions::float, use_detected FROM tax_profiles WHERE household_id = $1 AND fy_start = $2`, [householdId, fy]);
    const out: Record<string, unknown> = { saved: !!r };
    for (const [k, col] of this.FIELDS) out[k] = r ? r[col] : col === 'd80_limit' ? 50000 : 0;
    out.useDetected = r ? r.use_detected : true;
    return out as any;
  }

  static async saveProfile(householdId: string, userId: string, fy: number, input: any) {
    const cur = await this.getProfile(householdId, fy);
    const vals: Record<string, number> = {};
    for (const [k, , label] of this.FIELDS) vals[k] = input[k] === undefined ? cur[k] : money(input[k], label, { allowZero: true, max: 1e10 });
    const useDetected = input.useDetected === undefined ? cur.useDetected : !!input.useDetected;
    await QueryHelper.query(
      `INSERT INTO tax_profiles (household_id, fy_start, gross_income, ded_80c_manual, ded_80d_manual, d80_limit, nps_self, nps_employer, home_loan_interest, hra_exemption, other_deductions, use_detected, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (household_id, fy_start) DO UPDATE SET gross_income=$3, ded_80c_manual=$4, ded_80d_manual=$5, d80_limit=$6, nps_self=$7, nps_employer=$8, home_loan_interest=$9, hra_exemption=$10, other_deductions=$11, use_detected=$12, updated_by=$13, updated_at=NOW()`,
      [householdId, fy, vals.grossIncome, vals.ded80cManual, vals.ded80dManual, vals.d80Limit, vals.npsSelf, vals.npsEmployer, vals.homeLoanInterest, vals.hraExemption, vals.otherDeductions, useDetected, userId]);
    await logAudit(householdId, userId, 'TAX_PROFILE', householdId, 'UPDATE', null, { fy });
    return this.getProfile(householdId, fy);
  }

  /** What the app already knows that counts towards deductions this year. */
  private static async detect(householdId: string, userId: string, role: string, fy: number, today: string) {
    const { from, to } = fyRange(fy);
    const priv = isPrivilegedRole(role);
    const [ret, inc, ins] = await Promise.all([
      QueryHelper.queryOne<{ amt: number }>(
        `SELECT COALESCE(SUM(c.employee_contribution), 0)::float AS amt FROM retirement_contributions c JOIN retirement_accounts r ON r.id = c.retirement_account_id
         WHERE c.household_id = $1 AND r.asset_type IN ('EPF','PPF') AND c.contribution_date BETWEEN $2 AND $3 ${priv ? '' : 'AND r.user_id = $4'}`, priv ? [householdId, from, to] : [householdId, from, to, userId]),
      QueryHelper.queryOne<{ amt: number }>(
        `SELECT COALESCE(SUM(t.amount), 0)::float AS amt FROM transactions t JOIN accounts a ON a.id = t.account_id
         WHERE t.household_id = $1 AND t.status = 'CONFIRMED' AND t.transaction_type = 'INCOME' AND t.transaction_date BETWEEN $2 AND $3 ${priv ? '' : `AND ${accessibleAccountSql('a', '$4')}`}`, priv ? [householdId, from, to] : [householdId, from, to, userId]),
      InsuranceService.list(householdId, today),
    ]);
    const active = ins.policies.filter((p) => p.status === 'ACTIVE');
    const sum = (types: string[]) => active.filter((p) => types.includes(p.policyType)).reduce((t, p) => t + p.yearlyPremium, 0);
    return { epfPpf: ret?.amt ?? 0, lifePremium: sum(['LIFE', 'TERM']), healthPremium: sum(['HEALTH']), income: inc?.amt ?? 0 };
  }

  static async planner(householdId: string, userId: string, role: string, fy: number, includeGains: boolean, today = toLocalDateString()) {
    const [profile, found] = await Promise.all([this.getProfile(householdId, fy), this.detect(householdId, userId, role, fy, today)]);
    const gains = includeGains ? (await this.capitalGains(householdId, userId, role, fy)).summary : null;
    const gross = profile.saved ? profile.grossIncome : found.income;
    const d: Deductions = {
      c80: profile.ded80cManual + (profile.useDetected ? found.epfPpf + found.lifePremium : 0),
      d80: profile.ded80dManual + (profile.useDetected ? found.healthPremium : 0), d80Limit: profile.d80Limit,
      npsSelf: profile.npsSelf, npsEmployer: profile.npsEmployer, homeLoanInterest: profile.homeLoanInterest, hra: profile.hraExemption, other: profile.otherDeductions,
    };
    const input = { gross, deductions: d, slabGains: gains?.slabIncome ?? 0, specialTax: gains?.totalTax ?? 0 };
    const newR = computeRegime('NEW', input), oldR = computeRegime('OLD', input);
    const better = newR.totalTax <= oldR.totalTax ? 'NEW' : 'OLD';
    const chosen = better === 'NEW' ? newR : oldR;
    return {
      fy, label: fyLabel(fy), profile, needsIncome: gross <= 0,
      detected: { income: found.income, epfPpf: found.epfPpf, lifePremium: found.lifePremium, healthPremium: found.healthPremium },
      deductions: { c80: d.c80, c80Limit: LIMITS.c80, c80Room: Math.max(0, LIMITS.c80 - d.c80), d80: d.d80, d80Limit: d.d80Limit },
      capitalGains: gains ? { totalGain: gains.totalGain, slabIncome: gains.slabIncome, taxAtSpecialRates: gains.totalTax, exemption: exemptionFor(fy) } : null,
      regimes: { NEW: newR, OLD: oldR }, better, savings: Math.abs(newR.totalTax - oldR.totalTax),
      opportunities: opportunities(input, oldR),
      advanceTax: advanceTaxSchedule(fy, chosen.totalTax),
      assumptions: ASSUMPTIONS,
    };
  }
}

export const ASSUMPTIONS = [
  'Rules and slabs are those for FY 2025-26 for an individual under 60. Equity rates follow the sale date (the July 2024 change applies to sales from 23 July 2024).',
  'Purchases are matched to sales first in, first out, per demat account. Bonus and split units count at zero cost.',
  'Mutual funds are treated as equity unless the name looks like debt, liquid, gilt, international or gold. Check the tax class of any fund that matters.',
  'Not included: indexation, grandfathering of equity bought before 1 February 2018, losses carried forward from earlier years, surcharge on capital gains, F&O and intraday trades.',
  'Surcharge on normal income has no marginal relief. This is an estimate to plan with, not tax advice or a filed return.',
];
export { bad };
