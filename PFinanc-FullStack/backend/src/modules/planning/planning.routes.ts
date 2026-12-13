import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess } from '../../middleware/rbac.js';
import { getHouseholdId } from '../../utils/request.js';
import { InsuranceService } from './insurance.service.js';
import { GoalsService } from './goals.service.js';
import { CardsService } from './cards.service.js';
import { CalendarService } from './calendar.service.js';
import { HealthService } from './health.service.js';

const wrap = (fn: (req: Request) => Promise<unknown>, status = 200) => async (req: Request, res: Response, next: NextFunction) => {
  try { res.status(status).json({ success: true, data: (await fn(req)) ?? null }); } catch (e) { next(e); }
};
const hh = (req: Request) => getHouseholdId(req);
const me = (req: Request) => req.user!.id;
const id = (req: Request) => String(req.params.id);
const make = () => { const r = Router(); r.use(authenticate, requireHouseholdAccess()); return r; };

/** /api/insurance: policies, premiums, cover. */
export const insuranceRouter = make();
insuranceRouter.get('/', wrap((r) => InsuranceService.list(hh(r))));
insuranceRouter.post('/', wrap((r) => InsuranceService.create(hh(r), me(r), r.body || {}), 201));
insuranceRouter.patch('/:id', wrap((r) => InsuranceService.update(id(r), hh(r), me(r), r.body || {})));
insuranceRouter.post('/:id/paid', wrap((r) => InsuranceService.markPaid(id(r), hh(r), me(r))));
insuranceRouter.delete('/:id', wrap((r) => InsuranceService.remove(id(r), hh(r), me(r))));

/** /api/goals: savings goals and what has been put towards them. */
export const goalsRouter = make();
goalsRouter.get('/', wrap((r) => GoalsService.list(hh(r))));
goalsRouter.post('/', wrap((r) => GoalsService.create(hh(r), me(r), r.body || {}), 201));
goalsRouter.patch('/:id', wrap((r) => GoalsService.update(id(r), hh(r), me(r), r.body || {})));
goalsRouter.delete('/:id', wrap((r) => GoalsService.remove(id(r), hh(r), me(r))));
goalsRouter.get('/:id/contributions', wrap((r) => GoalsService.contributions(id(r), hh(r))));
goalsRouter.post('/:id/contributions', wrap((r) => GoalsService.contribute(id(r), hh(r), me(r), r.body || {}), 201));
goalsRouter.delete('/:id/contributions/:cid', wrap((r) => GoalsService.removeContribution(id(r), String(r.params.cid), hh(r))));

/** /api/cards: credit cards with limit, outstanding, utilization and due dates. */
export const cardsRouter = make();
cardsRouter.get('/', wrap((r) => CardsService.list(hh(r), me(r))));
cardsRouter.put('/:accountId', wrap((r) => CardsService.save(hh(r), me(r), String(r.params.accountId), r.body || {})));

/** /api/calendar: every payment and receipt coming up. Reading it also files due reminders. */
export const calendarRouter = make();
calendarRouter.get('/', wrap(async (r) => {
  const role = r.householdMembership!.role;
  const data = await CalendarService.upcoming(hh(r), me(r), role, Number(r.query.days) || 30);
  await CalendarService.fileReminders(hh(r), me(r), role).catch((e) => console.warn('[calendar] reminders failed:', (e as Error).message));
  return data;
}));

/** /api/health-score: how healthy the household's money habits look. */
export const healthRouter = make();
healthRouter.get('/', wrap((r) => HealthService.score(hh(r), me(r))));
