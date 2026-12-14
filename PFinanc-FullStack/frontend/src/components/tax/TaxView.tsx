import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatINR } from '../../lib/formatters';
import { RefreshCw, Download } from 'lucide-react';

const card = 'p-4 rounded-xl bg-slate-900/60 border border-slate-800';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500';
const btn = 'flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold';
const money = (n: number) => formatINR(n, false);
const gainTone = (n: number) => (n > 0 ? 'text-emerald-300' : n < 0 ? 'text-rose-300' : 'text-slate-300');
const Stat = ({ k, v, tone = 'text-white' }: { k: string; v: string; tone?: string }) => <div className={card}><div className="text-xs text-slate-400">{k}</div><div className={`text-lg font-bold mt-1 ${tone}`}>{v}</div></div>;
const Loading = () => <div className="flex items-center justify-center py-20 text-slate-400"><RefreshCw className="w-6 h-6 animate-spin text-indigo-500 mr-2" />Loading…</div>;
const Notes = ({ items }: { items: string[] }) => <ul className="text-xs text-slate-500 space-y-1 list-disc pl-4">{items.map((a) => <li key={a}>{a}</li>)}</ul>;

const thisFy = () => { const d = new Date(); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; };
const fyText = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;

function useApi(fn: () => Promise<any>, deps: unknown[]) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    const res = await fn();
    if (res.success) { setData(res.data); setError(''); } else { setData(null); setError(res.error?.message || 'Could not load this.'); }
    setLoading(false);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  return { data, loading, error, load };
}

const GainsTab: React.FC<{ fy: number }> = ({ fy }) => {
  const { data, loading, error } = useApi(() => api.getCapitalGains(fy), [fy]);
  const download = () => {
    const head = ['Security', 'Buy date', 'Sell date', 'Quantity', 'Buy value', 'Sell value', 'Gain or loss', 'Days held', 'Term'];
    const lines = [head, ...data.rows.map((r: any) => [r.name, r.buyDate, r.sellDate, r.quantity, r.buyValue, r.sellValue, r.gain, r.holdingDays, r.term])]
      .map((l: any[]) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines], { type: 'text/csv' }));
    a.download = `capital-gains-${fy}-${fy + 1}.csv`; a.click();
  };
  if (loading) return <Loading />;
  if (error) return <div className="rounded-lg px-3 py-2 text-xs border bg-rose-500/10 border-rose-500/30 text-rose-300">{error}</div>;
  const s = data.summary;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat k="Total gain or loss" v={money(s.totalGain)} tone={gainTone(s.totalGain)} />
        <Stat k="Short-term equity" v={money(s.equity.shortTerm)} tone={gainTone(s.equity.shortTerm)} />
        <Stat k="Long-term equity" v={money(s.equity.longTerm)} tone={gainTone(s.equity.longTerm)} />
        <Stat k="Estimated tax on gains" v={money(s.totalTax)} />
      </div>
      <div className={`${card} text-xs text-slate-300 space-y-1`}>
        <div>Long-term equity gains up to {money(s.equity.exemption)} a year are tax-free. You have used {money(s.equity.exemptionUsed)} of it.</div>
        <div>Taxable: {money(s.equity.taxableShort)} short-term at 20% and {money(s.equity.taxableLong)} long-term at 12.5%. Tax {money(s.equity.tax)}.</div>
        {s.equity.carryForwardLoss > 0 && <div>Unused loss of {money(s.equity.carryForwardLoss)} can be carried forward for 8 years if you file on time.</div>}
        {s.slabIncome > 0 && <div>{money(s.slabIncome)} of gains (debt and short-term gold) are taxed at your slab rate. They are added to your income in the planner.</div>}
      </div>
      {data.warnings.length > 0 && <div className="rounded-lg px-3 py-2 text-xs border bg-amber-500/10 border-amber-500/30 text-amber-200 space-y-1">{data.warnings.map((w: string) => <div key={w}>{w}</div>)}</div>}
      <div className="flex justify-between items-center"><h3 className="text-white font-semibold">Sales in {data.label}</h3>{data.rows.length > 0 && <button className={btn} onClick={download}><Download className="w-4 h-4" /> CSV</button>}</div>
      {data.rows.length === 0 ? <div className={`${card} text-sm text-slate-400`}>No sales in this year.</div> : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-900 text-slate-400"><tr>{['Security', 'Bought', 'Sold', 'Qty', 'Cost', 'Proceeds', 'Gain', 'Term'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{data.rows.map((r: any, i: number) => (
              <tr key={i} className="border-t border-slate-800 text-slate-200">
                <td className="px-3 py-2">{r.name}</td><td className="px-3 py-2">{formatDate(r.buyDate)}</td><td className="px-3 py-2">{formatDate(r.sellDate)}</td><td className="px-3 py-2">{r.quantity}</td>
                <td className="px-3 py-2">{money(r.buyValue)}</td><td className="px-3 py-2">{money(r.sellValue)}</td><td className={`px-3 py-2 font-semibold ${gainTone(r.gain)}`}>{money(r.gain)}</td><td className="px-3 py-2">{r.term === 'LONG' ? 'Long' : 'Short'}{r.slab ? ' (slab)' : ''}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      <Notes items={data.assumptions} />
    </div>
  );
};

const HarvestTab: React.FC<{ fy: number }> = ({ fy }) => {
  const { data, loading, error } = useApi(() => api.getTaxHarvest(fy), [fy]);
  if (loading) return <Loading />;
  if (error) return <div className="rounded-lg px-3 py-2 text-xs border bg-rose-500/10 border-rose-500/30 text-rose-300">{error}</div>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <Stat k="Tax-free limit left this year" v={money(data.exemptionLeft)} />
        <Stat k="Used so far" v={money(data.exemptionUsed)} />
        <Stat k="Taxable equity gains so far" v={money(data.taxableEquityGainsSoFar)} />
      </div>
      {data.ideas.length > 0 ? <div className={`${card} space-y-2 text-sm text-slate-200`}>{data.ideas.map((x: string) => <div key={x}>• {x}</div>)}</div> : <div className={`${card} text-sm text-slate-400`}>No ideas right now.</div>}
      <h3 className="text-white font-semibold">What you hold</h3>
      {data.holdings.length === 0 ? <div className={`${card} text-sm text-slate-400`}>No open holdings with a price yet.</div> : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-900 text-slate-400"><tr>{['Holding', 'Cost', 'Value', 'Unrealised', 'Long-term part', 'Short-term part'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{data.holdings.map((h: any) => (
              <tr key={h.securityId} className="border-t border-slate-800 text-slate-200">
                <td className="px-3 py-2">{h.name}{h.nearLongTerm ? <span className="text-amber-300"> · long-term in {h.nearLongTerm.inDays}d</span> : ''}</td>
                <td className="px-3 py-2">{money(h.cost)}</td><td className="px-3 py-2">{money(h.value)}</td>
                <td className={`px-3 py-2 font-semibold ${gainTone(h.unrealisedGain)}`}>{money(h.unrealisedGain)}</td>
                <td className={`px-3 py-2 ${gainTone(h.longTermGain)}`}>{money(h.longTermGain)}</td><td className={`px-3 py-2 ${gainTone(h.shortTermGain)}`}>{money(h.shortTermGain)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500">Selling to use the tax-free limit and buying back costs brokerage and may change the price you get, so weigh that against the saving.</p>
    </div>
  );
};

const FIELDS: Array<[string, string, string]> = [
  ['grossIncome', 'Yearly income (salary and other, before deductions)', ''], ['ded80cManual', 'Other 80C savings (ELSS, tuition, home loan principal…)', 'EPF, PPF and life insurance are picked up automatically'],
  ['ded80dManual', 'Other health insurance premium (80D)', 'Health policies in Insurance are picked up automatically'], ['npsSelf', 'Your own NPS contribution (80CCD(1B))', ''],
  ['npsEmployer', "Employer's NPS contribution", 'Counts in both regimes'], ['homeLoanInterest', 'Home loan interest (old regime, up to ₹2,00,000)', ''],
  ['hraExemption', 'HRA exemption (old regime)', ''], ['otherDeductions', 'Other old-regime deductions (80G, 80TTA…)', ''],
];

const PlannerTab: React.FC<{ fy: number }> = ({ fy }) => {
  const { data, loading, error, load } = useApi(() => api.getTaxPlanner(fy), [fy]);
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [useDetected, setUseDetected] = useState(true);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (data) { const f: Record<string, string> = {}; FIELDS.forEach(([k]) => { f[k] = data.profile[k] ? String(data.profile[k]) : ''; }); if (!data.profile.saved && data.detected.income) f.grossIncome = String(Math.round(data.detected.income)); setForm(f); setUseDetected(data.profile.useDetected); } }, [data]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body: Record<string, unknown> = { useDetected };
    FIELDS.forEach(([k]) => { body[k] = Number(form![k]) || 0; });
    const res: any = await api.saveTaxProfile(fy, body);
    if (!res.success) { setMsg(res.error?.message || 'Could not save.'); return; }
    setMsg('Saved.'); load();
  };
  if (loading && !data) return <Loading />;
  if (error) return <div className="rounded-lg px-3 py-2 text-xs border bg-rose-500/10 border-rose-500/30 text-rose-300">{error}</div>;
  if (!data || !form) return null;
  const R = data.regimes;
  return (
    <div className="space-y-4">
      {data.needsIncome ? <div className={`${card} text-sm text-slate-300`}>Enter your yearly income below to see the tax under both regimes.</div> : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(['NEW', 'OLD'] as const).map((k) => (
            <div key={k} className={`${card} space-y-1 ${data.better === k ? 'border-emerald-500/50' : ''}`}>
              <div className="flex justify-between"><span className="text-white font-semibold">{k === 'NEW' ? 'New regime' : 'Old regime'}</span>{data.better === k && <span className="text-xs text-emerald-300">Better for you</span>}</div>
              <div className="text-2xl font-bold text-white">{money(R[k].totalTax)}</div>
              <div className="text-xs text-slate-400">Taxable income {money(R[k].taxableIncome)} · {R[k].effectiveRate}% of income</div>
              <div className="text-xs text-slate-500">Deductions {money(R[k].standardDeduction + R[k].deductionsUsed)}{R[k].rebate ? ` · rebate ${money(R[k].rebate)}` : ''}{R[k].specialTax ? ` · includes ${money(R[k].specialTax)} on capital gains` : ''}</div>
            </div>
          ))}
        </div>
      )}
      {!data.needsIncome && <div className={`${card} text-sm text-slate-200`}>The {data.better === 'NEW' ? 'new' : 'old'} regime saves you {money(data.savings)} this year.</div>}

      {data.opportunities.length > 0 && (
        <div className={`${card} space-y-2`}>
          <h3 className="text-white font-semibold text-sm">Ways to save tax (old regime)</h3>
          {data.opportunities.map((o: any) => <div key={o.key} className="text-xs text-slate-300"><span className="text-white font-medium">{o.label}</span>: {money(o.room)} of room could save {money(o.taxSaved)}. <span className="text-slate-500">{o.tip}</span></div>)}
          {data.better === 'NEW' && <div className="text-xs text-slate-500">These only help if you choose the old regime.</div>}
        </div>
      )}
      {data.advanceTax.length > 0 && (
        <div className={`${card} space-y-1`}>
          <h3 className="text-white font-semibold text-sm">Advance tax</h3>
          {data.advanceTax.map((a: any) => <div key={a.date} className="text-xs text-slate-300 flex justify-between"><span>By {formatDate(a.date)} ({a.cumulativePercent}%)</span><span>{money(a.cumulativeAmount)} paid in total</span></div>)}
        </div>
      )}

      <form onSubmit={save} className={`${card} space-y-3`}>
        <h3 className="text-white font-semibold text-sm">Your numbers for {data.label}</h3>
        {FIELDS.map(([k, label, hint]) => (
          <label key={k} className="block text-xs text-slate-400 space-y-1"><span>{label}</span>
            <input className={input} type="number" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            {hint && <span className="text-slate-500">{hint}</span>}</label>
        ))}
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={useDetected} onChange={(e) => setUseDetected(e.target.checked)} />Count my EPF/PPF contributions and insurance premiums automatically ({money(data.detected.epfPpf + data.detected.lifePremium)} for 80C, {money(data.detected.healthPremium)} for 80D)</label>
        <div className="flex items-center gap-3"><button className={btn}>Save and recalculate</button>{msg && <span className="text-xs text-slate-400">{msg}</span>}</div>
      </form>
      <Notes items={data.assumptions} />
    </div>
  );
};

export const TaxView: React.FC = () => {
  const [fy, setFy] = useState(thisFy());
  const [tab, setTab] = useState<'planner' | 'gains' | 'harvest'>('planner');
  const years = Array.from({ length: 5 }, (_, i) => thisFy() - i);
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800/80">
        <div><h2 className="text-2xl font-bold text-white tracking-tight">Tax</h2><p className="text-sm text-slate-400">Capital gains from your investments, the old and new regime side by side, and ways to pay less.</p></div>
        <select className={`${input} !w-auto`} value={fy} onChange={(e) => setFy(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{fyText(y)}</option>)}</select>
      </div>
      <div className="flex gap-2">
        {([['planner', 'Tax planner'], ['gains', 'Capital gains'], ['harvest', 'Save tax on gains']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 rounded-xl text-xs font-semibold ${tab === k ? 'bg-indigo-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>{l}</button>
        ))}
      </div>
      {tab === 'planner' && <PlannerTab fy={fy} />}
      {tab === 'gains' && <GainsTab fy={fy} />}
      {tab === 'harvest' && <HarvestTab fy={fy} />}
    </div>
  );
};
