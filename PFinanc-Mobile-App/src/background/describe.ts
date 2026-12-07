import { ago } from '../utils/portfolioRefresh';
import type { LastRun } from './autoScanSettings';

/** One line about the last automatic scan, for the settings sheet. */
export function describeLastRun(r: LastRun | null, now: number = Date.now()): { ok: boolean; text: string } {
  if (!r) return { ok: true, text: 'No automatic scan has run yet.' };
  const when = ago(new Date(r.at).toISOString(), now);
  if (!r.ok) return { ok: false, text: `Last tried ${when} but it did not finish: ${r.error || 'unknown problem'}` };
  const found = r.created === 0 ? 'nothing new to approve' : r.created === 1 ? '1 new transaction found' : `${r.created} new transactions found`;
  const waiting = r.pending === null ? '' : r.pending === 0 ? ', none waiting for approval' : `, ${r.pending} waiting for approval`;
  return { ok: true, text: `Last scan ${when}: ${found}${waiting}.` };
}
