import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess } from '../../middleware/rbac.js';
import { getHouseholdId } from '../../utils/request.js';
import { ReportsService } from './reports.service.js';
import { ReportKind } from './period.js';

/** /api/reports: weekly and monthly spending reports with an AI written analysis (or a plain summary when AI is not set up). */
export const reportsRouter = Router();
reportsRouter.use(authenticate, requireHouseholdAccess());

const kindOf = (v: string): ReportKind | null => (v === 'weekly' ? 'WEEKLY' : v === 'monthly' ? 'MONTHLY' : null);
const wrap = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await fn(req) }); } catch (e) { next(e); }
};
const offsetOf = (req: Request) => { const n = parseInt(String(req.query.offset ?? '1'), 10); return Number.isFinite(n) && n >= 0 && n <= 60 ? n : 1; };
const badKind = () => Object.assign(new Error('Report kind must be weekly or monthly.'), { status: 400, code: 'INVALID_KIND' });

reportsRouter.get('/status', wrap((req) => ReportsService.status(getHouseholdId(req), req.user!.id)));
reportsRouter.get('/', wrap((req) => {
  const k = req.query.kind ? kindOf(String(req.query.kind).toLowerCase()) : undefined;
  if (req.query.kind && !k) throw badKind();
  return ReportsService.list(getHouseholdId(req), req.user!.id, k ?? undefined);
}));
reportsRouter.post('/ensure', wrap(async (req) => {
  const created = await ReportsService.ensureLatest(getHouseholdId(req), req.user!.id);
  return { created: created.map((r) => ({ id: r.id, kind: r.kind, periodStart: r.period.start, headline: r.narrative.headline })) };
}));
reportsRouter.get('/:kind', wrap((req) => {
  const k = kindOf(String(req.params.kind));
  if (!k) throw badKind();
  return ReportsService.get(getHouseholdId(req), req.user!.id, k, offsetOf(req));
}));
reportsRouter.post('/:kind/regenerate', wrap((req) => {
  const k = kindOf(String(req.params.kind));
  if (!k) throw badKind();
  return ReportsService.get(getHouseholdId(req), req.user!.id, k, Math.max(1, offsetOf(req)), { regenerate: true });
}));
