import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess, requirePermission } from '../../middleware/rbac.js';
import { getHouseholdId } from '../../utils/request.js';
import { VoiceError } from '../voice/voice.service.js';
import { ReceiptsService } from './receipts.service.js';

/** /api/receipts: turns a receipt photo into a draft expense. Does not save anything. */
export const receiptsRouter = Router();
receiptsRouter.use(authenticate, requireHouseholdAccess(), requirePermission('use_ai'));

receiptsRouter.post('/parse', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { image_base64, mime } = req.body || {};
    const data = await ReceiptsService.parse(getHouseholdId(req), { imageBase64: image_base64, mime });
    res.json({ success: true, data });
  } catch (e) {
    if (e instanceof VoiceError) return void res.status(e.status).json({ success: false, error: { code: e.code, message: e.message } });
    next(e);
  }
});
