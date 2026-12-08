import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess } from '../../middleware/rbac.js';
import { getHouseholdId } from '../../utils/request.js';
import { LegacyService } from './legacy.service.js';
import { CHECKLISTS, FORGOTTEN_MONEY } from './guide.js';
import { familyPage } from './familyPage.js';

/**
 * /api/legacy: the "if something happens to me" family asset map.
 * Public: GET /open (a page for the family), POST /access (their code), GET /guide (free "find forgotten money" guide).
 * Everything else belongs to the signed-in owner and is private to them.
 */
export const legacyRouter = Router();

const wrap = (fn: (req: Request) => Promise<unknown>, status = 200) => async (req: Request, res: Response, next: NextFunction) => {
  try { const data = await fn(req); res.status(status).json({ success: true, data: data ?? null }); } catch (e) { next(e); }
};

legacyRouter.get('/open', (_req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'");
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(familyPage());
});
legacyRouter.post('/access', wrap(async (req) => LegacyService.access(req.body?.code)));
legacyRouter.get('/guide', wrap(async () => ({ forgottenMoney: FORGOTTEN_MONEY, checklists: CHECKLISTS })));

legacyRouter.use(authenticate, requireHouseholdAccess());
const ctx = (req: Request) => [getHouseholdId(req), req.user!.id] as const;

legacyRouter.get('/map', wrap((req) => LegacyService.map(...ctx(req))));
legacyRouter.get('/preview', wrap((req) => LegacyService.preview(...ctx(req))));
legacyRouter.get('/suggestions', wrap((req) => LegacyService.suggestions(...ctx(req))));
legacyRouter.post('/suggestions/import', wrap((req) => LegacyService.importSuggestions(...ctx(req), req.body || {})));
legacyRouter.post('/assets', wrap((req) => LegacyService.createAsset(...ctx(req), req.body || {}), 201));
legacyRouter.patch('/assets/:id', wrap((req) => LegacyService.updateAsset(String(req.params.id), ...ctx(req), req.body || {})));
legacyRouter.delete('/assets/:id', wrap((req) => LegacyService.deleteAsset(String(req.params.id), ...ctx(req))));
legacyRouter.post('/contacts', wrap((req) => LegacyService.addContact(...ctx(req), req.body || {}), 201));
legacyRouter.post('/contacts/:id/reset-code', wrap((req) => LegacyService.resetContactCode(String(req.params.id), ...ctx(req))));
legacyRouter.delete('/contacts/:id', wrap((req) => LegacyService.removeContact(String(req.params.id), ...ctx(req))));
legacyRouter.get('/switch', wrap((req) => LegacyService.getSwitch(...ctx(req))));
legacyRouter.put('/switch', wrap((req) => LegacyService.updateSwitch(...ctx(req), req.body || {})));
legacyRouter.post('/switch/check-in', wrap((req) => LegacyService.checkIn(...ctx(req))));
