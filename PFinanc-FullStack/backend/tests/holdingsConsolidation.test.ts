import { AngelOneService } from '../src/modules/angelone/angelOne.service.js';
import { planMerges, dupKey, SecurityRow } from '../src/modules/investments/data-quality/dataQuality.service.js';
import { withMovesAndWeights, consolidateHoldings, SecurityHolding } from '../src/modules/investments/holdings/holdings.service.js';

const raw = (o: any) => ({ tradingsymbol: 'ABC-EQ', exchange: 'NSE', isin: 'INE000A01001', quantity: 0, t1quantity: 0, averageprice: 100, ltp: 150, close: 140, symboltoken: '1', product: 'DELIVERY', ...o });

describe('Angel One holdings: IPO and duplicate rows', () => {
  it('shows a newly listed IPO stock that sits in t1quantity with settled quantity 0', () => {
    const [h] = AngelOneService.normalizeHoldings([raw({ quantity: 0, t1quantity: 12, averageprice: 200, ltp: 260 })] as any);
    expect(h).toMatchObject({ quantity: 12, t1Quantity: 12, investedValue: 2400, currentValue: 3120, pnl: 720 });
  });
  it('adds up several rows of the same ISIN with a weighted average price', () => {
    const out = AngelOneService.normalizeHoldings([
      raw({ quantity: 10, averageprice: 100 }),
      raw({ exchange: 'BSE', tradingsymbol: 'ABC', quantity: 30, averageprice: 200, ltp: 0 }),
    ] as any);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ quantity: 40, averagePrice: 175, exchange: 'NSE', ltp: 150 });
  });
  it('keeps a row that has no ISIN and drops empty ones', () => {
    const out = AngelOneService.normalizeHoldings([raw({ isin: '', quantity: 3 }), raw({ isin: 'INE000B01002', quantity: 0, t1quantity: 0 })] as any);
    expect(out).toHaveLength(1);
    expect(out[0].isin).toBe('');
  });
});

describe('Duplicate security planning', () => {
  const row = (o: Partial<SecurityRow>): SecurityRow => ({ id: 'x', symbol: 'TCS', isin: null, exchange: 'NSE', refs: 0, angel_prices: 0, created_at: '2025-01-01', ...o });
  it('normalizes TCS, TCS-EQ and TCS.NS to one key', () => {
    expect(new Set(['TCS', 'TCS-EQ', 'tcs.ns'].map(dupKey)).size).toBe(1);
  });
  it('keeps the row with an ISIN and drops the symbol-only one', () => {
    const [p] = planMerges([row({ id: 'a', refs: 5 }), row({ id: 'b', symbol: 'TCS-EQ', isin: 'INE467B01029' })]);
    expect(p.keep.id).toBe('b');
    expect(p.drop.map((d) => d.id)).toEqual(['a']);
  });
  it('never merges two different ISINs', () => {
    expect(planMerges([row({ id: 'a', isin: 'INE1' }), row({ id: 'b', isin: 'INE2' })])).toEqual([]);
  });
});

describe('Day change, weight and consolidation', () => {
  const h = (o: Partial<SecurityHolding>): SecurityHolding => ({
    symbol: 'ABC', name: 'ABC', isin: 'INE000A01001', security_type: 'STOCK', current_quantity: 10, total_invested: 1000, average_cost: 100,
    current_price: 110, current_value: 1100, unrealized_pnl: 100, unrealized_pnl_percent: 10, realized_pnl: 0, total_dividends: 0,
    price_date: new Date().toISOString(), previous_close: 100, is_stale: false, lots: [], ...o,
  } as any);

  it('computes today\'s move only with a fresh price and a previous close', () => {
    const [fresh, noPrev, old] = withMovesAndWeights([h({}), h({ symbol: 'N', previous_close: null }), h({ symbol: 'O', price_date: '2020-01-01' })]);
    expect(fresh.day_change).toBe(100);
    expect(fresh.day_change_percent).toBeCloseTo(10);
    expect(noPrev.day_change).toBeNull();
    expect(old.day_change).toBeNull();
  });
  it('weights add up to 100', () => {
    const list = withMovesAndWeights([h({}), h({ symbol: 'B', isin: 'INE2', current_value: 3300 })]);
    expect(list.reduce((t, x) => t + (x.weight_percent || 0), 0)).toBeCloseTo(100);
  });
  it('merges the same stock held in two accounts into one row', () => {
    const list = withMovesAndWeights([h({ account_id: '1' } as any), h({ account_id: '2', current_quantity: 30, total_invested: 3600, current_value: 3300, unrealized_pnl: -300 } as any)]);
    const [c] = consolidateHoldings(list);
    expect(consolidateHoldings(list)).toHaveLength(1);
    expect(c).toMatchObject({ current_quantity: 40, total_invested: 4600, current_value: 4400, account_count: 2 });
    expect(c.average_cost).toBeCloseTo(115);
    expect(c.day_change).toBe(400);
  });
});
