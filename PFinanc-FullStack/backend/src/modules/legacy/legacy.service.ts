import crypto from 'crypto';
import { QueryHelper } from '../../database/queryHelper.js';
import { assertAccountInHousehold } from '../../middleware/rbac.js';
import { toLocalDateString } from '../../utils/date.js';
import { ASSET_KINDS, AssetKind, CHECKLISTS, FORGOTTEN_MONEY, SEVERITY_RANK, assetGaps } from './guide.js';

const bad = (code: string, message: string, status = 400) => Object.assign(new Error(message), { status, code });
const NOMINEE = ['NOMINATED', 'NONE', 'UNKNOWN'];
const CHECK_IN = [30, 60, 90, 180, 365];
const GRACE = [7, 14, 30];
const DAY = 86_400_000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so a code read out loud or from paper is not misread

// ── the switch (pure) ────────────────────────────────────────────────────────
export type SwitchState = 'OFF' | 'ACTIVE' | 'WARNING' | 'RELEASED';
export interface SwitchLike { enabled: boolean; lastCheckIn: Date | string; checkInDays: number; graceDays: number }

/** OFF → ACTIVE (checked in recently) → WARNING (a check-in is overdue, family not yet allowed in) → RELEASED (family may open the map). Derived from time alone, so no scheduler is needed. */
export function switchState(sw: SwitchLike, now: Date): { state: SwitchState; dueAt: Date; releaseAt: Date } {
  const last = new Date(sw.lastCheckIn).getTime();
  const dueAt = new Date(last + sw.checkInDays * DAY);
  const releaseAt = new Date(dueAt.getTime() + sw.graceDays * DAY);
  if (!sw.enabled) return { state: 'OFF', dueAt, releaseAt };
  if (now < dueAt) return { state: 'ACTIVE', dueAt, releaseAt };
  if (now < releaseAt) return { state: 'WARNING', dueAt, releaseAt };
  return { state: 'RELEASED', dueAt, releaseAt };
}

export const last4 = (v: unknown): string | null => {
  const s = String(v ?? '').replace(/[^A-Za-z0-9]/g, '');
  return s ? s.slice(-4).toUpperCase() : null;
};

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const randomCode = (n: number) => Array.from({ length: n }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
const sameHash = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** "pf-abcd2345-xxxx xxxx xxxx" in any case, with spaces or dashes in odd places, still parses. */
export function parseCode(raw: unknown): { id: string; secret: string } | null {
  const s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = /^PF([A-Z2-9]{8})([A-Z2-9]{12})$/.exec(s);
  return m ? { id: m[1], secret: m[2] } : null;
}
const formatCode = (id: string, secret: string) => `PF-${id}-${secret.slice(0, 4)}-${secret.slice(4, 8)}-${secret.slice(8, 12)}`;

interface AssetRow {
  id: string; kind: AssetKind; institution: string; title: string; ref_last4: string | null; approx_value: number | null;
  nominee_status: 'NOMINATED' | 'NONE' | 'UNKNOWN'; nominee_name: string | null; nominee_relation: string | null; nominee_updated_on: string | null;
  joint_holder: string | null; documents_location: string | null; notes: string | null; account_id: string | null; loan_id: string | null;
}
const ASSET_COLS = `id, kind, institution, title, ref_last4, approx_value::float AS approx_value, nominee_status, nominee_name, nominee_relation,
  to_char(nominee_updated_on, 'YYYY-MM-DD') AS nominee_updated_on, joint_holder, documents_location, notes, account_id, loan_id`;

const KIND_FOR_ACCOUNT: Record<string, AssetKind> = { BANK: 'BANK_ACCOUNT', FD: 'FIXED_DEPOSIT', BROKERAGE: 'DEMAT', MUTUAL_FUND: 'MUTUAL_FUND', EPF: 'EPF', PPF: 'PPF', NPS: 'NPS', CREDIT_CARD: 'CREDIT_CARD' };

export class LegacyService {
  // ── assets ──────────────────────────────────────────────────────────────────
  private static cleanAsset(input: any, partial = false) {
    const out: Record<string, unknown> = {};
    const text = (v: unknown, max: number) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max); return t || null; };
    if (!partial || input.kind !== undefined) {
      if (!ASSET_KINDS.includes(input.kind)) throw bad('INVALID_KIND', `Type must be one of ${ASSET_KINDS.join(', ')}.`);
      out.kind = input.kind;
    }
    if (!partial || input.institution !== undefined) {
      const v = text(input.institution, 120);
      if (!v) throw bad('INSTITUTION_REQUIRED', 'Enter the bank, insurer or company.');
      out.institution = v;
    }
    if (!partial || input.title !== undefined) {
      const v = text(input.title, 160) ?? (partial ? null : text(input.institution, 160));
      if (!v) throw bad('TITLE_REQUIRED', 'Give it a short name.');
      out.title = v;
    }
    if (input.refLast4 !== undefined) out.ref_last4 = last4(input.refLast4); // only the last 4 are ever kept
    if (input.approxValue !== undefined) {
      if (input.approxValue === null || input.approxValue === '') out.approx_value = null;
      else { const n = Number(input.approxValue); if (!Number.isFinite(n) || n < 0 || n > 1e12) throw bad('INVALID_VALUE', 'Enter the approximate value as a number, or leave it empty.'); out.approx_value = Math.round(n * 100) / 100; }
    }
    if (input.nomineeStatus !== undefined) {
      if (!NOMINEE.includes(input.nomineeStatus)) throw bad('INVALID_NOMINEE_STATUS', `Nominee must be one of ${NOMINEE.join(', ')}.`);
      out.nominee_status = input.nomineeStatus;
    }
    if (input.nomineeName !== undefined) out.nominee_name = text(input.nomineeName, 120);
    if (input.nomineeRelation !== undefined) out.nominee_relation = text(input.nomineeRelation, 60);
    if (input.nomineeUpdatedOn !== undefined) {
      const v = input.nomineeUpdatedOn;
      if (v === null || v === '') out.nominee_updated_on = null;
      else if (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(String(v)))) out.nominee_updated_on = String(v);
      else throw bad('INVALID_DATE', 'Use the date format 2021-06-30.');
    }
    if (input.jointHolder !== undefined) out.joint_holder = text(input.jointHolder, 120);
    if (input.documentsLocation !== undefined) out.documents_location = text(input.documentsLocation, 300);
    if (input.notes !== undefined) out.notes = input.notes ? String(input.notes).slice(0, 2000) : null;
    return out;
  }

  private static decorate(a: AssetRow, today: string) {
    const gaps = assetGaps(a, today).sort((x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity]);
    return { ...a, gaps };
  }

  static async createAsset(householdId: string, userId: string, input: any) {
    const f = this.cleanAsset(input);
    if (input.accountId) await assertAccountInHousehold(input.accountId, householdId);
    const cols = { ...f, account_id: input.accountId || null };
    const keys = Object.keys(cols);
    const row = await QueryHelper.queryOne<{ id: string }>(
      `INSERT INTO legacy_assets (household_id, user_id, ${keys.join(', ')}) VALUES ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
      [householdId, userId, ...Object.values(cols)]
    );
    return { id: row!.id };
  }

  private static async ownedAsset(id: string, householdId: string, userId: string) {
    const r = await QueryHelper.queryOne<{ id: string }>(`SELECT id FROM legacy_assets WHERE id = $1 AND household_id = $2 AND user_id = $3`, [id, householdId, userId]);
    if (!r) throw bad('ASSET_NOT_FOUND', 'That entry was not found.', 404);
  }

  static async updateAsset(id: string, householdId: string, userId: string, input: any) {
    await this.ownedAsset(id, householdId, userId);
    const f = this.cleanAsset(input, true);
    const keys = Object.keys(f);
    if (!keys.length) throw bad('NOTHING_TO_UPDATE', 'Nothing to change.');
    await QueryHelper.query(`UPDATE legacy_assets SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`, [id, ...Object.values(f)]);
    return { id };
  }

  static async deleteAsset(id: string, householdId: string, userId: string) {
    await this.ownedAsset(id, householdId, userId);
    await QueryHelper.query(`DELETE FROM legacy_assets WHERE id = $1`, [id]);
  }

  /** PFinanc accounts and loans that are not on the map yet, ready to add in one tap. */
  static async suggestions(householdId: string, userId: string) {
    const accounts = await QueryHelper.query<any>(
      `SELECT a.id, a.name, a.account_type, a.institution_name, a.account_number_masked FROM accounts a
       WHERE a.household_id = $1 AND a.owner_user_id = $2 AND COALESCE(a.is_active, true) = true AND a.account_type <> 'CASH' AND a.account_type <> 'WALLET'
         AND NOT EXISTS (SELECT 1 FROM legacy_assets l WHERE l.account_id = a.id AND l.user_id = $2) ORDER BY a.name`,
      [householdId, userId]
    );
    const loans = await QueryHelper.query<any>(
      `SELECT l.id, l.name, l.counterparty FROM loans l
       WHERE l.household_id = $1 AND l.status = 'ACTIVE' AND l.loan_type = 'BORROWED_FROM_BANK'
         AND NOT EXISTS (SELECT 1 FROM legacy_assets x WHERE x.loan_id = l.id AND x.user_id = $2) ORDER BY l.name`,
      [householdId, userId]
    );
    return {
      accounts: accounts.map((a) => ({ id: a.id, name: a.name, institution: a.institution_name || a.name, kind: KIND_FOR_ACCOUNT[a.account_type] ?? 'OTHER', refLast4: last4(a.account_number_masked) })),
      loans: loans.map((l) => ({ id: l.id, name: l.name, institution: l.counterparty || l.name })),
    };
  }

  static async importSuggestions(householdId: string, userId: string, input: { accountIds?: string[]; loanIds?: string[] }) {
    const s = await this.suggestions(householdId, userId);
    const wantA = new Set(input.accountIds ?? []);
    const wantL = new Set(input.loanIds ?? []);
    let added = 0;
    for (const a of s.accounts.filter((x) => wantA.has(x.id))) {
      await this.createAsset(householdId, userId, { kind: a.kind, institution: a.institution, title: a.name, refLast4: a.refLast4, accountId: a.id });
      added++;
    }
    for (const l of s.loans.filter((x) => wantL.has(x.id))) {
      await QueryHelper.query(
        `INSERT INTO legacy_assets (household_id, user_id, kind, institution, title, loan_id, nominee_status) VALUES ($1,$2,'LOAN',$3,$4,$5,'UNKNOWN')`,
        [householdId, userId, String(l.institution).slice(0, 120), String(l.name).slice(0, 160), l.id]
      );
      added++;
    }
    return { added };
  }

  // ── people ──────────────────────────────────────────────────────────────────
  private static async newCode() {
    for (let i = 0; i < 5; i++) {
      const id = randomCode(8);
      const clash = await QueryHelper.queryOne(`SELECT 1 FROM legacy_contacts WHERE code_id = $1`, [id]);
      if (!clash) return { id, secret: randomCode(12) };
    }
    throw bad('CODE_FAILED', 'Could not create an access code. Try again.', 500);
  }

  /** The access code is returned once, here. Only a hash of its secret part is kept. */
  static async addContact(householdId: string, userId: string, input: any) {
    const name = String(input.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) throw bad('NAME_REQUIRED', 'Enter the person\'s name.');
    const count = await QueryHelper.queryOne<{ n: number }>(`SELECT COUNT(*)::int AS n FROM legacy_contacts WHERE user_id = $1 AND household_id = $2`, [userId, householdId]);
    if ((count?.n ?? 0) >= 6) throw bad('TOO_MANY_CONTACTS', 'You can name up to 6 people.');
    const { id, secret } = await this.newCode();
    const row = await QueryHelper.queryOne<{ id: string }>(
      `INSERT INTO legacy_contacts (household_id, user_id, name, relation, phone, email, code_id, code_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [householdId, userId, name, String(input.relation ?? '').trim().slice(0, 60) || null, String(input.phone ?? '').trim().slice(0, 30) || null, String(input.email ?? '').trim().slice(0, 160) || null, id, sha(secret)]
    );
    return { id: row!.id, accessCode: formatCode(id, secret) };
  }

  private static async ownedContact(id: string, householdId: string, userId: string) {
    const c = await QueryHelper.queryOne<{ id: string }>(`SELECT id FROM legacy_contacts WHERE id = $1 AND household_id = $2 AND user_id = $3`, [id, householdId, userId]);
    if (!c) throw bad('CONTACT_NOT_FOUND', 'That person was not found.', 404);
  }

  static async resetContactCode(id: string, householdId: string, userId: string) {
    await this.ownedContact(id, householdId, userId);
    const { id: codeId, secret } = await this.newCode();
    await QueryHelper.query(`UPDATE legacy_contacts SET code_id = $2, code_hash = $3, failed_attempts = 0, locked_until = NULL WHERE id = $1`, [id, codeId, sha(secret)]);
    return { id, accessCode: formatCode(codeId, secret) };
  }

  static async removeContact(id: string, householdId: string, userId: string) {
    await this.ownedContact(id, householdId, userId);
    await QueryHelper.query(`DELETE FROM legacy_contacts WHERE id = $1`, [id]);
    // With nobody left to receive it, the switch is switched off rather than left armed with no recipient.
    const left = await QueryHelper.queryOne<{ n: number }>(`SELECT COUNT(*)::int AS n FROM legacy_contacts WHERE user_id = $1`, [userId]);
    if ((left?.n ?? 0) === 0) await QueryHelper.query(`UPDATE legacy_switch SET enabled = false, released_at = NULL, updated_at = NOW() WHERE user_id = $1`, [userId]);
  }

  // ── switch ──────────────────────────────────────────────────────────────────
  private static async switchRow(householdId: string, userId: string) {
    await QueryHelper.query(`INSERT INTO legacy_switch (user_id, household_id) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING`, [userId, householdId]);
    return QueryHelper.queryOne<any>(`SELECT enabled, check_in_days, grace_days, last_check_in, released_at, message FROM legacy_switch WHERE user_id = $1`, [userId]);
  }

  static async getSwitch(householdId: string, userId: string, now = new Date()) {
    const r = await this.switchRow(householdId, userId);
    const sw = { enabled: r.enabled, lastCheckIn: r.last_check_in, checkInDays: r.check_in_days, graceDays: r.grace_days };
    const s = switchState(sw, now);
    if (s.state === 'RELEASED' && !r.released_at) await QueryHelper.query(`UPDATE legacy_switch SET released_at = $2 WHERE user_id = $1`, [userId, now]);
    return {
      enabled: r.enabled, checkInDays: r.check_in_days, graceDays: r.grace_days, lastCheckIn: new Date(r.last_check_in).toISOString(),
      state: s.state, checkInDueAt: s.dueAt.toISOString(), releaseAt: s.releaseAt.toISOString(), releasedAt: r.released_at ? new Date(r.released_at).toISOString() : null,
      message: r.message ?? '',
    };
  }

  static async updateSwitch(householdId: string, userId: string, input: any) {
    await this.switchRow(householdId, userId);
    const sets: string[] = []; const vals: unknown[] = [];
    const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length + 1}`); };
    if (input.checkInDays !== undefined) { if (!CHECK_IN.includes(Number(input.checkInDays))) throw bad('INVALID_INTERVAL', `Check-in interval must be one of ${CHECK_IN.join(', ')} days.`); add('check_in_days', Number(input.checkInDays)); }
    if (input.graceDays !== undefined) { if (!GRACE.includes(Number(input.graceDays))) throw bad('INVALID_GRACE', `Grace period must be one of ${GRACE.join(', ')} days.`); add('grace_days', Number(input.graceDays)); }
    if (input.message !== undefined) add('message', input.message ? String(input.message).slice(0, 3000) : null);
    if (input.enabled !== undefined) {
      if (input.enabled) {
        const n = await QueryHelper.queryOne<{ n: number }>(`SELECT COUNT(*)::int AS n FROM legacy_contacts WHERE user_id = $1 AND household_id = $2`, [userId, householdId]);
        if (!n || n.n === 0) throw bad('NO_CONTACTS', 'Add at least one trusted person before turning this on.', 409);
        add('last_check_in', new Date()); // turning it on counts as a check-in
        add('released_at', null);
      }
      add('enabled', !!input.enabled);
    }
    if (!sets.length) throw bad('NOTHING_TO_UPDATE', 'Nothing to change.');
    await QueryHelper.query(`UPDATE legacy_switch SET ${sets.join(', ')}, updated_at = NOW() WHERE user_id = $1`, [userId, ...vals]);
    return this.getSwitch(householdId, userId);
  }

  /** "I am fine." Also called quietly when the owner opens the app. Cancels a pending or past release. */
  static async checkIn(householdId: string, userId: string) {
    await this.switchRow(householdId, userId);
    await QueryHelper.query(`UPDATE legacy_switch SET last_check_in = NOW(), released_at = NULL, updated_at = NOW() WHERE user_id = $1 AND enabled = true`, [userId]);
    return this.getSwitch(householdId, userId);
  }

  // ── the map ─────────────────────────────────────────────────────────────────
  private static async assets(householdId: string, userId: string, today: string) {
    const rows = await QueryHelper.query<AssetRow>(`SELECT ${ASSET_COLS} FROM legacy_assets WHERE household_id = $1 AND user_id = $2 ORDER BY kind, institution, title`, [householdId, userId]);
    return rows.map((a) => this.decorate(a, today));
  }

  static async map(householdId: string, userId: string, now = new Date()) {
    const today = toLocalDateString(now);
    const [assets, contacts, sw, log] = await Promise.all([
      this.assets(householdId, userId, today),
      QueryHelper.query<any>(`SELECT id, name, relation, phone, email, created_at FROM legacy_contacts WHERE household_id = $1 AND user_id = $2 ORDER BY created_at`, [householdId, userId]),
      this.getSwitch(householdId, userId, now),
      QueryHelper.query<any>(`SELECT contact_name, ok, reason, at FROM legacy_access_log WHERE user_id = $1 ORDER BY at DESC LIMIT 20`, [userId]),
    ]);
    const flagged = assets.filter((a) => a.gaps.some((g) => g.severity !== 'low'));
    return {
      assets, contacts, switch: sw, accessLog: log,
      summary: {
        total: assets.length,
        needAttention: flagged.length,
        noNominee: assets.filter((a) => a.gaps.some((g) => g.code === 'NO_NOMINEE' || g.code === 'NOMINEE_UNKNOWN')).length,
        outdatedNominee: assets.filter((a) => a.gaps.some((g) => g.code === 'NOMINEE_OUTDATED')).length,
        approxValue: Math.round(assets.reduce((t, a) => t + (a.kind === 'LOAN' || a.kind === 'CREDIT_CARD' ? 0 : a.approx_value ?? 0), 0)),
      },
    };
  }

  /** Exactly what the family sees. Same function for the owner's preview and the real thing, so the preview cannot drift. */
  static async familyView(householdId: string, userId: string, ownerName: string | null, now = new Date()) {
    const today = toLocalDateString(now);
    const sw = await this.getSwitch(householdId, userId, now);
    const assets = await this.assets(householdId, userId, today);
    const kinds = new Set(assets.map((a) => a.kind));
    return {
      ownerName: ownerName || 'The account holder',
      message: sw.message,
      assets: assets.map((a) => ({
        kind: a.kind, institution: a.institution, title: a.title, refLast4: a.ref_last4, approxValue: a.approx_value,
        nomineeStatus: a.nominee_status, nomineeName: a.nominee_name, nomineeRelation: a.nominee_relation, jointHolder: a.joint_holder,
        documentsLocation: a.documents_location, notes: a.notes,
      })),
      checklists: Object.fromEntries([...kinds].map((k) => [k, CHECKLISTS[k]])),
      forgottenMoney: FORGOTTEN_MONEY,
      note: 'This is a list of where to look, written by the account holder. It holds no passwords. Each institution\'s own current rules and forms apply.',
    };
  }

  static async preview(householdId: string, userId: string) {
    const u = await QueryHelper.queryOne<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [userId]);
    return this.familyView(householdId, userId, u?.name ?? null);
  }

  /** What a family member calls with their code. Gives the same answer for a wrong code, an unknown code and a locked one, so the codes cannot be probed. */
  static async access(rawCode: unknown, now = new Date()) {
    const parsed = parseCode(rawCode);
    const invalid = () => bad('INVALID_CODE', 'That code did not work. Check it and try again.', 403);
    if (!parsed) throw invalid();
    const c = await QueryHelper.queryOne<any>(`SELECT id, household_id, user_id, name, code_hash, failed_attempts, locked_until FROM legacy_contacts WHERE code_id = $1`, [parsed.id]);
    if (!c) throw invalid();
    const log = (ok: boolean, reason: string) => QueryHelper.query(`INSERT INTO legacy_access_log (user_id, contact_name, ok, reason) VALUES ($1,$2,$3,$4)`, [c.user_id, c.name, ok, reason]).catch(() => undefined);
    if (c.locked_until && new Date(c.locked_until) > now) { await log(false, 'LOCKED'); throw bad('TOO_MANY_TRIES', 'Too many wrong tries. Wait 15 minutes and try again.', 429); }
    if (!sameHash(sha(parsed.secret), c.code_hash)) {
      const fails = c.failed_attempts + 1;
      await QueryHelper.query(`UPDATE legacy_contacts SET failed_attempts = $2, locked_until = $3 WHERE id = $1`, [c.id, fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? new Date(now.getTime() + LOCK_MS) : null]);
      await log(false, 'WRONG_CODE');
      throw invalid();
    }
    await QueryHelper.query(`UPDATE legacy_contacts SET failed_attempts = 0, locked_until = NULL WHERE id = $1`, [c.id]);
    const sw = await this.getSwitch(c.household_id, c.user_id, now);
    if (sw.state !== 'RELEASED') {
      await log(false, 'NOT_RELEASED');
      throw bad('NOT_AVAILABLE', 'This information is not available yet. It is only shared if the account holder has stopped checking in.', 423);
    }
    await log(true, 'OPENED');
    const owner = await QueryHelper.queryOne<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [c.user_id]);
    return this.familyView(c.household_id, c.user_id, owner?.name ?? null, now);
  }
}
