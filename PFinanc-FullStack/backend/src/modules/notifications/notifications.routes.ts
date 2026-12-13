import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { QueryHelper } from '../../database/queryHelper.js';

/**
 * /api/notifications: the app's notification list (AI check-ups, reports, signals). Per user.
 * Reads the same table the AI advisor writes to, in the shape the app's Notifications screen expects.
 */
export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

const wrap = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: (await fn(req)) ?? null }); } catch (e) { next(e); }
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (req: Request) => {
  const id = String(req.params.id);
  if (!UUID.test(id)) throw Object.assign(new Error('Notification not found.'), { status: 404, code: 'NOTIFICATION_NOT_FOUND' });
  return id;
};

/** Where tapping a notification should go. */
const LINK: Record<string, string> = {
  AI_REPORT_READY: 'advisor', AI_RUN_FAILED: 'advisor',
  REPORT_WEEKLY: 'reports', REPORT_MONTHLY: 'reports', SUBSCRIPTION_RENEWAL: 'subscriptions', DUE_REMINDER: 'calendar',
};

notificationsRouter.get('/', wrap(async (req) => {
  const rows = await QueryHelper.query<any>(
    // "analysis started" notices are only progress messages and are dropped once the run finishes.
    `SELECT id, type, title, body AS message, is_read, created_at FROM ai_advisor_notifications
     WHERE user_id = $1 AND type <> 'AI_RUN_STARTED' ORDER BY created_at DESC LIMIT 50`,
    [req.user!.id]
  );
  return rows.map((r) => ({ ...r, type: 'SYSTEM', link_type: LINK[r.type] ?? undefined }));
}));

notificationsRouter.post('/read-all', wrap(async (req) => {
  await QueryHelper.query(`UPDATE ai_advisor_notifications SET is_read = true, read_at = NOW() WHERE user_id = $1 AND is_read = false`, [req.user!.id]);
}));

notificationsRouter.put('/:id/read', wrap(async (req) => {
  const r = await QueryHelper.queryOne<{ id: string }>(`UPDATE ai_advisor_notifications SET is_read = true, read_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING id`, [idOf(req), req.user!.id]);
  if (!r) throw Object.assign(new Error('Notification not found.'), { status: 404, code: 'NOTIFICATION_NOT_FOUND' });
}));

notificationsRouter.delete('/:id', wrap(async (req) => {
  const r = await QueryHelper.queryOne<{ id: string }>(`DELETE FROM ai_advisor_notifications WHERE id = $1 AND user_id = $2 RETURNING id`, [idOf(req), req.user!.id]);
  if (!r) throw Object.assign(new Error('Notification not found.'), { status: 404, code: 'NOTIFICATION_NOT_FOUND' });
}));
