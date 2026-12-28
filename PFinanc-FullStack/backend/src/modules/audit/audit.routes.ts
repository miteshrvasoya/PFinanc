import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { isPrivilegedRole, requireHouseholdAccess } from '../../middleware/rbac.js';
import { getHouseholdId } from '../../utils/request.js';
import { QueryHelper } from '../../database/queryHelper.js';

/** /api/audit: who changed what. Owners and admins see the whole household; everyone else sees only their own changes. */
export const auditRouter = Router();
auditRouter.use(authenticate, requireHouseholdAccess());

const ACTIONS = ['CREATE', 'UPDATE', 'DELETE', 'CONFIRM', 'REJECT', 'VOID', 'IMPORT', 'TRANSFER'];

/** A short human label from whatever the change recorded (a name, a title, or an amount). Passwords and secrets never appear. */
export function summarise(entity: string, oldV: any, newV: any): string {
  const v = newV || oldV || {};
  const name = v.name || v.title || v.merchant_name || v.description || v.insurer || v.symbol || '';
  const amount = v.amount ?? v.target_amount ?? v.premium_amount ?? null;
  const parts = [String(name).slice(0, 80), amount != null && Number.isFinite(Number(amount)) ? `₹${Number(amount).toLocaleString('en-IN')}` : ''].filter(Boolean);
  return parts.join(' • ') || entity.toLowerCase().replace(/_/g, ' ');
}

auditRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const householdId = getHouseholdId(req);
    const role = req.householdMembership!.role as string;
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '30'), 10) || 30));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    const params: any[] = [householdId];
    const where = ['a.household_id = $1'];
    if (!isPrivilegedRole(role)) { params.push(req.user!.id); where.push(`a.user_id = $${params.length}`); }
    const action = String(req.query.action || '').toUpperCase();
    if (ACTIONS.includes(action)) { params.push(action); where.push(`a.action = $${params.length}`); }
    const entity = String(req.query.entity || '').toUpperCase().replace(/[^A-Z_]/g, '');
    if (entity) { params.push(entity); where.push(`UPPER(a.entity_type) = $${params.length}`); }
    params.push(limit + 1, offset);
    const rows = await QueryHelper.query<any>(
      `SELECT a.id, a.entity_type, a.action, a.old_values, a.new_values, a.created_at, u.name AS user_name
         FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const items = rows.slice(0, limit).map((r) => ({
      id: r.id, entity: r.entity_type, action: r.action, by: r.user_name || 'Someone', at: r.created_at,
      summary: summarise(r.entity_type, r.old_values, r.new_values),
    }));
    res.json({ success: true, data: { items, hasMore: rows.length > limit, scope: isPrivilegedRole(role) ? 'household' : 'mine' } });
  } catch (e) { next(e); }
});
