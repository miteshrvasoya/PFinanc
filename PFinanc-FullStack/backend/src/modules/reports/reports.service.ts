import { QueryHelper } from '../../database/queryHelper.js';
import { AIAdvisorService } from '../ai-advisor/aiAdvisor.service.js';
import { AIProviderFactory } from '../ai-advisor/providers/aiProviderFactory.js';
import { LLMError } from '../ai-advisor/providers/aiProvider.interface.js';
import { FinancialInsightsService } from '../analytics/financialInsights.service.js';
import { NARRATIVE_JSON_SCHEMA, Narrative, NarrativeSchema, REPORT_SYSTEM_PROMPT, ReportStats, rulesNarrative } from './narrative.js';
import { Period, ReportKind, periodFor, istToday } from './period.js';

export function httpError(status: number, code: string, message: string) {
  return Object.assign(new Error(message), { status, code });
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const pct = (part: number, whole: number) => (whole > 0 ? round2((part / whole) * 100) : null);
const cap = (s: unknown, n = 40) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// Insight areas that talk about spending and saving. Liquidity, debt and investment insights quote balances, so they stay out.
const FLOW_AREAS = new Set(['cashflow', 'spending', 'savings', 'budget', 'data_quality']);

export interface ReportPayload {
  id: string | null;
  kind: ReportKind;
  period: Period;
  stats: ReportStats;
  narrative: Narrative;
  source: 'AI' | 'RULES';
  model: string | null;
  inProgress: boolean;
  generatedAt: string;
}

const recentRegeneration = new Map<string, number>();

export class ReportsService {
  private static async roleOf(householdId: string, userId: string): Promise<string | undefined> {
    const m = await QueryHelper.queryOne<{ role: string }>(`SELECT role FROM household_members WHERE household_id = $1 AND user_id = $2 AND status = 'ACTIVE'`, [householdId, userId]);
    return m?.role;
  }

  /** Every number in a report is computed here from the ledger. The model only writes words about them. */
  static async buildStats(householdId: string, userId: string, period: Period): Promise<{ stats: ReportStats; insights: Array<{ severity: string; title: string; detail: string }> }> {
    const role = await this.roleOf(householdId, userId);
    if (!role) throw httpError(403, 'NOT_A_MEMBER', 'You are not an active member of this household.');
    const base = { householdId, userId, role, scope: 'household' as const, startDate: period.start, endDate: period.end };
    const [ov, extras, prev, drafts] = await Promise.all([
      FinancialInsightsService.getOverview(base),
      FinancialInsightsService.periodExtras(base, period.start, period.end, period.kind === 'MONTHLY'),
      FinancialInsightsService.getOverview({ ...base, startDate: period.prevStart, endDate: period.prevEnd }),
      QueryHelper.queryOne<{ n: number }>(`SELECT COUNT(*)::int AS n FROM transaction_candidates WHERE household_id = $1 AND status = 'NEEDS_REVIEW'`, [householdId]),
    ]);
    const k = ov.kpis;
    // One comparison basis for everything: the previous calendar week/month, not "the same number of days before".
    const prevByName = new Map<string, number>(prev.expenseCategories.map((c: any) => [c.category_name, c.total_amount]));
    const incomeChangePct = prev.kpis.income > 0 ? pct(k.income - prev.kpis.income, prev.kpis.income) : null;
    const expenseChangePct = prev.kpis.expense > 0 ? pct(k.expense - prev.kpis.expense, prev.kpis.expense) : null;
    // Fill every day of the period so charts have no gaps.
    const byDay = new Map(extras.daily.map((d) => [d.date, d.spend]));
    const daily: Array<{ date: string; spend: number }> = [];
    for (let i = 0; i < period.days; i++) {
      const d = new Date(Date.parse(`${period.start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      daily.push({ date: d, spend: round2(byDay.get(d) || 0) });
    }
    const busiest = daily.reduce<{ date: string; spend: number } | null>((b, d) => (d.spend > (b?.spend ?? 0) ? d : b), null);
    const elapsed = Math.max(1, period.elapsedDays);
    const stats: ReportStats = {
      period: { kind: period.kind, start: period.start, end: period.end, days: period.days, label: period.label, inProgress: period.inProgress, elapsedDays: period.elapsedDays },
      previous: { start: period.prevStart, end: period.prevEnd, income: round2(prev.kpis.income), expense: round2(prev.kpis.expense) },
      totals: {
        income: round2(k.income), expense: round2(k.expense), netSavings: round2(k.netSavings), savingsRatePct: k.savingsRatePct, emiPaid: round2(k.emiPaid), netInvested: round2(k.netInvested),
        incomeChangePct, expenseChangePct, transactionCount: extras.transactionCount,
      },
      avgDailySpend: round2(k.expense / elapsed),
      previousAvgDailySpend: round2(prev.kpis.expense / Math.max(1, period.kind === 'WEEKLY' ? 7 : new Date(Date.parse(`${period.prevEnd}T00:00:00Z`)).getUTCDate())),
      categories: ov.expenseCategories.slice(0, 8).map((c: any) => {
        const before = prevByName.get(c.category_name) || 0;
        return { name: cap(c.category_name), amount: round2(c.total_amount), sharePct: c.share_pct, previousAmount: round2(before), changePct: before > 0 ? pct(c.total_amount - before, before) : null };
      }),
      topMerchants: ov.topMerchants.slice(0, 5).map((m: any) => ({ name: cap(m.merchant), amount: round2(m.total_amount), count: m.transaction_count })),
      largestExpenses: ov.largestExpenses.slice(0, 5).map((e: any) => ({ date: String(e.transaction_date).slice(0, 10), name: cap(e.merchant || e.description), amount: round2(e.amount), category: e.category_name ? cap(e.category_name) : null })),
      daily,
      busiestDay: busiest && busiest.spend > 0 ? busiest : null,
      budgets: extras.budgets.map((b) => ({ ...b, category: cap(b.category) })),
      recurring: ov.recurringPayments.slice(0, 5).map((r: any) => ({ name: cap(r.merchant), monthly: round2(r.monthly_estimate) })),
      dataQuality: { uncategorizedExpenses: ov.dataQuality.uncategorizedExpenses, uncategorizedAmount: ov.dataQuality.uncategorizedAmount, needsReview: ov.dataQuality.needsReview, pendingSmsDrafts: drafts?.n || 0 },
    };
    const insights = (ov.insights as any[]).filter((i) => FLOW_AREAS.has(i.area)).map((i) => ({ severity: i.severity, title: i.title, detail: i.detail }));
    return { stats, insights };
  }

  /** The user's own AI provider writes the words. Any failure falls back to the rules-based text and says why. */
  static async narrate(userId: string, householdId: string, stats: ReportStats): Promise<{ narrative: Narrative; source: 'AI' | 'RULES'; model: string | null }> {
    const rules = rulesNarrative(stats);
    const cfg = await AIAdvisorService.getConfig(userId, householdId);
    if (!cfg) return { narrative: { ...rules, note: 'AI is not set up, so this is a plain summary. Add an API key under AI Advisor settings for a written analysis.' }, source: 'RULES', model: null };
    try {
      const provider = AIProviderFactory.create({ provider: cfg.aiProvider, model: cfg.modelName, apiKeyOverride: cfg.apiKeyOverride });
      const res = await provider.chat(
        [
          { role: 'system', content: REPORT_SYSTEM_PROMPT.replace('$KIND', stats.period.kind === 'WEEKLY' ? 'weekly' : 'monthly') },
          { role: 'user', content: `PERIOD: ${stats.period.label}${stats.period.inProgress ? ' (still in progress)' : ''}\nDATA (JSON):\n${JSON.stringify(stats)}` },
        ],
        { maxTokens: 1200, jsonSchema: { name: 'spending_report', schema: NARRATIVE_JSON_SCHEMA as unknown as Record<string, unknown> } }
      );
      const text = res.content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      const parsed = NarrativeSchema.safeParse(JSON.parse(text));
      if (!parsed.success) throw new Error('The AI answer did not match the expected format.');
      return { narrative: parsed.data, source: 'AI', model: res.model ?? cfg.modelName ?? null };
    } catch (e) {
      const why = e instanceof LLMError ? e.message : e instanceof SyntaxError ? 'The AI answer could not be read.' : (e as Error).message;
      return { narrative: { ...rules, note: `The AI analysis was not available (${String(why).slice(0, 160)}), so this is a plain summary.` }, source: 'RULES', model: null };
    }
  }

  private static async stored(householdId: string, userId: string, kind: ReportKind, period: Period): Promise<ReportPayload | null> {
    const r = await QueryHelper.queryOne<any>(
      `SELECT id, stats, narrative, source, model, updated_at FROM spending_reports WHERE household_id = $1 AND user_id = $2 AND kind = $3 AND period_start = $4`,
      [householdId, userId, kind, period.start]
    );
    return r ? { id: r.id, kind, period, stats: r.stats, narrative: r.narrative, source: r.source, model: r.model, inProgress: false, generatedAt: new Date(r.updated_at).toISOString() } : null;
  }

  private static async generateAndStore(householdId: string, userId: string, kind: ReportKind, period: Period): Promise<ReportPayload> {
    const { stats, insights } = await this.buildStats(householdId, userId, period);
    void insights; // the rules narrative derives its own lines from the stats; insights are kept for future use
    const { narrative, source, model } = await this.narrate(userId, householdId, stats);
    const row = await QueryHelper.queryOne<{ id: string; updated_at: string }>(
      `INSERT INTO spending_reports (household_id, user_id, kind, period_start, period_end, stats, narrative, source, model)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (household_id, user_id, kind, period_start) DO UPDATE SET stats = EXCLUDED.stats, narrative = EXCLUDED.narrative, source = EXCLUDED.source, model = EXCLUDED.model, updated_at = NOW()
       RETURNING id, updated_at`,
      [householdId, userId, kind, period.start, period.end, JSON.stringify(stats), JSON.stringify(narrative), source, model]
    );
    return { id: row!.id, kind, period, stats, narrative, source, model, inProgress: false, generatedAt: new Date(row!.updated_at).toISOString() };
  }

  /**
   * offset 0 is the current week or month: always live, never stored, plain-language summary (no AI call per view).
   * Completed periods are generated once (with AI when set up) and stored; `regenerate` redoes the written part.
   */
  static async get(householdId: string, userId: string, kind: ReportKind, offset: number, opts: { regenerate?: boolean } = {}): Promise<ReportPayload> {
    const period = periodFor(kind, offset);
    if (period.inProgress) {
      const { stats } = await this.buildStats(householdId, userId, period);
      return { id: null, kind, period, stats, narrative: rulesNarrative(stats), source: 'RULES', model: null, inProgress: true, generatedAt: new Date().toISOString() };
    }
    if (!opts.regenerate) {
      const hit = await this.stored(householdId, userId, kind, period);
      if (hit) return hit;
    } else {
      const key = `${userId}:${householdId}`;
      const last = recentRegeneration.get(key) || 0;
      if (Date.now() - last < 15_000) throw httpError(429, 'TOO_SOON', 'Please wait a few seconds before regenerating again.');
      recentRegeneration.set(key, Date.now());
    }
    return this.generateAndStore(householdId, userId, kind, period);
  }

  /** Stored reports, newest first (headers only). */
  static async list(householdId: string, userId: string, kind?: ReportKind) {
    const rows = await QueryHelper.query<any>(
      `SELECT id, kind, to_char(period_start,'YYYY-MM-DD') AS period_start, to_char(period_end,'YYYY-MM-DD') AS period_end, source,
              narrative->>'headline' AS headline, (stats->'totals'->>'expense')::float AS expense, (stats->'totals'->>'income')::float AS income, created_at
       FROM spending_reports WHERE household_id = $1 AND user_id = $2 AND ($3::text IS NULL OR kind = $3)
       ORDER BY period_start DESC LIMIT 60`,
      [householdId, userId, kind ?? null]
    );
    return rows.map((r) => ({ id: r.id, kind: r.kind, periodStart: r.period_start, periodEnd: r.period_end, source: r.source, headline: r.headline, expense: r.expense, income: r.income, createdAt: r.created_at }));
  }

  /** Newest stored report of each kind, without generating anything (cheap enough for the phone's background check). */
  static async status(householdId: string, userId: string) {
    const rows = await QueryHelper.query<any>(
      `SELECT DISTINCT ON (kind) id, kind, to_char(period_start,'YYYY-MM-DD') AS period_start, to_char(period_end,'YYYY-MM-DD') AS period_end, narrative->>'headline' AS headline, created_at
       FROM spending_reports WHERE household_id = $1 AND user_id = $2 ORDER BY kind, period_start DESC`,
      [householdId, userId]
    );
    return Object.fromEntries(rows.map((r) => [r.kind.toLowerCase(), { id: r.id, periodStart: r.period_start, periodEnd: r.period_end, headline: r.headline, createdAt: r.created_at }]));
  }

  /**
   * Make sure the last complete week and month have a stored report, and tell the user about each new one.
   * Safe to call as often as you like: a report that exists is never regenerated.
   */
  static async ensureLatest(householdId: string, userId: string, today: string = istToday()) {
    const created: ReportPayload[] = [];
    for (const kind of ['WEEKLY', 'MONTHLY'] as ReportKind[]) {
      const period = periodFor(kind, 1, today);
      if (await this.stored(householdId, userId, kind, period)) continue;
      const stats = (await this.buildStats(householdId, userId, period)).stats;
      // Do not manufacture an empty report for a period before the household had any activity.
      if (stats.totals.transactionCount === 0) continue;
      const report = await this.generateAndStore(householdId, userId, kind, period);
      await AIAdvisorService.createNotification(userId, householdId, null, kind === 'WEEKLY' ? 'REPORT_WEEKLY' : 'REPORT_MONTHLY',
        kind === 'WEEKLY' ? `Your weekly spending report is ready (${period.label})` : `Your ${period.label} spending report is ready`, report.narrative.headline);
      created.push(report);
    }
    return created;
  }
}
