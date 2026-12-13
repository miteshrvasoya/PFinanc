import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatINR } from '../../lib/formatters';
import { Plus, RefreshCw, X, Trash2 } from 'lucide-react';

const card = 'p-4 rounded-xl bg-slate-900/60 border border-slate-800';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500';
const btn = 'flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-md shadow-indigo-500/20';
const ghost = 'px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800';

function Header({ title, sub, action }: { title: string; sub: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800/80">
      <div><h2 className="text-2xl font-bold text-white tracking-tight">{title}</h2><p className="text-sm text-slate-400">{sub}</p></div>
      {action}
    </div>
  );
}
const Err = ({ msg }: { msg: string }) => (msg ? <div className="rounded-lg px-3 py-2 text-xs border bg-rose-500/10 border-rose-500/30 text-rose-300">{msg}</div> : null);
const Loading = () => <div className="flex items-center justify-center py-24 text-slate-400"><RefreshCw className="w-6 h-6 animate-spin text-indigo-500 mr-2" />Loading…</div>;
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="block text-xs text-slate-400 space-y-1"><span>{label}</span>{children}</label>;
function Modal({ title, onClose, onSubmit, error, children }: { title: string; onClose: () => void; onSubmit: (e: React.FormEvent) => void; error: string; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <form onSubmit={onSubmit} className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between"><h3 className="text-white font-semibold">{title}</h3><button type="button" onClick={onClose}><X className="w-4 h-4 text-slate-400" /></button></div>
        {children}
        {error && <div className="text-xs text-rose-300">{error}</div>}
        <button className={`${btn} w-full justify-center`}>Save</button>
      </form>
    </div>
  );
}
function useLoad(fn: () => Promise<any>, msg: string) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    const res = await fn();
    if (res.success) { setData(res.data); setError(''); } else setError(res.error?.message || msg);
    setLoading(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  return { data, loading, error, setError, load };
}

// ── Goals ────────────────────────────────────────────────────────────────────
const PACE: Record<string, [string, string]> = {
  ACHIEVED: ['Goal reached', 'text-emerald-300'], ON_TRACK: ['On track', 'text-emerald-300'], BEHIND: ['Behind pace', 'text-amber-300'],
  NOT_STARTED: ['Not started', 'text-slate-400'], NO_DEADLINE: ['No deadline', 'text-slate-400'],
};

export const GoalsView: React.FC = () => {
  const { data, loading, error, setError, load } = useLoad(() => api.getGoals(), 'Could not load your goals.');
  const [form, setForm] = useState<any>(null);
  const [add, setAdd] = useState<any>(null);
  const [formError, setFormError] = useState('');

  const saveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { name: form.name, targetAmount: Number(form.targetAmount), targetDate: form.targetDate || null, startingAmount: Number(form.startingAmount) || 0 };
    const res: any = form.id ? await api.updateGoal(form.id, body) : await api.addGoal(body);
    if (!res.success) { setFormError(res.error?.message || 'Could not save.'); return; }
    setForm(null); load();
  };
  const saveContribution = async (e: React.FormEvent) => {
    e.preventDefault();
    const res: any = await api.addGoalContribution(add.id, { amount: Number(add.amount), note: add.note || undefined });
    if (!res.success) { setFormError(res.error?.message || 'Could not save.'); return; }
    setAdd(null); load();
  };
  const remove = async (id: string) => {
    if (!window.confirm('Delete this goal and its history?')) return;
    const res: any = await api.removeGoal(id);
    if (!res.success) setError(res.error?.message || 'Could not delete.'); else load();
  };

  return (
    <div className="space-y-6">
      <Header title="Savings goals" sub="Set a target, put money towards it, and see if you are on pace." action={<button className={btn} onClick={() => { setForm({ name: '', targetAmount: '', targetDate: '', startingAmount: '' }); setFormError(''); }}><Plus className="w-4 h-4" /> New goal</button>} />
      <Err msg={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {[['Active goals', String(data.totals.activeCount)], ['Saved so far', formatINR(data.totals.saved, false)], ['Needed per month', formatINR(data.totals.neededPerMonth, false)]].map(([k, v]) => (
              <div key={k} className={card}><div className="text-slate-400">{k}</div><div className="text-xl font-bold text-white mt-1">{v}</div></div>
            ))}
          </div>
          {data.goals.length === 0 && <div className={`${card} text-sm text-slate-400`}>No goals yet. Try an emergency fund, a vacation or a down payment.</div>}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {data.goals.map((g: any) => {
              const [paceText, paceTone] = PACE[g.pace] || ['', ''];
              return (
                <div key={g.id} className={`${card} space-y-3`}>
                  <div className="flex items-start justify-between gap-2">
                    <div><div className="text-white font-semibold">{g.name}</div><div className={`text-xs ${paceTone}`}>{paceText}{g.targetDate ? ` · by ${formatDate(g.targetDate)}` : ''}</div></div>
                    <button onClick={() => remove(g.id)} aria-label="Delete goal"><Trash2 className="w-4 h-4 text-slate-500 hover:text-rose-400" /></button>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden"><div className="h-full bg-indigo-500" style={{ width: `${g.percent}%` }} /></div>
                  <div className="flex justify-between text-xs text-slate-300"><span>{formatINR(g.saved, false)} of {formatINR(g.targetAmount, false)}</span><span>{g.percent}%</span></div>
                  {!g.achieved && (
                    <div className="text-xs text-slate-400 space-y-0.5">
                      {g.neededPerMonth != null && <div>Needs {formatINR(g.neededPerMonth, false)} a month to finish on time.</div>}
                      {g.projectedDate && <div>At your recent pace: {formatDate(g.projectedDate)}.</div>}
                    </div>
                  )}
                  <button className={ghost} onClick={() => { setAdd({ id: g.id, name: g.name, amount: '', note: '' }); setFormError(''); }}>Add money</button>
                </div>
              );
            })}
          </div>
        </>
      )}
      {form && (
        <Modal title={form.id ? 'Edit goal' : 'New goal'} onClose={() => setForm(null)} onSubmit={saveGoal} error={formError}>
          <Field label="Name"><input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Target amount (₹)"><input className={input} type="number" value={form.targetAmount} onChange={(e) => setForm({ ...form, targetAmount: e.target.value })} /></Field>
          <Field label="Target date (optional)"><input className={input} type="date" value={form.targetDate} onChange={(e) => setForm({ ...form, targetDate: e.target.value })} /></Field>
          <Field label="Already saved (₹, optional)"><input className={input} type="number" value={form.startingAmount} onChange={(e) => setForm({ ...form, startingAmount: e.target.value })} /></Field>
        </Modal>
      )}
      {add && (
        <Modal title={`Add to ${add.name}`} onClose={() => setAdd(null)} onSubmit={saveContribution} error={formError}>
          <Field label="Amount (₹)"><input className={input} type="number" value={add.amount} onChange={(e) => setAdd({ ...add, amount: e.target.value })} /></Field>
          <Field label="Note (optional)"><input className={input} value={add.note} onChange={(e) => setAdd({ ...add, note: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
};

// ── Insurance ────────────────────────────────────────────────────────────────
const TYPES: Array<[string, string]> = [['TERM', 'Term life'], ['LIFE', 'Life'], ['HEALTH', 'Health'], ['MOTOR', 'Motor'], ['HOME', 'Home'], ['TRAVEL', 'Travel'], ['OTHER', 'Other']];
const CYCLES: Array<[string, string]> = [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Every 3 months'], ['HALF_YEARLY', 'Every 6 months'], ['YEARLY', 'Yearly'], ['SINGLE', 'One-time']];
const nameOf = (list: Array<[string, string]>, k: string) => list.find((x) => x[0] === k)?.[1] ?? k;
const emptyPolicy = { id: '', policyType: 'HEALTH', insurer: '', policyName: '', policyNumber: '', sumAssured: '', premiumAmount: '', premiumCycle: 'YEARLY', nextPremiumDate: '', nominee: '', remindDays: 7 };

export const InsuranceView: React.FC = () => {
  const { data, loading, error, setError, load } = useLoad(() => api.getInsurance(), 'Could not load your policies.');
  const [form, setForm] = useState<any>(null);
  const [formError, setFormError] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { policyType: form.policyType, insurer: form.insurer, policyName: form.policyName || null, policyNumber: form.policyNumber || undefined, sumAssured: form.sumAssured ? Number(form.sumAssured) : null, premiumAmount: Number(form.premiumAmount), premiumCycle: form.premiumCycle, nextPremiumDate: form.nextPremiumDate || null, nominee: form.nominee || null, remindDays: Number(form.remindDays) };
    const res: any = form.id ? await api.updateInsurance(form.id, body) : await api.addInsurance(body);
    if (!res.success) { setFormError(res.error?.message || 'Could not save.'); return; }
    setForm(null); load();
  };
  const act = async (fn: () => Promise<any>) => { const res = await fn(); if (!res.success) setError(res.error?.message || 'That did not work.'); else load(); };

  return (
    <div className="space-y-6">
      <Header title="Insurance" sub="Every policy, its premium date and cover, in one place. You get a reminder before each premium." action={<button className={btn} onClick={() => { setForm({ ...emptyPolicy }); setFormError(''); }}><Plus className="w-4 h-4" /> Add policy</button>} />
      <Err msg={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[['Active policies', String(data.totals.activeCount)], ['Premiums per year', formatINR(data.totals.yearlyPremium, false)], ['Life cover', formatINR(data.totals.lifeCover, false)], ['Health cover', formatINR(data.totals.healthCover, false)]].map(([k, v]) => (
              <div key={k} className={card}><div className="text-slate-400">{k}</div><div className="text-xl font-bold text-white mt-1">{v}</div></div>
            ))}
          </div>
          {data.policies.length === 0 && <div className={`${card} text-sm text-slate-400`}>No policies yet. Add your health, term and vehicle insurance to track premiums and cover.</div>}
          <div className="space-y-3">
            {data.policies.map((p: any) => (
              <div key={p.id} className={`${card} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
                <div>
                  <div className="text-white font-semibold">{p.insurer}{p.policyName ? ` · ${p.policyName}` : ''}</div>
                  <div className="text-xs text-slate-400">{nameOf(TYPES, p.policyType)}{p.policyNumber ? ` · ${p.policyNumber}` : ''}{p.sumAssured ? ` · cover ${formatINR(p.sumAssured, false)}` : ''}{p.nominee ? ` · nominee ${p.nominee}` : ''}</div>
                  <div className="text-xs text-slate-300 mt-1">{formatINR(p.premiumAmount, false)} {nameOf(CYCLES, p.premiumCycle).toLowerCase()}{p.nextPremiumDate ? ` · next ${formatDate(p.nextPremiumDate)}` : ''}{p.daysUntilPremium != null ? ` (${p.daysUntilPremium < 0 ? 'overdue' : `in ${p.daysUntilPremium} days`})` : ''}{p.status !== 'ACTIVE' ? ` · ${p.status.toLowerCase()}` : ''}</div>
                </div>
                <div className="flex gap-2">
                  {p.status === 'ACTIVE' && p.nextPremiumDate && <button className={ghost} onClick={() => act(() => api.markInsurancePaid(p.id))}>Mark paid</button>}
                  <button className={ghost} onClick={() => { setForm({ ...emptyPolicy, ...p, policyName: p.policyName || '', policyNumber: '', sumAssured: p.sumAssured ?? '', nextPremiumDate: p.nextPremiumDate || '', nominee: p.nominee || '' }); setFormError(''); }}>Edit</button>
                  <button className={ghost} onClick={() => { if (window.confirm('Delete this policy?')) act(() => api.removeInsurance(p.id)); }}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {form && (
        <Modal title={form.id ? 'Edit policy' : 'Add policy'} onClose={() => setForm(null)} onSubmit={save} error={formError}>
          <Field label="Type"><select className={input} value={form.policyType} onChange={(e) => setForm({ ...form, policyType: e.target.value })}>{TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Insurer"><input className={input} value={form.insurer} onChange={(e) => setForm({ ...form, insurer: e.target.value })} /></Field>
          <Field label="Plan name (optional)"><input className={input} value={form.policyName} onChange={(e) => setForm({ ...form, policyName: e.target.value })} /></Field>
          <Field label="Policy number (only the last 4 are kept)"><input className={input} value={form.policyNumber} onChange={(e) => setForm({ ...form, policyNumber: e.target.value })} /></Field>
          <Field label="Cover amount (₹)"><input className={input} type="number" value={form.sumAssured} onChange={(e) => setForm({ ...form, sumAssured: e.target.value })} /></Field>
          <Field label="Premium (₹)"><input className={input} type="number" value={form.premiumAmount} onChange={(e) => setForm({ ...form, premiumAmount: e.target.value })} /></Field>
          <Field label="Paid"><select className={input} value={form.premiumCycle} onChange={(e) => setForm({ ...form, premiumCycle: e.target.value })}>{CYCLES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Next premium date"><input className={input} type="date" value={form.nextPremiumDate} onChange={(e) => setForm({ ...form, nextPremiumDate: e.target.value })} /></Field>
          <Field label="Nominee (optional)"><input className={input} value={form.nominee} onChange={(e) => setForm({ ...form, nominee: e.target.value })} /></Field>
          <Field label="Remind me"><select className={input} value={form.remindDays} onChange={(e) => setForm({ ...form, remindDays: Number(e.target.value) })}>{[[0, 'No reminder'], [3, '3 days before'], [7, '7 days before'], [15, '15 days before'], [30, '30 days before']].map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        </Modal>
      )}
    </div>
  );
};

// ── Money calendar, health score and cards ───────────────────────────────────
const KIND: Record<string, string> = { SUBSCRIPTION: 'Subscription', LOAN: 'Loan EMI', RENT: 'Rent', INSURANCE: 'Insurance', CARD: 'Card bill', FD: 'FD maturity' };
const scoreTone = (s: number | null) => (s == null ? 'text-slate-400' : s >= 70 ? 'text-emerald-300' : s >= 40 ? 'text-amber-300' : 'text-rose-300');

export const CalendarView: React.FC = () => {
  const [days, setDays] = useState(45);
  const cal = useLoad(() => api.getCalendar(45), 'Could not load upcoming payments.');
  const health = useLoad(() => api.getHealthScore(), 'Could not load your health score.');
  const cards = useLoad(() => api.getCards(), 'Could not load your cards.');
  const [form, setForm] = useState<any>(null);
  const [formError, setFormError] = useState('');

  const saveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const res: any = await api.saveCard(form.accountId, { creditLimit: form.creditLimit ? Number(form.creditLimit) : null, statementDay: form.statementDay ? Number(form.statementDay) : null, dueDay: form.dueDay ? Number(form.dueDay) : null, remindDays: Number(form.remindDays) });
    if (!res.success) { setFormError(res.error?.message || 'Could not save.'); return; }
    setForm(null); cards.load(); cal.load();
  };
  const items: any[] = (cal.data?.items || []).filter((i: any) => i.daysUntil <= days);
  const h = health.data;

  return (
    <div className="space-y-6">
      <Header title="Money calendar" sub="Everything you have to pay or expect to receive, plus a check-up of your money habits." />
      <Err msg={cal.error || health.error || cards.error} />

      {h && (
        <div className={`${card} space-y-3`}>
          <div className="flex items-end justify-between"><div><div className="text-xs text-slate-400">Financial health</div><div className={`text-3xl font-bold ${scoreTone(h.overall)}`}>{h.overall ?? '–'}<span className="text-sm text-slate-400"> / 100 · {h.grade}</span></div></div></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {h.parts.map((p: any) => (
              <div key={p.key} className="rounded-lg bg-slate-950/60 border border-slate-800 p-3 text-xs space-y-1">
                <div className="flex justify-between"><span className="text-white font-medium">{p.label}</span><span className={scoreTone(p.score)}>{p.score ?? 'n/a'}</span></div>
                <div className="text-slate-300">{p.value}</div>
                {p.tip && <div className="text-slate-500">{p.tip}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {cal.loading && !cal.data ? <Loading /> : cal.data && (
        <>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="grid grid-cols-3 gap-3 text-xs flex-1">
              {[['To pay', formatINR(cal.data.totals.out, false)], ['To receive', formatINR(cal.data.totals.in, false)], ['Overdue', String(cal.data.totals.overdue)]].map(([k, v]) => (
                <div key={k} className={card}><div className="text-slate-400">{k}</div><div className="text-lg font-bold text-white mt-1">{v}</div></div>
              ))}
            </div>
            <select className={`${input} !w-auto`} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 15, 30, 45].map((d) => <option key={d} value={d}>Next {d} days</option>)}</select>
          </div>
          {items.length === 0 && <div className={`${card} text-sm text-slate-400`}>Nothing coming up in this period.</div>}
          <div className="space-y-2">
            {items.map((i) => (
              <div key={`${i.kind}-${i.id}-${i.date}`} className={`${card} flex items-center justify-between gap-3`}>
                <div className="min-w-0"><div className="text-white text-sm font-medium truncate">{i.title}</div><div className="text-xs text-slate-400">{KIND[i.kind]} · {i.detail}</div></div>
                <div className="text-right shrink-0">
                  <div className={`text-sm font-semibold ${i.direction === 'IN' ? 'text-emerald-300' : 'text-white'}`}>{i.direction === 'IN' ? '+' : ''}{formatINR(i.amount, false)}</div>
                  <div className={`text-xs ${i.overdue ? 'text-rose-300' : i.daysUntil <= 3 ? 'text-amber-300' : 'text-slate-400'}`}>{formatDate(i.date)} · {i.overdue ? 'overdue' : i.daysUntil === 0 ? 'today' : `in ${i.daysUntil}d`}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {cards.data && cards.data.cards.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-white font-semibold">Credit cards</h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {cards.data.cards.map((c: any) => (
              <div key={c.accountId} className={`${card} space-y-2`}>
                <div className="flex justify-between"><div className="text-white font-medium">{c.name}{c.last4 ? ` ·· ${c.last4}` : ''}</div><button className={ghost} onClick={() => { setForm({ accountId: c.accountId, name: c.name, creditLimit: c.creditLimit ?? '', statementDay: c.statementDay ?? '', dueDay: c.dueDay ?? '', remindDays: c.remindDays }); setFormError(''); }}>Set up</button></div>
                <div className="text-xs text-slate-300">Owed {formatINR(c.outstanding, false)}{c.creditLimit ? ` of ${formatINR(c.creditLimit, false)}` : ''}{c.utilization != null ? ` · ${c.utilization}% used` : ''}</div>
                {c.utilization != null && <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden"><div className={`h-full ${c.utilizationLevel === 'GOOD' ? 'bg-emerald-500' : c.utilizationLevel === 'WATCH' ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${Math.min(100, c.utilization)}%` }} /></div>}
                <div className="text-xs text-slate-500">{c.nextDue ? `Next due ${formatDate(c.nextDue)}` : 'Add the due day to get reminders.'}{c.utilizationLevel === 'HIGH' ? ' · Using over 60% of the limit can hurt your credit score.' : ''}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      {form && (
        <Modal title={`${form.name} details`} onClose={() => setForm(null)} onSubmit={saveCard} error={formError}>
          <Field label="Credit limit (₹)"><input className={input} type="number" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></Field>
          <Field label="Statement day of month (1–31)"><input className={input} type="number" value={form.statementDay} onChange={(e) => setForm({ ...form, statementDay: e.target.value })} /></Field>
          <Field label="Payment due day of month (1–31)"><input className={input} type="number" value={form.dueDay} onChange={(e) => setForm({ ...form, dueDay: e.target.value })} /></Field>
          <Field label="Remind me"><select className={input} value={form.remindDays} onChange={(e) => setForm({ ...form, remindDays: Number(e.target.value) })}>{[[0, 'No reminder'], [1, '1 day before'], [3, '3 days before'], [5, '5 days before'], [7, '7 days before']].map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        </Modal>
      )}
    </div>
  );
};
