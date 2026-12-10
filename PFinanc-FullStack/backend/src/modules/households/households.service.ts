import { QueryHelper } from '../../database/queryHelper.js';
import { logAudit } from '../../utils/audit.js';
import { cleanPermissions, effectivePermissions, Role } from './permissions.js';

const fail = (status: number, code: string, message: string): never => { throw Object.assign(new Error(message), { status, code }); };
const isPriv = (r?: string) => r === 'OWNER' || r === 'ADMIN';

export class HouseholdsService {
  static async getHousehold(householdId: string, userId?: string) {
    const household = await QueryHelper.queryOne(
      `SELECT id, name, default_currency, created_by, created_at, updated_at FROM households WHERE id = $1`,
      [householdId]
    );

    if (!household) {
      const error: any = new Error('Household not found');
      error.status = 404;
      error.code = 'HOUSEHOLD_NOT_FOUND';
      throw error;
    }

    const members = await QueryHelper.query(
      `SELECT hm.id, hm.user_id, hm.role, hm.status, hm.joined_at, hm.permissions, u.name, u.email, u.avatar_url
       FROM household_members hm
       JOIN users u ON u.id = hm.user_id
       WHERE hm.household_id = $1
       ORDER BY hm.created_at ASC`,
      [householdId]
    );

    const withPerms = (members as any[]).map((m) => ({ ...m, effective_permissions: effectivePermissions(m.role, m.permissions) }));
    const me = userId ? withPerms.find((m) => m.user_id === userId && m.status === 'ACTIVE') : undefined;
    return { ...household, members: withPerms, my_role: me?.role ?? null, my_permissions: me?.effective_permissions ?? null };
  }

  static async updateHousehold(householdId: string, userId: string, data: { name?: string; default_currency?: string }) {
    const oldHousehold = await QueryHelper.queryOne(`SELECT * FROM households WHERE id = $1`, [householdId]);
    const updated = await QueryHelper.update('households', householdId, data);
    if (!updated) {
      const error: any = new Error('Household not found');
      error.status = 404;
      error.code = 'HOUSEHOLD_NOT_FOUND';
      throw error;
    }
    await logAudit(householdId, userId, 'HOUSEHOLD', householdId, 'UPDATE', oldHousehold, updated);
    return updated;
  }

  static async addMember(householdId: string, currentUserId: string, data: { email: string; role: 'ADMIN' | 'MEMBER' | 'VIEWER'; permissions?: unknown }) {
    const targetUser = await QueryHelper.queryOne(`SELECT id, name, email FROM users WHERE email = $1`, [data.email.toLowerCase()]);
    if (!targetUser) {
      const error: any = new Error('User with this email not found. User must register first.');
      error.status = 404;
      error.code = 'USER_NOT_FOUND';
      throw error;
    }

    const existingMember = await QueryHelper.queryOne(
      `SELECT id FROM household_members WHERE household_id = $1 AND user_id = $2`,
      [householdId, targetUser.id]
    );

    if (existingMember) {
      const error: any = new Error('User is already a member of this household');
      error.status = 400;
      error.code = 'MEMBER_ALREADY_EXISTS';
      throw error;
    }

    const member = await QueryHelper.insert('household_members', {
      household_id: householdId,
      user_id: targetUser.id,
      role: data.role,
      status: 'ACTIVE',
      permissions: JSON.stringify(cleanPermissions(data.permissions)),
    });

    await logAudit(householdId, currentUserId, 'HOUSEHOLD_MEMBER', member.id, 'CREATE', null, member);
    return { ...member, user: targetUser };
  }

  /** Loads a member of this household and checks the actor is allowed to manage them. Nobody manages the owner or themselves here. */
  private static async managedMember(householdId: string, actorId: string, memberId: string, actorRole: string) {
    const target = await QueryHelper.queryOne<any>(`SELECT * FROM household_members WHERE id = $1 AND household_id = $2`, [memberId, householdId]);
    if (!target) fail(404, 'MEMBER_NOT_FOUND', 'Household member not found');
    if (target.role === 'OWNER') fail(400, 'CANNOT_MODIFY_OWNER', 'The household owner cannot be changed. Transfer ownership first.');
    if (target.user_id === actorId) fail(400, 'CANNOT_MODIFY_SELF', 'You cannot change your own access. Ask the owner, or use Leave.');
    if (actorRole === 'ADMIN' && target.role === 'ADMIN') fail(403, 'INSUFFICIENT_PERMISSIONS', 'Only the owner can manage another admin.');
    return target;
  }

  /** Change a member's role (owner only), their switches or whether they are suspended (owner or admin). */
  static async updateMember(
    householdId: string, actorId: string, actorRole: string, memberId: string,
    data: { role?: 'ADMIN' | 'MEMBER' | 'VIEWER'; permissions?: unknown; status?: 'ACTIVE' | 'SUSPENDED' }
  ) {
    const target = await this.managedMember(householdId, actorId, memberId, actorRole);
    const patch: Record<string, any> = {};
    if (data.role && data.role !== target.role) {
      if (actorRole !== 'OWNER') fail(403, 'INSUFFICIENT_PERMISSIONS', 'Only the owner can change roles.');
      patch.role = data.role;
    }
    if (data.permissions !== undefined) patch.permissions = JSON.stringify({ ...(target.permissions || {}), ...cleanPermissions(data.permissions) });
    if (data.status && data.status !== target.status) {
      if (target.status === 'INVITED') fail(400, 'INVALID_STATUS', 'This person has not joined yet.');
      patch.status = data.status;
    }
    if (!Object.keys(patch).length) return { ...target, effective_permissions: effectivePermissions(target.role, target.permissions) };
    const updated: any = await QueryHelper.update('household_members', memberId, patch, 'household_id = $1', [householdId]);
    await logAudit(householdId, actorId, 'HOUSEHOLD_MEMBER', memberId, 'UPDATE', target, updated);
    return { ...updated, effective_permissions: effectivePermissions(updated.role, updated.permissions) };
  }

  /** Kept for the existing PATCH route and clients that only send a role. */
  static async updateMemberRole(householdId: string, currentUserId: string, memberId: string, role: 'ADMIN' | 'MEMBER' | 'VIEWER') {
    return this.updateMember(householdId, currentUserId, 'OWNER', memberId, { role });
  }

  /** Takes someone out of the household. Their own accounts and history stay as they were. They can be invited again later. */
  static async removeMember(householdId: string, actorId: string, actorRole: string, memberId: string) {
    const target = await this.managedMember(householdId, actorId, memberId, actorRole);
    await QueryHelper.query(`DELETE FROM household_members WHERE id = $1 AND household_id = $2`, [memberId, householdId]);
    await logAudit(householdId, actorId, 'HOUSEHOLD_MEMBER', memberId, 'DELETE', target, null);
    return { removed: true };
  }

  /** A member leaves on their own. The owner cannot leave without handing the household over. */
  static async leave(householdId: string, userId: string) {
    const me = await QueryHelper.queryOne<any>(`SELECT * FROM household_members WHERE household_id = $1 AND user_id = $2`, [householdId, userId]);
    if (!me) fail(404, 'MEMBER_NOT_FOUND', 'You are not a member of this household');
    if (me.role === 'OWNER') fail(400, 'OWNER_CANNOT_LEAVE', 'Transfer ownership to someone else before you leave.');
    await QueryHelper.query(`DELETE FROM household_members WHERE id = $1`, [me.id]);
    await logAudit(householdId, userId, 'HOUSEHOLD_MEMBER', me.id, 'DELETE', me, null);
    return { left: true };
  }

  /** The owner hands the household to another active member and becomes an admin. */
  static async transferOwnership(householdId: string, ownerId: string, memberId: string) {
    return QueryHelper.transaction(async (client) => {
      const target = await QueryHelper.queryOne<any>(`SELECT * FROM household_members WHERE id = $1 AND household_id = $2 FOR UPDATE`, [memberId, householdId], client);
      if (!target || target.status !== 'ACTIVE') return fail(404, 'MEMBER_NOT_FOUND', 'Choose an active member of this household.');
      if (target.user_id === ownerId) return fail(400, 'CANNOT_MODIFY_SELF', 'You are already the owner.');
      const owner = await QueryHelper.queryOne<any>(`SELECT * FROM household_members WHERE household_id = $1 AND user_id = $2 AND role = 'OWNER' FOR UPDATE`, [householdId, ownerId], client);
      if (!owner) return fail(403, 'INSUFFICIENT_PERMISSIONS', 'Only the owner can hand over the household.');
      await QueryHelper.update('household_members', owner.id, { role: 'ADMIN' }, '', [], client);
      await QueryHelper.update('household_members', target.id, { role: 'OWNER', permissions: JSON.stringify({}) }, '', [], client);
      await logAudit(householdId, ownerId, 'HOUSEHOLD_MEMBER', target.id, 'UPDATE', { role: target.role }, { role: 'OWNER', previous_owner: ownerId }, client);
      return { newOwnerMemberId: target.id, previousOwnerRole: 'ADMIN' };
    });
  }
}
