import { Router } from 'express';
import { z } from 'zod';
import { InvitationsController } from './invitations.controller.js';
import { authenticate } from '../../middleware/auth.js';
import { requireHouseholdAccess } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSION_KEYS } from '../households/permissions.js';

const router = Router();

const createInvitationSchema = z.object({
  email: z.string().email(),
  name: z.string().optional(),
  role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']).optional(),
  permissions: z.object(Object.fromEntries(PERMISSION_KEYS.map((k) => [k, z.boolean().optional()]))).strict().optional(),
});

const acceptInvitationSchema = z.object({
  name: z.string().optional(),
  password: z.string().min(6),
});

// Public invitation inspection and acceptance routes
router.get('/public/:token', InvitationsController.getByToken);
router.post('/public/:token/accept', validate({ body: acceptInvitationSchema }), InvitationsController.accept);

// Protected household routes
router.use(authenticate);

// The list carries the join codes, so only owners and admins may read it.
router.get('/', requireHouseholdAccess(['OWNER', 'ADMIN']), InvitationsController.list);
router.post('/', requireHouseholdAccess(['OWNER', 'ADMIN']), validate({ body: createInvitationSchema }), InvitationsController.create);
router.post('/:id/revoke', requireHouseholdAccess(['OWNER', 'ADMIN']), InvitationsController.revoke);

export const invitationsRoutes = router;
