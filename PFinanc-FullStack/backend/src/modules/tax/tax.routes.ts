import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess } from '../../middleware/rbac.js';
import { effectivePermissions } from '../households/permissions.js';
import { getHouseholdId } from '../../utils/request.js';
import { toLocalDateString } from '../../utils/date.js';
import { TaxService } from './tax.service.js';
import { parseFy } from './fy.js';

export const taxRouter = Router();
taxRouter.use(authenticate, requireHouseholdAccess());

const can = (req: Request) => effectivePermissions(req.householdMembership!.role as any, req.householdMembership!.permissions as any).view_investments;
const guard = (req: Request, res: Response) => {
  if (can(req)) return true;
  res.status(403).json({ success: false, error: { code: 'PERMISSION_OFF', message: 'The household owner has turned this off for you.', permission: 'view_investments' } });
  return false;
};
const fyOf = (req: Request) => parseFy(req.query.fy, toLocalDateString());
const ctx = (req: Request) => [getHouseholdId(req), req.user!.id, req.householdMembership!.role] as const;

/** /api/tax/capital-gains?fy=2025[&format=csv]: realised gains for a financial year, matched first in, first out. */
taxRouter.get('/capital-gains', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!guard(req, res)) return;
    const data = await TaxService.capitalGains(...ctx(req), fyOf(req));
    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="capital-gains-${data.fy}-${data.fy + 1}.csv"`);
      res.send(TaxService.toCsv(data.rows));
      return;
    }
    res.json({ success: true, data });
  } catch (e) { next(e); }
});

/** /api/tax/harvest: unrealised gains and ways to use this year's exemption. */
taxRouter.get('/harvest', async (req: Request, res: Response, next: NextFunction) => {
  try { if (!guard(req, res)) return; res.json({ success: true, data: await TaxService.harvest(...ctx(req), fyOf(req)) }); } catch (e) { next(e); }
});

/** /api/tax/planner: old and new regime side by side, deduction room and advance tax. */
taxRouter.get('/planner', async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await TaxService.planner(...ctx(req), fyOf(req), can(req)) }); } catch (e) { next(e); }
});

taxRouter.put('/profile', async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await TaxService.saveProfile(getHouseholdId(req), req.user!.id, fyOf(req), req.body || {}) }); } catch (e) { next(e); }
});
