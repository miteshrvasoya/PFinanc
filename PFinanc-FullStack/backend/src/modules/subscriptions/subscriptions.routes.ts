import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess } from '../../middleware/rbac.js';
import { getHouseholdId } from '../../utils/request.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** /api/subscriptions: subscriptions and autopays (UPI mandates, card autopay), found automatically or added by hand, with leak warnings. */
export const subscriptionsRouter = Router();
subscriptionsRouter.use(authenticate, requireHouseholdAccess());

const wrap = (fn: (req: Request) => Promise<unknown>, status = 200) => async (req: Request, res: Response, next: NextFunction) => {
  try { const data = await fn(req); res.status(status).json({ success: true, data: data ?? null }); } catch (e) { next(e); }
};
const ctx = (req: Request) => [getHouseholdId(req), req.user!.id] as const;

subscriptionsRouter.get('/', wrap((req) => SubscriptionsService.overview(...ctx(req))));
subscriptionsRouter.post('/', wrap((req) => SubscriptionsService.create(...ctx(req), req.body || {}), 201));
subscriptionsRouter.post('/dismiss', wrap((req) => SubscriptionsService.dismissSuggestion(...ctx(req), req.body || {})));
subscriptionsRouter.patch('/:id', wrap((req) => SubscriptionsService.update(String(req.params.id), ...ctx(req), req.body || {})));
subscriptionsRouter.delete('/:id', wrap((req) => SubscriptionsService.remove(String(req.params.id), ...ctx(req))));
