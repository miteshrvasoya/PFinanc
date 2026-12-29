import { parse } from 'csv-parse/sync';
import { GenericCsvParser } from '../imports/parsers/GenericCsvParser.js';

/**
 * Reads a statement downloaded from any broker (Groww, Zerodha, Upstox, Kuvera, a bank demat ...) into one neutral shape.
 * It works from the column names, not from a fixed layout per broker, so a new broker usually just works and a changed
 * layout does not break it. Two kinds of file are understood:
 *   HOLDINGS  what you own today (one row per stock or fund, with quantity and average price)
 *   ORDERS    what you did (one row per buy or sell, with date, quantity and price)
 */

export type AssetType = 'STOCK' | 'MUTUAL_FUND';
export type FileKind = 'HOLDINGS' | 'ORDERS';
export type Side = 'BUY' | 'SELL';

export interface ParsedRow {
  /** Position of the row in the file (the first row after the header is 1). Used to skip a row at review. */
  line: number;
  name: string;
  symbol: string | null;
  isin: string | null;
  quantity: number;
  /** Holdings: average buy price per unit. */
  avgPrice: number | null;
  /** Holdings: total money put in. */
  invested: number | null;
  /** Holdings: latest price or NAV. Orders: price per unit. */
  price: number | null;
  /** Holdings: current value. Orders: total value of the trade. */
  value: number | null;
  /** Orders: trade date as YYYY-MM-DD. */
  date: string | null;
  side: Side | null;
  reference: string | null;
  folio: string | null;
  fundHouse: string | null;
  exchange: 'NSE' | 'BSE' | null;
}

export interface ParsedFile {
  kind: FileKind;
  assetType: AssetType;
  rows: ParsedRow[];
  /** Rows that were left out, with the reason in plain words. */
  skipped: Array<{ line: number; name: string; reason: string }>;
  /** The column headings as found, so the person can see what was understood. */
  headers: string[];
}

export class BrokerFileError extends Error {
  constructor(message: string, public code = 'BROKER_FILE_INVALID') { super(message); }
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

type Field = 'name' | 'symbol' | 'isin' | 'qty' | 'avg' | 'invested' | 'price' | 'value' | 'side' | 'date' | 'ref' | 'status' | 'exchange' | 'folio' | 'amc';

/** Normalised column names each field may appear under. The first match in this order wins. */
const SYNONYMS: Record<Field, string[]> = {
  name: ['stockname', 'schemename', 'fundname', 'scheme', 'instrumentname', 'securityname', 'scripname', 'companyname', 'name', 'instrument', 'security', 'scrip', 'stock'],
  symbol: ['symbol', 'tradingsymbol', 'ticker', 'scripsymbol'],
  isin: ['isin', 'isincode'],
  qty: ['quantityavailable', 'quantity', 'qty', 'units', 'noofshares', 'noofunits', 'balanceunits', 'shares', 'totalquantity'],
  avg: ['averagebuyprice', 'averageprice', 'avgbuyprice', 'avgprice', 'averagecost', 'avgcost', 'buyaverage', 'averagenav', 'avgnav', 'averagebuynav'],
  invested: ['buyvalue', 'investedvalue', 'investedamount', 'investment', 'totalcost', 'costvalue', 'purchasevalue', 'costofinvestment', 'amountinvested'],
  price: ['closingprice', 'currentprice', 'currentnav', 'lastprice', 'ltp', 'previousclosingprice', 'nav', 'tradeprice', 'executedprice', 'price', 'rate'],
  value: ['closingvalue', 'currentvalue', 'marketvalue', 'presentvalue', 'tradevalue', 'transactionamount', 'netamount', 'amount', 'value'],
  side: ['tradetype', 'transactiontype', 'ordertype', 'buysell', 'side', 'action', 'type'],
  date: ['executedon', 'executedat', 'orderexecutiontime', 'executiondate', 'tradedate', 'transactiondate', 'orderdate', 'purchasedate', 'date'],
  ref: ['exchangeorderid', 'tradeid', 'orderid', 'ordernumber', 'orderno', 'transactionid', 'reference', 'referenceno'],
  status: ['orderstatus', 'status'],
  exchange: ['exchange'],
  folio: ['folionumber', 'foliono', 'folio'],
  amc: ['amc', 'fundhouse', 'amcname'],
};

type ColumnMap = Partial<Record<Field, number>>;

function mapColumns(header: unknown[]): ColumnMap {
  const normed = header.map(norm);
  const out: ColumnMap = {};
  const taken = new Set<number>();
  (Object.keys(SYNONYMS) as Field[]).forEach((field) => {
    for (const syn of SYNONYMS[field]) {
      const idx = normed.findIndex((h, i) => h === syn && !taken.has(i));
      if (idx >= 0) { out[field] = idx; taken.add(idx); return; }
    }
  });
  return out;
}

const looksLikeHeader = (m: ColumnMap) => (m.name !== undefined || m.symbol !== undefined || m.isin !== undefined) && m.qty !== undefined;

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (!s || /^[-–—]+$/.test(s) || /^n\/?a$/i.test(s)) return null;
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s);
  s = s.replace(/[^0-9.]/g, '');
  if (!s) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

function toDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${String(v.getUTCDate()).padStart(2, '0')}`;
  }
  return GenericCsvParser.parseDate(v);
}

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

export function parseSide(raw: string): Side | 'IGNORE' | null {
  const s = raw.toUpperCase();
  if (!s) return null;
  if (/DIVIDEND|IDCW|INTEREST|BONUS|SPLIT|STAMP|CHARGE|FEE/.test(s) && !/REINVEST/.test(s)) return 'IGNORE';
  if (/SELL|REDEEM|REDEMPTION|SWITCH\s*OUT|WITHDRAW|SWP/.test(s)) return 'SELL';
  if (/BUY|PURCHASE|SIP|SWITCH\s*IN|INVEST|REINVEST|SYSTEMATIC|ALLOT|LUMP/.test(s)) return 'BUY';
  return null;
}

const NOT_EXECUTED = /reject|cancel|pending|open|expired|fail|lapse/i;

/** Turns rows of cells (from a CSV or a spreadsheet) into the neutral shape. */
export function parseTable(table: unknown[][], forceAssetType?: AssetType): ParsedFile {
  let headerAt = -1;
  let cols: ColumnMap = {};
  for (let i = 0; i < Math.min(table.length, 60); i++) {
    const m = mapColumns(table[i] || []);
    if (looksLikeHeader(m)) { headerAt = i; cols = m; break; }
  }
  if (headerAt < 0) {
    throw new BrokerFileError('Could not find the column headings. The file needs at least a stock or fund name (or ISIN) and a quantity or units column.', 'NO_HEADER');
  }
  const headers = (table[headerAt] || []).map(text).filter(Boolean);
  // A "Type" and a "Date" column only make it an order file when the type column really holds buys and sells.
  const isOrders = cols.side !== undefined && cols.date !== undefined &&
    table.slice(headerAt + 1, headerAt + 200).some((r) => { const v = parseSide(text((r || [])[cols.side as number])); return v === 'BUY' || v === 'SELL'; });
  const isMf = forceAssetType ? forceAssetType === 'MUTUAL_FUND'
    : cols.folio !== undefined || cols.amc !== undefined || /scheme|fund/.test(norm((table[headerAt] || [])[cols.name ?? -1] ?? '')) || /units/.test(norm((table[headerAt] || [])[cols.qty ?? -1] ?? ''));
  const assetType: AssetType = isMf ? 'MUTUAL_FUND' : 'STOCK';

  const rows: ParsedRow[] = [];
  const skipped: ParsedFile['skipped'] = [];
  let line = 0;
  const cell = (r: unknown[], f: Field) => (cols[f] === undefined ? undefined : r[cols[f] as number]);

  for (let i = headerAt + 1; i < table.length; i++) {
    const r = table[i] || [];
    if (r.every((c) => c === null || c === undefined || text(c) === '')) continue;
    line++;
    const name = text(cell(r, 'name')) || text(cell(r, 'symbol')) || text(cell(r, 'isin'));
    // Totals and footnotes: no ISIN, no symbol, and the label is "Total" or similar.
    if (/^(total|grand total|net|summary|note|disclaimer)\b/i.test(name) || (!name && !text(cell(r, 'isin')))) { if (name) skipped.push({ line, name, reason: 'Totals row' }); continue; }

    const qtyRaw = toNumber(cell(r, 'qty'));
    const isin = text(cell(r, 'isin')).toUpperCase() || null;
    const symbol = text(cell(r, 'symbol')).toUpperCase().replace(/-(EQ|BE|BZ|SM|ST)$/i, '').replace(/\.(NS|BO)$/i, '') || null;
    const exchangeRaw = text(cell(r, 'exchange')).toUpperCase();
    const exchange = exchangeRaw.startsWith('BSE') ? 'BSE' : exchangeRaw.startsWith('NSE') ? 'NSE' : null;

    const base: Omit<ParsedRow, 'quantity' | 'avgPrice' | 'invested' | 'price' | 'value' | 'date' | 'side'> = {
      line, name, symbol, isin,
      reference: text(cell(r, 'ref')) || null,
      folio: text(cell(r, 'folio')) || null,
      fundHouse: text(cell(r, 'amc')) || null,
      exchange,
    };

    if (isOrders) {
      const status = text(cell(r, 'status'));
      if (status && NOT_EXECUTED.test(status) && !/execut|complete|success|allot/i.test(status)) { skipped.push({ line, name, reason: `Order was ${status.toLowerCase()}` }); continue; }
      const side = parseSide(text(cell(r, 'side')));
      if (side === 'IGNORE') { skipped.push({ line, name, reason: 'Not a buy or sell (dividend, charge or similar)' }); continue; }
      if (!side) { skipped.push({ line, name, reason: 'Could not tell if this was a buy or a sell' }); continue; }
      const qty = qtyRaw === null ? null : Math.abs(qtyRaw);
      const date = toDate(cell(r, 'date'));
      let price = toNumber(cell(r, 'price'));
      let value = toNumber(cell(r, 'value'));
      price = price === null ? null : Math.abs(price);
      value = value === null ? null : Math.abs(value);
      if (!qty && value && price) { /* units worked out below */ }
      const quantity = qty ?? (value && price ? value / price : null);
      if (!date) { skipped.push({ line, name, reason: 'No readable date' }); continue; }
      if (!quantity || quantity <= 0) { skipped.push({ line, name, reason: 'No quantity' }); continue; }
      if (price === null && value !== null) price = value / quantity;
      if (value === null && price !== null) value = price * quantity;
      if (price === null || price <= 0) { skipped.push({ line, name, reason: 'No price or amount' }); continue; }
      rows.push({ ...base, quantity, avgPrice: null, invested: null, price, value, date, side });
    } else {
      if (qtyRaw === null || qtyRaw < 0) { skipped.push({ line, name, reason: 'No quantity' }); continue; }
      const avg = toNumber(cell(r, 'avg'));
      let invested = toNumber(cell(r, 'invested'));
      const value = toNumber(cell(r, 'value'));
      let price = toNumber(cell(r, 'price'));
      if (price === null && value !== null && qtyRaw > 0) price = value / qtyRaw;
      if (invested === null && avg !== null) invested = avg * qtyRaw;
      const avgPrice = avg ?? (invested !== null && qtyRaw > 0 ? invested / qtyRaw : null);
      rows.push({ ...base, quantity: qtyRaw, avgPrice, invested, price, value: value ?? (price !== null ? price * qtyRaw : null), date: toDate(cell(r, 'date')), side: null });
    }
  }
  if (rows.length === 0 && skipped.length === 0) throw new BrokerFileError('The file has headings but no rows.', 'EMPTY_FILE');
  return { kind: isOrders ? 'ORDERS' : 'HOLDINGS', assetType, rows, skipped, headers };
}

/** CSV text (also tab separated, and with a few title lines above the headings) into rows of cells. */
export function tableFromCsv(textContent: string): unknown[][] {
  const clean = textContent.replace(/^\uFEFF/, '');
  const firstLines = clean.split(/\r?\n/).slice(0, 30).join('\n');
  const delimiter = (firstLines.match(/\t/g) || []).length > (firstLines.match(/,/g) || []).length ? '\t' : (firstLines.match(/;/g) || []).length > (firstLines.match(/,/g) || []).length * 2 ? ';' : ',';
  try {
    return parse(clean, { delimiter, relax_column_count: true, skip_empty_lines: true, trim: true, relax_quotes: true }) as unknown[][];
  } catch (e: any) {
    throw new BrokerFileError(`Could not read the CSV: ${e.message}`, 'BAD_CSV');
  }
}

/** The first sheet of an .xlsx file into rows of cells. */
export async function tableFromXlsx(buffer: Buffer): Promise<unknown[][]> {
  try {
    const { readSheet } = await import('read-excel-file/node');
    return (await readSheet(buffer)) as unknown[][];
  } catch (e: any) {
    throw new BrokerFileError(`Could not read the spreadsheet: ${e.message}. Save it as .xlsx or .csv and try again.`, 'BAD_XLSX');
  }
}

export async function parseBrokerFile(input: { content?: string; fileBase64?: string; filename?: string }, forceAssetType?: AssetType): Promise<ParsedFile> {
  const name = (input.filename || '').toLowerCase();
  if (input.fileBase64) {
    const buf = Buffer.from(String(input.fileBase64).replace(/^data:[^,]*,/, ''), 'base64');
    if (buf.length === 0) throw new BrokerFileError('The file is empty.', 'EMPTY_FILE');
    const isZip = buf[0] === 0x50 && buf[1] === 0x4b; // .xlsx files are zip archives
    if (isZip || name.endsWith('.xlsx')) return parseTable(await tableFromXlsx(buf), forceAssetType);
    if (name.endsWith('.xls')) throw new BrokerFileError('Old .xls files are not supported. Open it and save as .xlsx or .csv.', 'XLS_UNSUPPORTED');
    return parseTable(tableFromCsv(buf.toString('utf8')), forceAssetType);
  }
  if (!input.content || !input.content.trim()) throw new BrokerFileError('Send the file content.', 'NO_CONTENT');
  return parseTable(tableFromCsv(input.content), forceAssetType);
}
