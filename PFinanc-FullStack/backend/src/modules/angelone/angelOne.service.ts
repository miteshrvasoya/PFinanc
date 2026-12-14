import { config } from '../../config/env.js';
import { pool } from '../../database/db.js';
import { DataQualityService } from '../investments/data-quality/dataQuality.service.js';
import { QueryHelper } from '../../database/queryHelper.js';
import { HoldingsService } from '../investments/holdings/holdings.service.js';
import { MarketDataService } from '../investments/prices/marketData.service.js';
import { AngelAccount, AngelOneClient, AngelOneError, angelOneAccounts, angelOneConfigured, describeAngelOneError, RawHolding } from './angelOneClient.js';
import { AngelOneProvider, istDate } from './angelOneProvider.js';
import { baseSymbol, ensureInstrumentMaster } from './instruments.js';

export function httpError(status: number, code: string, message: string) {
  const e: any = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

export interface AngelHolding {
  symbol: string;
  tradingSymbol: string;
  exchange: string;
  isin: string;
  quantity: number;
  /** Part of `quantity` that is bought or allotted but not yet settled (new IPO listings). */
  t1Quantity: number;
  /** Pledged as collateral; reported only, Angel One may or may not already count it in `quantity`. */
  pledgedQuantity: number;
  averagePrice: number;
  ltp: number;
  previousClose: number | null;
  investedValue: number;
  currentValue: number;
  pnl: number;
  pnlPct: number;
  token: string;
}

const emptySummary = () => ({ account: '', holdings: 0, securitiesCreated: 0, snapshotsSaved: 0, closedPositions: 0, pricesSaved: 0, skippedNoIsin: 0, includingUnsettled: 0, duplicatesMerged: 0 });
const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const maskClient = (c: string) => (c.length <= 3 ? '•••' : `${c[0]}${'•'.repeat(Math.max(2, c.length - 3))}${c.slice(-2)}`);

/** ETFs are listed like stocks but should be classed as ETFs. Heuristic on the symbol only. */
const looksLikeEtf = (symbol: string) => /BEES$|ETF$|^ETF|IETF|LIQUID|NIFTY(BEES|IETF)/i.test(symbol);

export class AngelOneService {
  /** The one household allowed to use this server's broker login: ANGELONE_HOUSEHOLD_ID, else the oldest household. */
  static async allowedHouseholdId(): Promise<string | null> {
    if (config.angelOne.householdId) return config.angelOne.householdId;
    const row = await QueryHelper.queryOne<{ id: string }>(`SELECT id FROM households ORDER BY created_at ASC LIMIT 1`);
    return row?.id ?? null;
  }

  /**
   * The broker credentials belong to one person, so on a server with several households only the allowed
   * household's owner/admins may read the account or write its data. Everyone else gets a 403.
   */
  static async assertAccess(householdId: string, userId: string) {
    if (!angelOneConfigured()) throw httpError(400, 'NOT_CONFIGURED', describeAngelOneError(new AngelOneError('NOT_CONFIGURED', '')).message);
    if ((await this.allowedHouseholdId()) !== householdId) {
      throw httpError(403, 'NOT_ALLOWED', 'The Angel One connection on this server belongs to a different household.');
    }
    const m = await QueryHelper.queryOne<{ role: string }>(`SELECT role FROM household_members WHERE household_id = $1 AND user_id = $2`, [householdId, userId]);
    if (!m || (m.role !== 'OWNER' && m.role !== 'ADMIN')) {
      throw httpError(403, 'OWNER_OR_ADMIN_ONLY', 'Only a household owner or admin can use the Angel One connection.');
    }
  }

  // ── Status ───────────────────────────────────────────────────────────────

  static async getStatus(householdId: string, userId: string) {
    const configured = angelOneConfigured();
    const allowed = (await this.allowedHouseholdId()) === householdId;
    const m = await QueryHelper.queryOne<{ role: string }>(`SELECT role FROM household_members WHERE household_id = $1 AND user_id = $2`, [householdId, userId]);
    const canManage = !!m && (m.role === 'OWNER' || m.role === 'ADMIN');

    const base = {
      configured,
      available: configured && allowed && canManage,
      requiredEnv: ['ANGELONE_API_KEY', 'ANGELONE_CLIENT_CODE', 'ANGELONE_PIN', 'ANGELONE_TOTP_SECRET'],
      coverage: {
        stocksAndEtfs: 'Live prices and holdings through Angel One SmartAPI.',
        mutualFunds: 'Mutual funds are not available in SmartAPI, so their NAVs continue to come from the free AMFI-based source.',
      },
    };
    if (!configured || !allowed || !canManage) {
      return {
        ...base,
        reason: !configured
          ? 'Not configured. Add the Angel One credentials to the backend .env and restart.'
          : !allowed ? `The Angel One credentials are set on the server, but they are tied to a different household than the one you are using. Set ANGELONE_HOUSEHOLD_ID=${householdId} in the backend .env and restart.`
          : 'Only a household owner or admin can use the Angel One connection.',
      };
    }

    const logs = await QueryHelper.query<any>(
      `SELECT DISTINCT ON (kind) kind, status, summary, error, created_at
       FROM angelone_sync_log WHERE household_id = $1 OR kind = 'MASTER' ORDER BY kind, created_at DESC`,
      [householdId]
    );
    const inst = await QueryHelper.queryOne<{ n: string; newest: Date | null }>(`SELECT COUNT(*)::text AS n, MAX(loaded_at) AS newest FROM angelone_instruments`);
    return {
      ...base,
      clientCode: maskClient(config.angelOne.clientCode),
      accounts: angelOneAccounts().accounts.map((a) => ({ label: a.label, clientCode: maskClient(a.clientCode), primary: a.primary, ownerEmail: a.ownerEmail || null })),
      incompleteAccounts: angelOneAccounts().incomplete,
      accountsHint: 'Angel One only returns the holdings of the client that logs in. To bring in a family member\'s portfolio, add their own login as ANGELONE_ACCOUNT_2_* in the backend .env (see .env.example).',
      autoRefreshPrices: config.angelOne.autoRefreshPrices,
      priceRefreshMinutes: config.angelOne.priceRefreshMinutes,
      instruments: { count: Number(inst?.n || 0), loadedAt: inst?.newest ?? null },
      lastSync: Object.fromEntries(logs.map((l) => [l.kind.toLowerCase(), { status: l.status, at: l.created_at, summary: l.summary, error: l.error }])),
    };
  }

  /** Logs in to every configured Angel One login and reads each profile: proves the keys, client codes, PINs and TOTP secrets work. */
  static async testConnection(householdId: string, userId: string) {
    await this.assertAccess(householdId, userId);
    const { accounts, incomplete } = angelOneAccounts();
    const results = [];
    for (const a of accounts) {
      try {
        const p = await AngelOneClient.getProfile(a);
        results.push({ label: a.label, connected: true, name: p.name, clientCode: maskClient(p.clientcode || a.clientCode), exchanges: p.exchanges ?? [], products: p.products ?? [] });
      } catch (err) {
        results.push({ label: a.label, connected: false, clientCode: maskClient(a.clientCode), error: describeAngelOneError(err).message });
      }
    }
    const first = results.find((r) => r.connected) as any;
    if (!first) throw httpError(502, 'ALL_LOGINS_FAILED', `Could not log in: ${(results[0] as any)?.error || 'no login configured'}`);
    return { connected: true, name: first.name, clientCode: first.clientCode, exchanges: first.exchanges, products: first.products, accounts: results, incompleteAccounts: incomplete };
  }

  // ── Holdings ─────────────────────────────────────────────────────────────

  static normalizeHoldings(raw: RawHolding[]): AngelHolding[] {
    // One entry per stock. Angel One can list the same ISIN more than once (NSE and BSE rows, or different products),
    // and a share that was bought or allotted (an IPO that just listed) shows under "t1quantity" until it settles.
    // Counting only `quantity` hid new listings, and saving each row separately made the last one overwrite the rest.
    const groups = new Map<string, RawHolding[]>();
    for (const h of raw) {
      const key = (h.isin || '').toUpperCase() || `${h.exchange}:${baseSymbol(h.tradingsymbol)}`;
      groups.set(key, [...(groups.get(key) || []), h]);
    }
    const out: AngelHolding[] = [];
    for (const rows of groups.values()) {
      const parts = rows.map((r) => ({ r, settled: Math.max(0, Number(r.quantity) || 0), t1: Math.max(0, Number(r.t1quantity) || 0) }));
      const total = parts.reduce((t, p) => t + p.settled + p.t1, 0);
      if (!(total > 0)) continue;
      const primary = (parts.find((p) => p.r.exchange === 'NSE' && p.settled + p.t1 > 0) ?? parts.find((p) => p.settled + p.t1 > 0)!).r;
      const invested = parts.reduce((t, p) => t + (p.settled + p.t1) * (Number(p.r.averageprice) || 0), 0);
      const ltp = Number(primary.ltp) || Number(parts.find((p) => Number(p.r.ltp) > 0)?.r.ltp) || 0;
      const avg = invested / total;
      const current = total * ltp;
      const pnl = current - invested;
      out.push({
        symbol: baseSymbol(primary.tradingsymbol),
        tradingSymbol: primary.tradingsymbol,
        exchange: primary.exchange,
        isin: (primary.isin || '').toUpperCase(),
        quantity: total,
        t1Quantity: parts.reduce((t, p) => t + p.t1, 0),
        pledgedQuantity: parts.reduce((t, p) => t + (Number(p.r.collateralquantity) || 0), 0),
        averagePrice: round2(avg),
        ltp: round2(ltp),
        previousClose: primary.close != null && Number(primary.close) > 0 ? round2(Number(primary.close)) : null,
        investedValue: round2(invested),
        currentValue: round2(current),
        pnl: round2(pnl),
        pnlPct: invested > 0 ? round2((pnl / invested) * 100) : 0,
        token: primary.symboltoken,
      });
    }
    return out;
  }

  /** Live read from Angel One (every configured login) without storing anything, annotated with what PFinanc already knows. */
  static async previewHoldings(householdId: string, userId: string) {
    await this.assertAccess(householdId, userId);
    const { accounts } = angelOneAccounts();
    const holdings: Array<AngelHolding & { accountLabel: string }> = [];
    const errors: Array<{ account: string; error: string }> = [];
    for (const a of accounts) {
      try {
        const { holdings: raw } = await AngelOneClient.getHoldings(a);
        for (const h of this.normalizeHoldings(raw)) holdings.push({ ...h, accountLabel: a.label });
      } catch (err) { errors.push({ account: a.label, error: describeAngelOneError(err).message }); }
    }
    if (errors.length === accounts.length) throw httpError(502, 'ALL_LOGINS_FAILED', errors[0].error);

    const known = await HoldingsService.calculateHoldings({ householdId, userId });
    const byIsin = new Map<string, number>();
    for (const k of known) if (k.isin) byIsin.set(k.isin.toUpperCase(), (byIsin.get(k.isin.toUpperCase()) || 0) + k.current_quantity);
    const existing = await QueryHelper.query<{ isin: string }>(`SELECT isin FROM securities WHERE isin = ANY($1::text[])`, [holdings.map((h) => h.isin).filter(Boolean)]);
    const existingIsins = new Set(existing.map((e) => e.isin));

    const invested = holdings.reduce((s, h) => s + h.investedValue, 0);
    const current = holdings.reduce((s, h) => s + h.currentValue, 0);
    return {
      fetchedAt: new Date().toISOString(),
      totals: { holdingsCount: holdings.length, invested: round2(invested), currentValue: round2(current), pnl: round2(current - invested), pnlPct: invested > 0 ? round2(((current - invested) / invested) * 100) : 0 },
      accounts: accounts.map((a) => {
        const own = holdings.filter((h) => h.accountLabel === a.label);
        const err = errors.find((e) => e.account === a.label);
        return { label: a.label, clientCode: maskClient(a.clientCode), holdingsCount: own.length, invested: round2(own.reduce((t, h) => t + h.investedValue, 0)), currentValue: round2(own.reduce((t, h) => t + h.currentValue, 0)), error: err?.error ?? null };
      }),
      holdings: holdings.map((h) => ({ ...h, isNewSecurity: !existingIsins.has(h.isin), pfinancQuantity: byIsin.get(h.isin) ?? 0 })),
    };
  }

  /**
   * The master view: what the last syncs stored for every Angel One login in the household, per person and in total.
   * Reads PFinanc's own data (no Angel One call), so it is instant and works for any owner or admin.
   */
  static async masterView(householdId: string, userId: string) {
    await this.assertAccess(householdId, userId);
    const rows = await QueryHelper.query<any>(
      `SELECT a.id AS account_id, a.name AS account_name, a.account_number_masked AS client, u.name AS owner, a.owner_user_id,
              s.id AS security_id, s.symbol, s.name AS security_name, l.quantity::float AS quantity, l.average_cost::float AS average_cost,
              l.invested_amount::float AS invested, l.current_value::float AS value, l.current_price::float AS price, to_char(l.as_of_date,'YYYY-MM-DD') AS as_of
       FROM accounts a
       JOIN users u ON u.id = a.owner_user_id
       JOIN LATERAL (
         SELECT DISTINCT ON (instrument_id) * FROM investment_holdings WHERE investment_account_id = a.id ORDER BY instrument_id, as_of_date DESC
       ) l ON true
       JOIN securities s ON s.id = l.instrument_id
       WHERE a.household_id = $1 AND a.institution_name = 'Angel One' AND a.account_type = 'BROKERAGE' AND a.is_active = true AND l.quantity > 0
       ORDER BY a.created_at, l.current_value DESC`,
      [householdId]
    );
    const empty = await QueryHelper.query<any>(
      `SELECT a.id AS account_id, a.name AS account_name, a.account_number_masked AS client, u.name AS owner FROM accounts a JOIN users u ON u.id = a.owner_user_id
       WHERE a.household_id = $1 AND a.institution_name = 'Angel One' AND a.account_type = 'BROKERAGE' AND a.is_active = true ORDER BY a.created_at`, [householdId]);
    const byAcct = new Map<string, any>(empty.map((a) => [a.account_id, { accountId: a.account_id, account: a.account_name, owner: a.owner, clientCode: a.client, holdingsCount: 0, invested: 0, currentValue: 0, asOf: null as string | null }]));
    const merged = new Map<string, any>();
    for (const r of rows) {
      const a = byAcct.get(r.account_id)!;
      a.holdingsCount++; a.invested += r.invested || 0; a.currentValue += r.value || 0;
      if (!a.asOf || r.as_of > a.asOf) a.asOf = r.as_of;
      const m = merged.get(r.security_id) ?? { securityId: r.security_id, symbol: r.symbol, name: r.security_name, quantity: 0, invested: 0, currentValue: 0, price: r.price, heldBy: [] as string[] };
      m.quantity += r.quantity; m.invested += r.invested || 0; m.currentValue += r.value || 0;
      if (!m.heldBy.includes(r.owner)) m.heldBy.push(r.owner);
      merged.set(r.security_id, m);
    }
    const accounts = [...byAcct.values()].map((a) => ({ ...a, invested: round2(a.invested), currentValue: round2(a.currentValue), pnl: round2(a.currentValue - a.invested), pnlPct: a.invested > 0 ? round2(((a.currentValue - a.invested) / a.invested) * 100) : 0 }));
    const invested = accounts.reduce((t, a) => t + a.invested, 0), current = accounts.reduce((t, a) => t + a.currentValue, 0);
    const holdings = [...merged.values()].map((m) => ({ ...m, quantity: round2(m.quantity), invested: round2(m.invested), currentValue: round2(m.currentValue), pnl: round2(m.currentValue - m.invested), weightPct: current > 0 ? round2((m.currentValue / current) * 100) : 0 })).sort((a, b) => b.currentValue - a.currentValue);
    return {
      totals: { accounts: accounts.length, holdingsCount: holdings.length, invested: round2(invested), currentValue: round2(current), pnl: round2(current - invested), pnlPct: invested > 0 ? round2(((current - invested) / invested) * 100) : 0 },
      accounts, holdings,
    };
  }

  /** The household member an extra login belongs to (by ANGELONE_ACCOUNT_N_OWNER_EMAIL), else whoever pressed Sync. */
  private static async ownerFor(acct: AngelAccount, householdId: string, fallbackUserId: string): Promise<{ userId: string; note: string | null }> {
    if (!acct.ownerEmail) return { userId: fallbackUserId, note: null };
    const m = await QueryHelper.queryOne<{ id: string }>(
      `SELECT u.id FROM users u JOIN household_members hm ON hm.user_id = u.id AND hm.household_id = $1 AND hm.status = 'ACTIVE' WHERE LOWER(u.email) = $2`,
      [householdId, acct.ownerEmail]);
    return m ? { userId: m.id, note: null } : { userId: fallbackUserId, note: `${acct.ownerEmail} is not an active member of this household, so these holdings were saved under your own name.` };
  }

  /**
   * Import the current Angel One holdings of every configured login as holding snapshots, one "Angel One" brokerage account
   * per login (owned by that person when OWNER_EMAIL is set). Snapshots are keyed per account + security + day, so re-running
   * the same day updates in place, and the app's holdings engine never double counts them with transaction history.
   * Positions that disappeared from an account get a zero-quantity snapshot so they stop showing as owned.
   * One login failing does not stop the others; its error is reported in `errors`.
   */
  static async syncHoldings(householdId: string, userId: string) {
    await this.assertAccess(householdId, userId);
    try {
      const { accounts, incomplete } = angelOneAccounts();
      const parts: Array<ReturnType<typeof emptySummary> & { label: string; note: string | null }> = [];
      const errors: Array<{ account: string; error: string }> = [];
      for (const a of accounts) {
        try {
          const { holdings: raw } = await AngelOneClient.getHoldings(a);
          const owner = await this.ownerFor(a, householdId, userId);
          const one = await this.saveAccountHoldings(a, this.normalizeHoldings(raw), householdId, owner.userId);
          parts.push({ ...one, label: a.label, note: owner.note });
        } catch (err) { errors.push({ account: a.label, error: describeAngelOneError(err).message }); }
      }
      if (parts.length === 0 && errors.length) throw httpError(502, 'ALL_LOGINS_FAILED', errors[0].error);

      const summary = {
        ...emptySummary(),
        account: parts.map((p) => p.account).join(', '),
        accounts: parts.map((p) => ({ label: p.label, account: p.account, holdings: p.holdings, snapshotsSaved: p.snapshotsSaved, closedPositions: p.closedPositions, note: p.note })),
        errors, incompleteAccounts: incomplete,
      } as any;
      for (const k of ['holdings', 'securitiesCreated', 'snapshotsSaved', 'closedPositions', 'pricesSaved', 'skippedNoIsin', 'includingUnsettled'] as const) summary[k] = parts.reduce((t, p) => t + p[k], 0);
      // Tidy up after the sync: if an older import left the same stock under another symbol, merge them now so it shows once.
      try { summary.duplicatesMerged = (await DataQualityService.fix(householdId)).merged; } catch (e) { console.warn('[AngelOne] duplicate clean-up skipped:', (e as Error).message); }
      await QueryHelper.query(`INSERT INTO angelone_sync_log (household_id, kind, status, summary) VALUES ($1,'HOLDINGS',$2,$3)`, [householdId, errors.length ? 'PARTIAL' : 'OK', JSON.stringify(summary)]);
      return summary;
    } catch (err) {
      await this.logFailure(householdId, 'HOLDINGS', err);
      throw err;
    }
  }

  private static async saveAccountHoldings(acct: AngelAccount, holdings: AngelHolding[], householdId: string, userId: string) {
    {
      const today = istDate();
      const mask = maskClient(acct.clientCode);
      const client = await pool.connect();
      const summary = emptySummary();
      try {
        await client.query('BEGIN');

        let account = await QueryHelper.queryOne<{ id: string; name: string }>(
          `SELECT id, name FROM accounts WHERE household_id = $1 AND owner_user_id = $2 AND account_type = 'BROKERAGE' AND institution_name = 'Angel One' AND is_active = true
             AND (account_number_masked = $3 ${acct.primary ? 'OR account_number_masked IS NULL' : ''}) ORDER BY created_at LIMIT 1`,
          [householdId, userId, mask], client
        );
        if (!account) {
          account = await QueryHelper.insert<{ id: string; name: string }>('accounts', {
            household_id: householdId, owner_user_id: userId, name: acct.primary ? 'Angel One (Demat)' : `Angel One (${acct.label})`, account_type: 'BROKERAGE',
            institution_name: 'Angel One', account_number_masked: mask, currency: 'INR',
            opening_balance: 0, is_shared: false, notes: 'Holdings synced from Angel One SmartAPI',
          }, client);
        }
        summary.account = account!.name;
        summary.holdings = holdings.length;
        const seen = new Set<string>();
        for (const h of holdings) {
          // A holding with no ISIN (rare, but new listings can arrive that way) is still a holding: match it by symbol.
          if (!h.isin) summary.skippedNoIsin++;
          if (h.t1Quantity > 0) summary.includingUnsettled++;
          const type = looksLikeEtf(h.symbol) ? 'ETF' : 'STOCK';
          let sec = h.isin ? await QueryHelper.queryOne<{ id: string }>(`SELECT id FROM securities WHERE isin = $1`, [h.isin], client) : null;
          if (!sec) {
            // Same company under another spelling ("TCS", "TCS-EQ", "tcs"): reuse it and teach it the ISIN so it matches directly next time.
            sec = await QueryHelper.queryOne<{ id: string }>(
              `SELECT id FROM securities WHERE UPPER(REGEXP_REPLACE(symbol, '-(EQ|BE|BZ|SM|ST|BL|IL|GR)$|\\.(NS|BO)$', '', 'i')) = $1 AND (isin IS NULL OR isin = $2) ORDER BY (exchange = $3) DESC, created_at LIMIT 1`,
              [h.symbol, h.isin || '', h.exchange === 'BSE' ? 'BSE' : 'NSE'], client);
            if (sec && h.isin) await client.query(`UPDATE securities SET isin = $2, updated_at = NOW() WHERE id = $1 AND isin IS NULL`, [sec.id, h.isin]);
          }
          if (!sec) {
            sec = await QueryHelper.insert<{ id: string }>('securities', {
              symbol: h.symbol, isin: h.isin || null, name: h.symbol, security_type: type, exchange: h.exchange === 'BSE' ? 'BSE' : 'NSE',
              asset_class: type === 'ETF' ? 'ETF' : 'EQUITY', currency: 'INR',
            }, client);
            summary.securitiesCreated++;
          }
          seen.add(sec!.id);

          await client.query(
            `INSERT INTO investment_holdings (family_id, user_id, investment_account_id, instrument_id, quantity, average_cost, invested_amount, current_price, current_value, as_of_date)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (investment_account_id, instrument_id, as_of_date) DO UPDATE SET
               quantity = EXCLUDED.quantity, average_cost = EXCLUDED.average_cost, invested_amount = EXCLUDED.invested_amount,
               current_price = EXCLUDED.current_price, current_value = EXCLUDED.current_value, updated_at = NOW()`,
            [householdId, userId, account!.id, sec!.id, h.quantity, h.averagePrice, h.investedValue, h.ltp, h.currentValue, today]
          );
          summary.snapshotsSaved++;

          if (h.ltp > 0) {
            await client.query(
              `INSERT INTO security_prices (security_id, price_date, close, adjusted_close, currency, source, is_stale, previous_close)
               VALUES ($1,$2,$3,$3,'INR','ANGEL_ONE',false,$4)
               ON CONFLICT (security_id, price_date) DO UPDATE SET close = EXCLUDED.close, adjusted_close = EXCLUDED.adjusted_close, source = 'ANGEL_ONE', is_stale = false,
                 previous_close = COALESCE(EXCLUDED.previous_close, security_prices.previous_close)`,
              [sec!.id, today, h.ltp, h.previousClose]
            );
            summary.pricesSaved++;
          }
        }

        // Positions sold since the last sync: latest snapshot still shows units, Angel One no longer lists them.
        const open = await QueryHelper.query<{ instrument_id: string; average_cost: string }>(
          `SELECT instrument_id, average_cost FROM (
             SELECT DISTINCT ON (instrument_id) instrument_id, quantity, average_cost
             FROM investment_holdings WHERE investment_account_id = $1 ORDER BY instrument_id, as_of_date DESC
           ) latest WHERE quantity > 0`,
          [account!.id], client
        );
        for (const o of open) {
          if (seen.has(o.instrument_id)) continue;
          await client.query(
            `INSERT INTO investment_holdings (family_id, user_id, investment_account_id, instrument_id, quantity, average_cost, invested_amount, current_price, current_value, as_of_date)
             VALUES ($1,$2,$3,$4,0,$5,0,NULL,0,$6)
             ON CONFLICT (investment_account_id, instrument_id, as_of_date) DO UPDATE SET quantity = 0, invested_amount = 0, current_value = 0, updated_at = NOW()`,
            [householdId, userId, account!.id, o.instrument_id, o.average_cost, today]
          );
          summary.closedPositions++;
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      return summary;
    }
  }

  // ── Prices ───────────────────────────────────────────────────────────────

  /** Refresh prices for everything the household holds, Angel One first, with the existing fallbacks behind it. */
  static async syncPrices(householdId: string, userId?: string) {
    if (userId) await this.assertAccess(householdId, userId);
    try {
      await ensureInstrumentMaster().catch((e) => console.warn('[AngelOne] instrument master unavailable:', (e as Error).message));
      const result = await MarketDataService.refreshPrices(householdId);
      const bySource = await QueryHelper.query<{ source: string; n: string }>(
        `SELECT sp.source, COUNT(*)::text AS n FROM security_prices sp
         WHERE sp.price_date >= $2 AND sp.security_id IN (
           SELECT s.id FROM securities s WHERE EXISTS (SELECT 1 FROM investment_transactions it WHERE it.security_id = s.id AND it.household_id = $1 AND it.status <> 'VOID')
              OR EXISTS (SELECT 1 FROM investment_holdings ih WHERE ih.instrument_id = s.id AND ih.family_id = $1))
         GROUP BY sp.source`,
        [householdId, istDate(new Date(Date.now() - 3 * 86_400_000))]
      );
      const summary = { ...result, bySource: Object.fromEntries(bySource.map((r) => [r.source, Number(r.n)])) };
      await QueryHelper.query(
        `INSERT INTO angelone_sync_log (household_id, kind, status, summary) VALUES ($1,'PRICES',$2,$3)`,
        [householdId, result.stale > 0 && result.updated === 0 ? 'FAILED' : result.stale > 0 ? 'PARTIAL' : 'OK', JSON.stringify(summary)]
      );
      return summary;
    } catch (err) {
      await this.logFailure(householdId, 'PRICES', err);
      throw err;
    }
  }

  // ── One-tap portfolio refresh ────────────────────────────────────────────

  private static refreshing = new Map<string, Promise<unknown>>();

  /**
   * What the app's Refresh button calls: pull the latest holdings from Angel One into the system, then refresh prices for
   * everything held (Angel One first, free fallbacks behind it for mutual funds). Holdings are the part that must succeed;
   * a prices problem is reported but does not undo the holdings. A second tap while one is running joins that run, so
   * Angel One (2 logins/s, 1 request/s on holdings) is never hit twice.
   */
  static refreshPortfolio(householdId: string, userId: string) {
    const running = this.refreshing.get(householdId);
    if (running) return running as Promise<{ syncedAt: string; holdings: unknown; prices: unknown; pricesError: string | null }>;
    const run = (async () => {
      await this.assertAccess(householdId, userId);
      const holdings = await this.syncHoldings(householdId, userId);
      let prices: unknown = null;
      let pricesError: string | null = null;
      try {
        prices = await this.syncPrices(householdId, userId);
      } catch (err) {
        pricesError = describeAngelOneError(err).message;
      }
      return { syncedAt: new Date().toISOString(), holdings, prices, pricesError };
    })().finally(() => this.refreshing.delete(householdId));
    this.refreshing.set(householdId, run);
    return run;
  }

  /** Live quotes for any NSE/BSE symbol (owned or not). Mutual funds are not covered by SmartAPI. */
  static async getQuotes(householdId: string, userId: string, symbols: string[], exchange: 'NSE' | 'BSE' = 'NSE') {
    await this.assertAccess(householdId, userId);
    const clean = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9&_-]{1,30}$/.test(s)))).slice(0, 50);
    if (clean.length === 0) throw httpError(400, 'NO_SYMBOLS', 'Give at least one symbol, for example RELIANCE or TCS.');
    await ensureInstrumentMaster();
    const secs = clean.map((s) => ({ id: `adhoc:${s}`, symbol: s, isin: null, exchange, security_type: 'STOCK' }));
    const quotes = await new AngelOneProvider().getQuotes(secs);
    return clean.map((s) => {
      const q = quotes.get(`adhoc:${s}`);
      return q
        ? { symbol: s, found: true, price: q.price, open: q.open ?? null, high: q.high ?? null, low: q.low ?? null, previousClose: q.previousClose ?? null, changePct: q.changePct ?? null, volume: q.volume ?? null, priceDate: q.priceDate }
        : { symbol: s, found: false };
    });
  }

  private static async logFailure(householdId: string, kind: 'PRICES' | 'HOLDINGS', err: unknown) {
    const { message } = describeAngelOneError(err);
    await QueryHelper.query(`INSERT INTO angelone_sync_log (household_id, kind, status, error) VALUES ($1,$2,'FAILED',$3)`, [householdId, kind, message.slice(0, 500)]).catch(() => undefined);
  }
}
