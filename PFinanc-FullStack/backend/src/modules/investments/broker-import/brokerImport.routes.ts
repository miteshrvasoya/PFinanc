import { NextFunction, Request, Response, Router } from 'express';
import { requirePermission } from '../../../middleware/rbac.js';
import { getHouseholdId } from '../../../utils/request.js';
import { BrokerImportService, ImportInput } from './brokerImport.service.js';
import { BrokerFileError } from './brokerFormats.js';

/** /api/investments/broker-import: bring in holdings or orders from a broker that has no live connection. */
export const brokerImportRouter = Router();

const toInput = (b: any): ImportInput => ({
  accountId: b?.investment_account_id || undefined,
  broker: typeof b?.broker === 'string' ? b.broker : undefined,
  assetType: b?.asset_type === 'MUTUAL_FUND' || b?.asset_type === 'STOCK' ? b.asset_type : undefined,
  content: typeof b?.content === 'string' ? b.content : undefined,
  fileBase64: typeof b?.file_base64 === 'string' ? b.file_base64 : undefined,
  filename: typeof b?.filename === 'string' ? b.filename : undefined,
  asOf: typeof b?.as_of === 'string' ? b.as_of : undefined,
  closeMissing: b?.close_missing === true,
  skip: Array.isArray(b?.skip) ? b.skip.slice(0, 5000) : [],
  symbols: b?.symbols && typeof b.symbols === 'object' ? b.symbols : undefined,
});

const fail = (res: Response, next: NextFunction, e: any) => {
  if (e instanceof BrokerFileError) return void res.status(400).json({ success: false, error: { code: e.code, message: e.message } });
  next(e);
};

brokerImportRouter.post('/preview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await BrokerImportService.preview(getHouseholdId(req), req.user!.id, toInput(req.body));
    res.json({ success: true, data });
  } catch (e) { fail(res, next, e); }
});

brokerImportRouter.post('/commit', requirePermission('add_transactions'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await BrokerImportService.commit(getHouseholdId(req), req.user!.id, toInput(req.body));
    res.status(201).json({ success: true, data });
  } catch (e) { fail(res, next, e); }
});
