import { Request, Response } from 'express';
import { getHouseholdId } from '../../utils/request.js';
import { AutomationService } from './automation.service.js';

const MAX_BATCH = 200;

/** Errors keep the `{ error }` shape the mobile app already reads, plus a machine code. */
function fail(res: Response, err: any) {
  const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  res.status(status).json({ error: err?.message || 'Something went wrong', code: err?.code });
}

export class AutomationController {

  static async syncCandidates(req: Request, res: Response) {
    try {
      const deviceId = String(req.headers['x-device-id'] || '').trim();
      if (!deviceId || deviceId.length > 200) return res.status(400).json({ error: 'Device ID required', code: 'DEVICE_ID_REQUIRED' });
      const { candidates } = req.body || {};
      if (!Array.isArray(candidates)) return res.status(400).json({ error: 'candidates must be an array', code: 'INVALID_BODY' });
      if (candidates.length > MAX_BATCH) return res.status(400).json({ error: `Send at most ${MAX_BATCH} messages per request`, code: 'BATCH_TOO_LARGE' });

      const results = await AutomationService.syncCandidates(getHouseholdId(req), req.user!.id, deviceId, candidates);
      res.json(results);
    } catch (err: any) {
      fail(res, err);
    }
  }

  static async getCandidates(req: Request, res: Response) {
    try {
      res.json(await AutomationService.getCandidates(getHouseholdId(req)));
    } catch (err: any) {
      fail(res, err);
    }
  }

  static async approveCandidate(req: Request, res: Response) {
    try {
      const transaction = await AutomationService.approveCandidate(String(req.params.id), getHouseholdId(req), req.user!.id, req.body);
      res.json({ success: true, transaction });
    } catch (err: any) {
      fail(res, err);
    }
  }

  static async rejectCandidate(req: Request, res: Response) {
    try {
      await AutomationService.rejectCandidate(String(req.params.id), getHouseholdId(req));
      res.json({ success: true });
    } catch (err: any) {
      fail(res, err);
    }
  }
}
