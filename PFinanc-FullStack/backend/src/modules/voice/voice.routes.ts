import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess, requirePermission } from '../../middleware/rbac.js';
import { getHouseholdId } from '../../utils/request.js';
import { VoiceService, VoiceError } from './voice.service.js';

/** /api/voice: turns a recording or a typed sentence into a draft transaction. Does not save anything. */
export const voiceRouter = Router();
voiceRouter.use(authenticate, requireHouseholdAccess(), requirePermission('use_ai'));

voiceRouter.post('/parse', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { audio_base64, format, text } = req.body || {};
    const data = await VoiceService.parse(getHouseholdId(req), { audioBase64: audio_base64, format, text });
    res.json({ success: true, data });
  } catch (e) {
    if (e instanceof VoiceError) return void res.status(e.status).json({ success: false, error: { code: e.code, message: e.message } });
    next(e);
  }
});
