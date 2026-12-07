/** Decisions for the Portfolio refresh button. Pure, so they can be tested. */

export interface BrokerStatus { configured?: boolean; available?: boolean; reason?: string }

export type RefreshPlan = { action: 'setup'; reason: string } | { action: 'refresh' };

/** Not connected (or not allowed to use the connection): send the person to the Angel One instructions. Otherwise refresh. */
export function planRefresh(status: BrokerStatus | null | undefined): RefreshPlan {
  if (!status || status.available !== true) {
    return { action: 'setup', reason: status?.reason || 'Angel One is not connected yet. Follow the steps to connect it, then refresh again.' };
  }
  return { action: 'refresh' };
}

export interface RefreshResult {
  holdings?: { holdings?: number; closedPositions?: number } | null;
  prices?: { updated?: number } | null;
  pricesError?: string | null;
}

export function describeRefresh(r: RefreshResult): { ok: boolean; text: string } {
  const n = r.holdings?.holdings ?? 0;
  const closed = r.holdings?.closedPositions ?? 0;
  const parts = [`Updated from Angel One: ${n} holding${n === 1 ? '' : 's'}`];
  if (closed > 0) parts.push(`${closed} sold position${closed === 1 ? '' : 's'} closed`);
  const text = `${parts.join(', ')}.`;
  if (r.pricesError) return { ok: true, text: `${text} Prices could not all be refreshed: ${r.pricesError}` };
  return { ok: true, text };
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "12 Dec". */
export function ago(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'never';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'never';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 2 * 86_400) return 'yesterday';
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
