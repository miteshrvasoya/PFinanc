import { Router } from 'express';
import { z } from 'zod';
import { HouseholdsController } from './households.controller.js';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSION_KEYS } from './permissions.js';

const router = Router();

const updateHouseholdSchema = z.object({
  name: z.string().min(2).optional(),
  default_currency: z.string().length(3).optional(),
});

const permissionsSchema = z.object(Object.fromEntries(PERMISSION_KEYS.map((k) => [k, z.boolean().optional()]))).strict();

const addMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']),
  permissions: permissionsSchema.optional(),
});

const updateMemberSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']).optional(),
  permissions: permissionsSchema.optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
}).refine((v) => v.role || v.permissions || v.status, { message: 'Nothing to change' });

const transferSchema = z.object({ member_id: z.string().uuid() });

router.use(authenticate);

router.get('/:householdId', requireHouseholdAccess(), HouseholdsController.getHousehold);
router.patch('/:householdId', requireHouseholdAccess(['OWNER', 'ADMIN']), validate({ body: updateHouseholdSchema }), HouseholdsController.updateHousehold);
router.post('/:householdId/members', requireHouseholdAccess(['OWNER', 'ADMIN']), validate({ body: addMemberSchema }), HouseholdsController.addMember);
router.patch('/:householdId/members/:memberId', requireHouseholdAccess(['OWNER', 'ADMIN']), validate({ body: updateMemberSchema }), HouseholdsController.updateMember);
router.delete('/:householdId/members/:memberId', requireHouseholdAccess(['OWNER', 'ADMIN']), HouseholdsController.removeMember);
router.post('/:householdId/leave', requireHouseholdAccess(undefined, { allowViewerWrites: true }), HouseholdsController.leave);
router.post('/:householdId/transfer-ownership', requireHouseholdAccess(['OWNER']), validate({ body: transferSchema }), HouseholdsController.transferOwnership);

export const householdRoutes = router;
