import { pool } from '../../../database/db.js';
import { QueryHelper } from '../../../database/queryHelper.js';
import { baseSymbol } from '../../angelone/instruments.js';

/**
 * Finds and repairs duplicate stocks in the investment data.
 *
 * What goes wrong: the same company ends up as two rows in `securities` (one made by a statement import or a manual trade with
 * only a symbol, another made by the Angel One sync with an ISIN, or "TCS" and "TCS-EQ"). Each row then shows as its own holding.
 * Merging moves everything onto one row and removes the other. Only exact matches on the cleaned symbol are merged, never two
 * different ISINs. Anything else (the same stock in two accounts, identical trades) is reported for a person to decide.
 */

export interface SecurityRow { id: string; symbol: string; isin: string | null; exchange: string; refs: number; angel_prices: number; created_at: string }

export const dupKey = (symbol: string) => baseSymbol(String(symbol || '').trim()).replace(/\.(NS|BO|NSE|BSE)$/i, '').replace(/[^A-Z0-9&]/g, '');

/** Pure: which securities should be merged into which. */
export function planMerges(rows: SecurityRow[]): Array<{ keep: SecurityRow; drop: SecurityRow[]; key: string }> {
  const groups = new Map<string, SecurityRow[]>();
  for (const r of rows) {
    const k = dupKey(r.symbol);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) || []), r]);
  }
  const plans: Array<{ keep: SecurityRow; drop: SecurityRow[]; key: string }> = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const isins = new Set(list.map((r) => r.isin).filter(Boolean));
    if (isins.size > 1) continue; // two different ISINs are two different securities until a person says otherwise
    const ranked = [...list].sort((a, b) =>
      Number(!!b.isin) - Number(!!a.isin) || b.angel_prices - a.angel_prices || b.refs - a.refs || +new Date(a.created_at) - +new Date(b.created_at));
    plans.push({ keep: ranked[0], drop: ranked.slice(1), key });
  }
  return plans;
}

export class DataQualityService {
  /** Securities this household uses (transactions, snapshots or the symbols it imported), with how much points at each. */
  private static async securities(householdId: string): Promise<SecurityRow[]> {
    return QueryHelper.query<SecurityRow>(
      `SELECT s.id, s.symbol, s.isin, s.exchange, s.created_at,
              ((SELECT COUNT(*) FROM investment_transactions t WHERE t.security_id = s.id)
               + (SELECT COUNT(*) FROM investment_holdings h WHERE h.instrument_id = s.id))::int AS refs,
              (SELECT COUNT(*) FROM security_prices p WHERE p.security_id = s.id AND p.source = 'ANGEL_ONE')::int AS angel_prices
       FROM securities s
       WHERE EXISTS (SELECT 1 FROM investment_transactions t WHERE t.security_id = s.id AND t.household_id = $1)
          OR EXISTS (SELECT 1 FROM investment_holdings h WHERE h.instrument_id = s.id AND h.family_id = $1)`,
      [householdId]
    );
  }

  static async scan(householdId: string) {
    const secs = await this.securities(householdId);
    const plans = planMerges(secs);
    const conflicts = (() => {
      const g = new Map<string, SecurityRow[]>();
      for (const r of secs) g.set(dupKey(r.symbol), [...(g.get(dupKey(r.symbol)) || []), r]);
      return [...g.values()].filter((l) => l.length > 1 && new Set(l.map((r) => r.isin).filter(Boolean)).size > 1);
    })();

    const several = await QueryHelper.query<any>(
      `WITH pos AS (
         SELECT instrument_id AS sid, investment_account_id AS aid, quantity::float AS q
         FROM (SELECT DISTINCT ON (instrument_id, investment_account_id) * FROM investment_holdings WHERE family_id = $1 ORDER BY instrument_id, investment_account_id, as_of_date DESC) x
         WHERE quantity > 0)
       SELECT s.symbol, COUNT(*)::int AS accounts, json_agg(json_build_object('account', a.name, 'owner', u.name, 'quantity', pos.q)) AS where_held
       FROM pos JOIN securities s ON s.id = pos.sid JOIN accounts a ON a.id = pos.aid JOIN users u ON u.id = a.owner_user_id
       GROUP BY s.id, s.symbol HAVING COUNT(*) > 1 ORDER BY s.symbol`,
      [householdId]
    );
    const trades = await QueryHelper.query<any>(
      `SELECT s.symbol, t.transaction_type, to_char(t.transaction_date, 'YYYY-MM-DD') AS date, t.quantity::float AS quantity, t.price_per_unit::float AS price, a.name AS account, COUNT(*)::int AS times
       FROM investment_transactions t JOIN securities s ON s.id = t.security_id JOIN accounts a ON a.id = t.investment_account_id
       WHERE t.household_id = $1 AND t.status <> 'VOID' AND t.security_id IS NOT NULL
       GROUP BY s.symbol, t.transaction_type, t.transaction_date, t.quantity, t.price_per_unit, a.name, t.investment_account_id HAVING COUNT(*) > 1
       ORDER BY t.transaction_date DESC LIMIT 50`,
      [householdId]
    );

    return {
      duplicateSecurities: plans.map((p) => ({ symbol: p.keep.symbol, isin: p.keep.isin, duplicates: p.drop.map((d) => ({ symbol: d.symbol, exchange: d.exchange, references: d.refs })) })),
      needsReview: conflicts.map((l) => ({ symbol: l[0].symbol, isins: l.map((r) => r.isin).filter(Boolean), note: 'Same name but different ISINs. Not merged automatically.' })),
      sameStockInSeveralAccounts: several.map((r) => ({ symbol: r.symbol, accounts: r.accounts, heldIn: r.where_held })),
      identicalTrades: trades,
      fixable: plans.reduce((n, p) => n + p.drop.length, 0),
    };
  }

  /** Merges every duplicate this household has. Safe to run again: with nothing left to merge it does nothing. */
  static async fix(householdId: string): Promise<{ merged: number; groups: number; failed: string[] }> {
    const plans = planMerges(await this.securities(householdId));
    let merged = 0;
    const failed: string[] = [];
    for (const plan of plans) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const d of plan.drop) {
          await this.mergeOne(client, plan.keep, d);
          merged++;
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        merged -= 0;
        failed.push(`${plan.keep.symbol}: ${(err as Error).message}`);
      } finally {
        client.release();
      }
    }
    return { merged, groups: plans.length - failed.length, failed };
  }

  private static async mergeOne(client: any, keep: SecurityRow, drop: SecurityRow) {
    const q = (sql: string, params: unknown[]) => client.query(sql, params);
    // The ISIN is unique, so if only the one being removed has it, hand it over first.
    if (!keep.isin && drop.isin) {
      await q(`UPDATE securities SET isin = NULL WHERE id = $1`, [drop.id]);
      await q(`UPDATE securities SET isin = $2, updated_at = NOW() WHERE id = $1`, [keep.id, drop.isin]);
    }
    await q(`UPDATE investment_transactions SET security_id = $1 WHERE security_id = $2`, [keep.id, drop.id]);
    await q(`UPDATE investment_import_rows SET matched_security_id = $1 WHERE matched_security_id = $2`, [keep.id, drop.id]);
    await q(`DELETE FROM holding_buy_dates d WHERE d.security_id = $2 AND EXISTS (SELECT 1 FROM holding_buy_dates k WHERE k.security_id = $1 AND k.household_id = d.household_id AND k.user_id = d.user_id)`, [keep.id, drop.id]);
    await q(`UPDATE holding_buy_dates SET security_id = $1 WHERE security_id = $2`, [keep.id, drop.id]);
    // Same account, same day, same stock twice: it is one position recorded twice, so the one being removed goes.
    await q(`DELETE FROM investment_holdings h WHERE h.instrument_id = $2 AND EXISTS (SELECT 1 FROM investment_holdings k WHERE k.instrument_id = $1 AND k.investment_account_id = h.investment_account_id AND k.as_of_date = h.as_of_date)`, [keep.id, drop.id]);
    await q(`UPDATE investment_holdings SET instrument_id = $1 WHERE instrument_id = $2`, [keep.id, drop.id]);
    await q(`DELETE FROM security_prices p WHERE p.security_id = $2 AND EXISTS (SELECT 1 FROM security_prices k WHERE k.security_id = $1 AND k.price_date = p.price_date)`, [keep.id, drop.id]);
    await q(`UPDATE security_prices SET security_id = $1 WHERE security_id = $2`, [keep.id, drop.id]);
    await q(`DELETE FROM securities WHERE id = $1`, [drop.id]);
  }
}
