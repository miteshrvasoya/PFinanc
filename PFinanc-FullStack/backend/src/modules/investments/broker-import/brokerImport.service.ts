import { QueryHelper } from '../../../database/queryHelper.js';
import { generateHash } from '../../../utils/hash.js';
import { logAudit } from '../../../utils/audit.js';
import { assertAccountInHousehold, checkAccountAccess } from '../../../middleware/rbac.js';
import { HoldingsService } from '../holdings/holdings.service.js';
import { istDate } from '../../angelone/angelOneProvider.js';
import { AssetType, FileKind, ParsedFile, ParsedRow, parseBrokerFile } from './brokerFormats.js';

/**
 * Broker import: bring in holdings or orders from any broker that has no live connection (Groww, Zerodha, Upstox ...).
 * It compares the file with what the account already holds and turns the difference into ordinary buy and sell entries:
 *   a stock or fund that is not there yet     -> NEW     (an opening buy)
 *   more units in the file than in the app    -> ADD     (a buy for the extra units)
 *   fewer units in the file than in the app   -> REDUCE  (a sell for the units that left)
 *   the same                                  -> UNCHANGED (nothing is written)
 *   held in the app but absent from the file  -> CLOSE   (only if the person asks; a sell of everything)
 * An orders file adds each executed buy or sell once; a trade already recorded is recognised and skipped.
 * Importing the same file twice therefore changes nothing the second time.
 */

export type RowAction = 'NEW' | 'ADD' | 'REDUCE' | 'UNCHANGED' | 'TRADE' | 'DUPLICATE' | 'CLOSE';

export interface PlanRow {
  key: string;
  line: number | null;
  name: string;
  symbol: string | null;
  isin: string | null;
  action: RowAction;
  side: 'BUY' | 'SELL' | null;
  /** Units to buy or sell (the difference for holdings, the trade size for orders). */
  quantity: number;
  /** Holdings: units in the file and units the app has today. */
  statementQuantity: number | null;
  currentQuantity: number;
  price: number | null;
  amount: number | null;
  date: string;
  securityId: string | null;
  newSecurity: boolean;
  /** A stock whose trading symbol could not be found, so live prices will not update until it is fixed. */
  symbolGuessed: boolean;
  /** A sell whose price is the latest price in the file, not the real selling price. */
  priceEstimated: boolean;
  note: string | null;
}

export interface Plan {
  account: { id: string | null; name: string; willCreate: boolean };
  kind: FileKind;
  assetType: AssetType;
  asOf: string;
  headers: string[];
  rows: PlanRow[];
  skipped: ParsedFile['skipped'];
  summary: { new: number; add: number; reduce: number; unchanged: number; trades: number; duplicates: number; close: number; skipped: number };
  warnings: string[];
}

export interface ImportInput {
  accountId?: string;
  broker?: string;
  assetType?: AssetType;
  content?: string;
  fileBase64?: string;
  filename?: string;
  asOf?: string;
  closeMissing?: boolean;
  skip?: Array<string | number>;
  /** Trading symbols the person typed in for stocks that could not be found, by row key. */
  symbols?: Record<string, string>;
}

export interface Resolvers {
  stockSymbol?: (isin: string | null, name: string) => Promise<string | null>;
  mfScheme?: (name: string) => Promise<string | null>;
}

interface Sec { id: string; symbol: string; isin: string | null; name: string; security_type: string; exchange: string }
interface Position { quantity: number; invested: number; price: number; name: string }

const httpError = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code });
const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;
const QTY_EPS = 1e-6;
const MF_EPS = 0.0005;

const NOISE = new Set(['plan', 'option', 'scheme', 'the', 'of', 'ltd', 'limited', 'and', 'amp', 'inc', 'fund']);
export function nameKey(name: string): string {
  return Array.from(new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t && !NOISE.has(t)))).sort().join(' ');
}
const cleanSymbol = (s: string) => s.toUpperCase().replace(/-(EQ|BE|BZ|SM|ST)$/i, '').replace(/\.(NS|BO)$/i, '');
const isEtf = (name: string, symbol?: string | null) => /\bETF\b|BEES\b/i.test(`${name} ${symbol || ''}`);
const guessSymbol = (name: string) => name.toUpperCase().replace(/\b(LTD|LIMITED|INC)\b\.?/g, '').replace(/[^A-Z0-9]/g, '').slice(0, 20) || 'UNKNOWN';

// ── Lookups that need the internet. Best effort: when they fail the import still works, just with a flag on the row. ──

const UA = { 'User-Agent': 'Mozilla/5.0 (PFinanc)' };
export const defaultResolvers: Resolvers = {
  async stockSymbol(isin, name) {
    try {
      const q = encodeURIComponent(isin || name);
      const res = await fetch(`https://query2.finance.yahoo.com/v1/finance/search?q=${q}&quotesCount=6&newsCount=0`, { headers: UA, signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const quotes: any[] = ((await res.json()) as any)?.quotes || [];
      const hit = quotes.find((x) => /\.NS$/.test(x?.symbol || '')) || quotes.find((x) => /\.BO$/.test(x?.symbol || ''));
      return hit ? cleanSymbol(String(hit.symbol)) : null;
    } catch { return null; }
  },
  async mfScheme(name) {
    try {
      const words = name.split(/\s+/);
      for (const q of [name, words.slice(0, 4).join(' ')]) {
        const res = await fetch(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) continue;
        const list: Array<{ schemeName: string }> = (await res.json()) as any;
        if (!Array.isArray(list) || list.length === 0) continue;
        const want = new Set(nameKey(name).split(' ').filter(Boolean));
        let best: string | null = null; let bestScore = 0;
        for (const item of list.slice(0, 40)) {
          const have = new Set(nameKey(item.schemeName).split(' ').filter(Boolean));
          const common = [...want].filter((t) => have.has(t)).length;
          const score = common / Math.max(want.size, have.size, 1);
          if (score > bestScore) { bestScore = score; best = item.schemeName; }
        }
        if (best && bestScore >= 0.75) return best;
      }
    } catch { /* fall through */ }
    return null;
  },
};

// ── Pure decision for one holdings row ────────────────────────────────────────

export function decideHolding(args: { statementQty: number; currentQty: number; assetType: AssetType }): 'NEW' | 'ADD' | 'REDUCE' | 'UNCHANGED' {
  const eps = args.assetType === 'MUTUAL_FUND' ? MF_EPS : QTY_EPS;
  const delta = args.statementQty - args.currentQty;
  if (args.currentQty <= eps) return args.statementQty > eps ? 'NEW' : 'UNCHANGED';
  if (Math.abs(delta) <= eps) return 'UNCHANGED';
  return delta > 0 ? 'ADD' : 'REDUCE';
}

// ── Account ───────────────────────────────────────────────────────────────────

async function resolveAccount(householdId: string, userId: string, input: ImportInput, assetType: AssetType) {
  if (input.accountId) {
    await assertAccountInHousehold(input.accountId, householdId);
    if (!(await checkAccountAccess(userId, input.accountId, 'WRITE'))) throw httpError(403, 'ACCOUNT_ACCESS_DENIED', 'You do not have write access to this account.');
    const acc = await QueryHelper.queryOne<{ id: string; name: string; institution_name: string | null }>(`SELECT id, name, institution_name FROM accounts WHERE id = $1`, [input.accountId]);
    if (!acc) throw httpError(404, 'ACCOUNT_NOT_FOUND', 'Account not found.');
    if ((acc.institution_name || '').toLowerCase() === 'angel one') {
      throw httpError(400, 'ACCOUNT_SYNCED', 'This account is kept up to date by the Angel One connection. Import into a different account.');
    }
    return { id: acc.id, name: acc.name, willCreate: false, institution: acc.institution_name };
  }
  const broker = (input.broker || '').trim();
  if (broker.length < 2 || broker.length > 40) throw httpError(400, 'BROKER_REQUIRED', 'Choose an account, or type the broker name (for example Groww).');
  if (broker.toLowerCase() === 'angel one') throw httpError(400, 'ACCOUNT_SYNCED', 'Angel One is connected directly. Use the Angel One refresh instead.');
  const type = assetType === 'MUTUAL_FUND' ? 'MUTUAL_FUND' : 'BROKERAGE';
  const found = await QueryHelper.queryOne<{ id: string; name: string }>(
    `SELECT id, name FROM accounts WHERE household_id = $1 AND owner_user_id = $2 AND is_active = true AND account_type = $3 AND LOWER(institution_name) = LOWER($4) ORDER BY created_at LIMIT 1`,
    [householdId, userId, type, broker]
  );
  if (found) return { id: found.id, name: found.name, willCreate: false, institution: broker };
  return { id: null, name: assetType === 'MUTUAL_FUND' ? `${broker} (Mutual Funds)` : `${broker} (Demat)`, willCreate: true, institution: broker };
}

const tradeHashFor = (accountId: string, base: string) => generateHash(`${accountId}|${base}`);

// ── Planning ──────────────────────────────────────────────────────────────────

interface Op { row: PlanRow; parsed: ParsedRow | null; tradeHash: string | null }

async function buildPlan(householdId: string, userId: string, input: ImportInput, resolvers: Resolvers): Promise<{ plan: Plan; ops: Op[]; accountInfo: Awaited<ReturnType<typeof resolveAccount>>; parsed: ParsedFile }> {
  const parsed = await parseBrokerFile({ content: input.content, fileBase64: input.fileBase64, filename: input.filename }, input.assetType);
  const assetType = parsed.assetType;
  const accountInfo = await resolveAccount(householdId, userId, input, assetType);
  const today = istDate();
  const asOf = input.asOf && /^\d{4}-\d{2}-\d{2}$/.test(input.asOf) && input.asOf <= today ? input.asOf : today;
  const warnings: string[] = [];

  const secs = await QueryHelper.query<Sec>(`SELECT id, symbol, isin, name, security_type, exchange FROM securities WHERE is_active = true`);
  const wantMf = assetType === 'MUTUAL_FUND';
  const compatible = (s: Sec) => (s.security_type === 'MUTUAL_FUND') === wantMf;
  const byIsin = new Map<string, Sec>(); const bySymbol = new Map<string, Sec>(); const byName = new Map<string, Sec>();
  for (const s of secs.filter(compatible)) {
    if (s.isin) byIsin.set(s.isin.toUpperCase(), s);
    if (!wantMf) bySymbol.set(cleanSymbol(s.symbol), s);
    const k = nameKey(s.name); if (k && !byName.has(k)) byName.set(k, s);
  }
  const match = (r: ParsedRow): Sec | null =>
    (r.isin && byIsin.get(r.isin)) || (!wantMf && r.symbol && bySymbol.get(cleanSymbol(r.symbol))) || byName.get(nameKey(r.name)) || (wantMf && r.symbol ? byName.get(nameKey(r.symbol)) : null) || null;

  const positions = new Map<string, Position>();
  if (accountInfo.id) {
    const held = await HoldingsService.calculateHoldings({ householdId, accountId: accountInfo.id });
    for (const h of held) positions.set(h.security_id, { quantity: h.current_quantity, invested: h.total_invested, price: h.current_price, name: h.name });
  }

  const skip = new Set((input.skip || []).map(String));
  const ops: Op[] = [];
  const seenSecurity = new Set<string>();
  let existingHashes = new Set<string>();

  // Hashes of orders already recorded, so a trade is never written twice.
  const hashOf = (r: ParsedRow, secKey: string, nth: number) =>
    `${r.reference ? `ref:${r.reference}|${r.side}|${r.isin || secKey}` : `${secKey}|${r.date}|${r.side}|${round(r.quantity, 6)}|${round(r.price || 0, 4)}`}|${nth}`;

  if (parsed.kind === 'ORDERS' && accountInfo.id) {
    const rows = await QueryHelper.query<{ import_hash: string }>(`SELECT import_hash FROM investment_transactions WHERE investment_account_id = $1 AND import_hash IS NOT NULL AND status <> 'VOID'`, [accountInfo.id]);
    existingHashes = new Set(rows.map((r) => r.import_hash));
  }
  const nthSeen = new Map<string, number>();
  const symbolFor = async (r: ParsedRow, key: string): Promise<{ symbol: string; guessed: boolean }> => {
    const typed = input.symbols?.[key];
    if (typed && /^[A-Za-z0-9&_-]{1,30}$/.test(typed.trim())) return { symbol: cleanSymbol(typed.trim()), guessed: false };
    if (r.symbol) return { symbol: r.symbol, guessed: false };
    const found = await resolvers.stockSymbol?.(r.isin, r.name);
    return found ? { symbol: found, guessed: false } : { symbol: guessSymbol(r.name), guessed: true };
  };

  for (const r of parsed.rows) {
    const key = String(r.line);
    let sec = match(r);
    let symbol = sec?.symbol ?? r.symbol;
    let guessed = false;
    if (!sec) {
      if (wantMf) {
        const scheme = await resolvers.mfScheme?.(r.name);
        symbol = (scheme || r.name).slice(0, 100);
        const again = scheme ? byName.get(nameKey(scheme)) : null; // the fund may already exist under its official name
        if (again) sec = again;
      } else {
        const s = await symbolFor(r, key);
        symbol = s.symbol; guessed = s.guessed;
        const again = bySymbol.get(cleanSymbol(s.symbol));
        if (again) sec = again;
      }
    }
    const pos = sec ? positions.get(sec.id) : undefined;
    const curQty = pos?.quantity ?? 0;
    if (sec) seenSecurity.add(sec.id);
    const base = { key, line: r.line, name: r.name, symbol: symbol ?? null, isin: r.isin, securityId: sec?.id ?? null, newSecurity: !sec, symbolGuessed: !!(guessed && !sec), priceEstimated: false, currentQuantity: curQty };

    if (parsed.kind === 'ORDERS') {
      const secKey = sec?.id || (r.isin ?? nameKey(r.name));
      const sig = `${secKey}|${r.reference || ''}|${r.date}|${r.side}|${round(r.quantity, 6)}|${round(r.price || 0, 4)}`;
      const nth = nthSeen.get(sig) ?? 0; nthSeen.set(sig, nth + 1);
      const hash = hashOf(r, secKey, nth);
      const dup = !!accountInfo.id && existingHashes.has(tradeHashFor(accountInfo.id, hash));
      let note: string | null = dup ? 'Already recorded' : null;
      if (!dup && r.side === 'SELL' && r.quantity - curQty > QTY_EPS) note = `Sells more than the ${round(curQty, 4)} held now. Import your earlier buys first.`;
      ops.push({
        parsed: r, tradeHash: hash,
        row: { ...base, action: dup ? 'DUPLICATE' : 'TRADE', side: r.side, quantity: r.quantity, statementQuantity: null, price: r.price, amount: r.value !== null ? round(r.value, 2) : null, date: r.date as string, note },
      });
      continue;
    }

    // Holdings
    const decision = decideHolding({ statementQty: r.quantity, currentQty: curQty, assetType });
    const delta = r.quantity - curQty;
    let action: RowAction = decision; let side: 'BUY' | 'SELL' | null = null; let qty = 0; let price: number | null = null; let note: string | null = null; let estimated = false;
    if (decision === 'NEW') {
      side = 'BUY'; qty = r.quantity;
      price = r.avgPrice ?? (r.invested && r.quantity ? r.invested / r.quantity : r.price);
      if (!price) note = 'No average price in the file, so the cost is unknown.';
    } else if (decision === 'ADD') {
      side = 'BUY'; qty = delta;
      const extraCost = r.invested !== null && pos ? r.invested - pos.invested : null;
      price = extraCost !== null && extraCost > 0 ? extraCost / delta : (r.avgPrice ?? r.price);
    } else if (decision === 'REDUCE') {
      side = 'SELL'; qty = -delta; price = r.price ?? r.avgPrice ?? pos?.price ?? null; estimated = true;
      note = 'Sold at the latest price in the file. Edit the entry later if you know the real price.';
    }
    ops.push({
      parsed: r, tradeHash: null,
      row: { ...base, action, side, quantity: round(qty, 8), statementQuantity: r.quantity, price: price !== null ? round(price, 4) : null, amount: price !== null && qty ? round(qty * price, 2) : null, date: r.date || asOf, priceEstimated: estimated, note },
    });
  }

  // Holdings the app has for this account that the file does not list.
  const missing: Op[] = [];
  if (parsed.kind === 'HOLDINGS') {
    for (const [secId, pos] of positions) {
      if (seenSecurity.has(secId) || pos.quantity <= (wantMf ? MF_EPS : QTY_EPS)) continue;
      const s = secs.find((x) => x.id === secId);
      if (!s || !compatible(s)) continue;
      missing.push({
        parsed: null, tradeHash: null,
        row: { key: `close:${secId}`, line: null, name: pos.name, symbol: s.symbol, isin: s.isin, action: 'CLOSE', side: 'SELL', quantity: round(pos.quantity, 8), statementQuantity: 0, currentQuantity: pos.quantity, price: pos.price || null, amount: pos.price ? round(pos.quantity * pos.price, 2) : null, date: asOf, securityId: secId, newSecurity: false, symbolGuessed: false, priceEstimated: true, note: 'Not in this file. Counted as sold only if you choose to close it.' },
      });
    }
    ops.push(...missing);
  }
  if (parsed.kind === 'HOLDINGS' && missing.length && !input.closeMissing) warnings.push(`${missing.length} holding${missing.length > 1 ? 's' : ''} in the app ${missing.length > 1 ? 'are' : 'is'} not in this file. Nothing is removed unless you choose "Close holdings not in the file".`);
  if (parsed.kind === 'HOLDINGS' && ops.some((o) => o.row.symbolGuessed)) warnings.push('Some stocks have no trading symbol in the file and none could be found online. They are saved, but live prices will not update until the symbol is set.');
  if (!wantMf && ops.some((o) => o.row.newSecurity && !o.row.isin)) warnings.push('Some new stocks have no ISIN in the file. If you also use another account for the same stock, they may show twice.');
  if (parsed.kind === 'ORDERS') warnings.push('Orders add to what is already recorded. If you imported a holdings file for this account before, importing the same buys again as orders would count them twice.');

  // Rows the person skipped, and the rows that never write anything.
  for (const op of ops) {
    const never = op.row.action === 'UNCHANGED' || op.row.action === 'DUPLICATE';
    if (skip.has(op.row.key) && !never) op.row.note = 'Skipped by you';
  }
  const effective = (op: Op) => !skip.has(op.row.key) && (op.row.action !== 'CLOSE' || !!input.closeMissing) && op.row.action !== 'UNCHANGED' && op.row.action !== 'DUPLICATE';
  const count = (a: RowAction) => ops.filter((o) => o.row.action === a).length;
  const plan: Plan = {
    account: { id: accountInfo.id, name: accountInfo.name, willCreate: accountInfo.willCreate },
    kind: parsed.kind, assetType, asOf, headers: parsed.headers,
    rows: ops.map((o) => ({ ...o.row, note: o.row.note })),
    skipped: parsed.skipped,
    summary: { new: count('NEW'), add: count('ADD'), reduce: count('REDUCE'), unchanged: count('UNCHANGED'), trades: count('TRADE'), duplicates: count('DUPLICATE'), close: count('CLOSE'), skipped: parsed.skipped.length },
    warnings,
  };
  (plan as any)._effective = ops.filter(effective).map((o) => o.row.key);
  return { plan, ops: ops.filter(effective), accountInfo, parsed };
}

export class BrokerImportService {
  /** Shows what an import would do. Writes nothing. */
  static async preview(householdId: string, userId: string, input: ImportInput, resolvers: Resolvers = defaultResolvers): Promise<Plan> {
    const { plan } = await buildPlan(householdId, userId, input, resolvers);
    delete (plan as any)._effective;
    return plan;
  }

  /** Applies the import: creates new stocks and funds, and records the buys and sells that bring the account in line with the file. */
  static async commit(householdId: string, userId: string, input: ImportInput, resolvers: Resolvers = defaultResolvers) {
    const { plan, ops, accountInfo } = await buildPlan(householdId, userId, input, resolvers);
    const assetType = plan.assetType;
    const result = { account: plan.account.name, created: { account: false, securities: 0 }, buys: 0, sells: 0, skipped: plan.rows.length - ops.length, unchanged: plan.summary.unchanged, duplicates: plan.summary.duplicates };

    await QueryHelper.transaction(async (client) => {
      let accountId = accountInfo.id;
      if (!accountId) {
        const acc = await QueryHelper.insert<{ id: string }>('accounts', {
          household_id: householdId, owner_user_id: userId, name: accountInfo.name, account_type: assetType === 'MUTUAL_FUND' ? 'MUTUAL_FUND' : 'BROKERAGE',
          institution_name: accountInfo.institution, currency: 'INR', opening_balance: 0, is_shared: false, notes: 'Created by the statement import',
        }, client);
        accountId = acc.id; result.created.account = true;
      }

      const ensureSecurity = async (row: PlanRow, parsed: ParsedRow | null): Promise<string> => {
        if (row.securityId) {
          if (row.isin) await client.query(`UPDATE securities SET isin = $2, updated_at = NOW() WHERE id = $1 AND isin IS NULL AND NOT EXISTS (SELECT 1 FROM securities WHERE isin = $2)`, [row.securityId, row.isin]);
          return row.securityId;
        }
        const exchange = assetType === 'MUTUAL_FUND' ? 'AMFI' : (parsed?.exchange || 'NSE');
        const symbol = (row.symbol || guessSymbol(row.name)).toUpperCase();
        // Same ISIN is the same security. The same symbol only counts when the stored one has no ISIN to contradict it.
        const existing = await QueryHelper.queryOne<{ id: string; symbol: string }>(
          `SELECT id, symbol FROM securities WHERE (isin IS NOT NULL AND isin = $1) OR (symbol = $2 AND exchange = $3 AND (isin IS NULL OR $1 = '')) LIMIT 1`, [row.isin || '', symbol, exchange], client);
        if (existing) { row.securityId = existing.id; return existing.id; }
        const clash = await QueryHelper.queryOne<{ id: string }>(`SELECT id FROM securities WHERE symbol = $1 AND exchange = $2`, [symbol, exchange], client);
        const finalSymbol = clash ? `${symbol}_${(row.isin || '').slice(-4) || Math.random().toString(36).slice(2, 6).toUpperCase()}` : symbol;
        const etf = assetType === 'STOCK' && isEtf(row.name, symbol);
        const created = await QueryHelper.insert<{ id: string }>('securities', {
          symbol: finalSymbol, isin: row.isin || null, name: row.name, security_type: assetType === 'MUTUAL_FUND' ? 'MUTUAL_FUND' : etf ? 'ETF' : 'STOCK',
          exchange, currency: 'INR', fund_house: parsed?.fundHouse || null,
          asset_class: assetType === 'MUTUAL_FUND' ? 'MUTUAL_FUND' : etf ? 'ETF' : 'EQUITY', is_active: true,
        }, client);
        row.securityId = created.id; result.created.securities++;
        return created.id;
      };

      for (const op of ops) {
        const row = op.row;
        if (!row.side || !row.quantity || row.quantity <= 0) continue;
        const securityId = await ensureSecurity(row, op.parsed);
        const price = row.price ?? 0;
        const gross = round(row.quantity * price, 2);
        const source = plan.kind === 'ORDERS' ? 'order file' : 'holdings file';
        await QueryHelper.insert('investment_transactions', {
          household_id: householdId, investment_account_id: accountId, security_id: securityId,
          transaction_type: row.side, transaction_date: row.date, quantity: round(row.quantity, 8), price_per_unit: price ? round(price, 4) : null,
          gross_amount: gross, fees: 0, taxes: 0, net_amount: gross, currency: 'INR', source: 'CSV_IMPORT', status: 'CONFIRMED',
          import_hash: op.tradeHash ? tradeHashFor(accountId as string, op.tradeHash) : null, external_reference: op.parsed?.reference || null, created_by: userId,
          notes: row.action === 'NEW' ? `Opening position from ${source}` : row.action === 'CLOSE' ? 'Closed: not in the latest holdings file' : `Updated from ${source}`,
        }, client);
        if (row.side === 'BUY') result.buys++; else result.sells++;
        if (plan.kind === 'HOLDINGS' && op.parsed?.price && op.parsed.price > 0) {
          await client.query(
            `INSERT INTO security_prices (security_id, price_date, close, adjusted_close, currency, source, is_stale)
             VALUES ($1,$2,$3,$3,'INR','BROKER_IMPORT',false) ON CONFLICT (security_id, price_date) DO NOTHING`,
            [securityId, plan.asOf, op.parsed.price]
          );
        }
      }
      await logAudit(householdId, userId, 'INVESTMENT_IMPORT', accountId, 'IMPORT', null, { kind: plan.kind, assetType, buys: result.buys, sells: result.sells, newSecurities: result.created.securities }, client);
    });
    return result;
  }
}
