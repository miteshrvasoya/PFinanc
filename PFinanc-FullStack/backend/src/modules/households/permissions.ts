/**
 * Per-member switches that sit on top of the household role.
 * - OWNER and ADMIN always have everything.
 * - MEMBER and VIEWER start from the defaults below and the owner/admin can turn each one off (or, for a viewer, on where it makes sense).
 * - A VIEWER can never add transactions, whatever the switch says: the role is read-only.
 */
export const PERMISSION_KEYS = ['add_transactions', 'view_investments', 'use_ai'] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];
export type Permissions = Record<PermissionKey, boolean>;
export type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  add_transactions: 'Add and edit transactions',
  view_investments: 'See investments and portfolio',
  use_ai: 'Use the AI advisor and voice entry',
};

const ALL: Permissions = { add_transactions: true, view_investments: true, use_ai: true };

/** Keeps only known keys with true/false values. Throws a readable error for anything else. */
export function cleanPermissions(input: unknown): Partial<Permissions> {
  if (input == null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw Object.assign(new Error('permissions must be an object'), { status: 400, code: 'INVALID_PERMISSIONS' });
  const out: Partial<Permissions> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!(PERMISSION_KEYS as readonly string[]).includes(k)) throw Object.assign(new Error(`Unknown permission "${k}"`), { status: 400, code: 'INVALID_PERMISSIONS' });
    if (typeof v !== 'boolean') throw Object.assign(new Error(`Permission "${k}" must be true or false`), { status: 400, code: 'INVALID_PERMISSIONS' });
    out[k as PermissionKey] = v;
  }
  return out;
}

export function effectivePermissions(role: Role, stored?: Partial<Permissions> | null): Permissions {
  if (role === 'OWNER' || role === 'ADMIN') return { ...ALL };
  const merged: Permissions = { ...ALL, ...(stored || {}) };
  if (role === 'VIEWER') merged.add_transactions = false;
  return merged;
}
