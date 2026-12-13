import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatINR } from '../../lib/formatters';
import { BellRing, Plus, RefreshCw, X, Repeat, AlertTriangle, Sparkles } from 'lucide-react';

type Cycle = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
const CYCLES: Array<[Cycle, string]> = [['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['QUARTERLY', 'Every 3 months'], ['HALF_YEARLY', 'Every 6 months'], ['YEARLY', 'Yearly']];
const METHODS: Array<[string, string]> = [['UPI', 'UPI autopay'], ['CARD', 'Card autopay'], ['AUTOPAY', 'Bank autopay / NACH'], ['OTHER', 'Other']];
const REMIND: Array<[number, string]> = [[0, 'No reminder'], [1, '1 day before'], [3, '3 days before'], [5, '5 days before'], [7, '7 days before']];
const label = <T extends string>(list: Array<[T, string]>, k: string) => list.find((x) => x[0] === k)?.[1] ?? k;

const dueText = (days: number | null) => (days == null ? 'No date yet' : days < 0 ? 'Overdue' : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `In ${days} days`);
const dueTone = (days: number | null) => (days == null ? 'text-slate-400' : days <= 3 ? 'text-amber-300' : days <= 7 ? 'text-sky-300' : 'text-slate-300');

const emptyForm = { id: '', name: '', amount: '', cycle: 'MONTHLY', paymentMethod: 'UPI', nextDue: '', remindDays: 3 };

export const SubscriptionsView: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState<typeof emptyForm | null>(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const res: any = await api.getSubscriptions();
    if (res.success) { setData(res.data); setError(''); } else setError(res.error?.message || 'Could not load your subscriptions.');
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (id: string, fn: () => Promise<any>) => {
    setBusy(id);
    const res = await fn();
    setBusy('');
    if (!res.success) setError(res.error?.message || 'That did not work.'); else { setError(''); await load(); }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const amount = Number(form.amount);
    if (!form.name.trim() || !(amount > 0)) { setFormError('Enter a name and the amount charged each time.'); return; }
    const body = { name: form.name.trim(), amount, cycle: form.cycle, paymentMethod: form.paymentMethod, nextDue: form.nextDue || null, remindDays: form.remindDays };
    const res: any = form.id ? await api.updateSubscription(form.id, body) : await api.addSubscription(body);
    if (!res.success) { setFormError(res.error?.message || 'Could not save.'); return; }
    setForm(null); setFormError(''); load();
  };

  const subs: any[] = data?.subscriptions || [];
  const active = subs.filter((s) => s.status === 'ACTIVE').sort((a, b) => (a.daysUntil ?? 9999) - (b.daysUntil ?? 9999));
  const inactive = subs.filter((s) => s.status !== 'ACTIVE');
  const soon = active.filter((s) => s.daysUntil != null && s.daysUntil >= 0 && s.daysUntil <= Math.max(3, s.remindDays || 0));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800/80">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">Subscriptions & autopays</h2>
          <p className="text-sm text-slate-400">Found automatically from your transactions, or add your own. You get a reminder before each renewal.</p>
        </div>
        <button onClick={() => { setForm({ ...emptyForm }); setFormError(''); }} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-md shadow-indigo-500/20">
          <Plus className="w-4 h-4" /> Add subscription
        </button>
      </div>

      {error && <div className="rounded-lg px-3 py-2 text-xs border bg-rose-500/10 border-rose-500/30 text-rose-300">{error}</div>}

      {loading && !data ? (
        <div className="flex items-center justify-center py-24 text-slate-400"><RefreshCw className="w-6 h-6 animate-spin text-indigo-500 mr-2" />Loading…</div>
      ) : data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {[['Active', String(data.totals.activeCount)], ['Per month', formatINR(data.totals.monthly, false)], ['Per year', formatINR(data.totals.yearly, false)]].map(([k, v]) => (
              <div key={k} className="p-4 rounded-xl bg-slate-900/60 border border-slate-800"><div className="text-slate-400">{k}</div><div className="text-xl font-bold text-white mt-1">{v}</div></div>
            ))}
          </div>

          {soon.length > 0 && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2">
              <div className="flex items-center gap-2 text-amber-300 text-sm font-semibold"><BellRing className="w-4 h-4" />Coming up</div>
              {soon.map((s) => (
                <div key={s.id} className="flex justify-between text-xs text-slate-200"><span>{s.name} · {formatDate(s.nextDue)} ({dueText(s.daysUntil)})</span><span className="font-semibold">{formatINR(s.amount, false)}</span></div>
              ))}
              <p className="text-[11px] text-slate-400">Keep enough balance in the account these are charged to.</p>
            </div>
          )}

          {data.leaks?.length > 0 && (
            <div className="space-y-2">
              {data.leaks.map((l: any, i: number) => (
                <div key={i} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs flex gap-2">
                  <AlertTriangle className={`w-4 h-4 shrink-0 ${l.severity === 'watch' ? 'text-amber-400' : 'text-sky-400'}`} />
                  <div><div className="text-white font-semibold">{l.title}</div><div className="text-slate-400">{l.detail}</div></div>
                </div>
              ))}
            </div>
          )}

          <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden">
            {active.length === 0 ? (
              <div className="text-center py-16 text-slate-500 text-xs">Nothing here yet. Add one, or keep recording transactions and we will find the repeating ones.</div>
            ) : (
              <div className="divide-y divide-slate-800/60">
                {active.map((s) => (
                  <div key={s.id} className="p-4 text-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center"><Repeat className="w-4 h-4" /></div>
                      <div>
                        <div className="text-white font-bold text-sm">{s.name}</div>
                        <div className="text-slate-400">{label(CYCLES, s.cycle)} · {label(METHODS, s.paymentMethod)}{s.source === 'DETECTED' ? ' · found automatically' : ''}</div>
                        <div className="text-slate-500">Next charge {s.nextDue ? formatDate(s.nextDue) : 'not known'}{s.lastCharged ? ` · last charged ${formatDate(s.lastCharged)}` : ''}</div>
                        <div className="text-slate-500 flex items-center gap-1"><BellRing className="w-3 h-3" />{s.remindDays ? `Reminder ${s.remindDays} day${s.remindDays === 1 ? '' : 's'} before` : 'No reminder'}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 md:justify-end">
                      <div className="text-right">
                        <div className="text-white font-bold text-sm">{formatINR(s.amount, false)}</div>
                        <div className={dueTone(s.daysUntil)}>{dueText(s.daysUntil)}</div>
                        {s.previousAmount != null && <div className="text-amber-300">was {formatINR(s.previousAmount, false)}</div>}
                      </div>
                      <div className="flex gap-1.5">
                        <button onClick={() => { setForm({ id: s.id, name: s.name, amount: String(s.amount), cycle: s.cycle, paymentMethod: s.paymentMethod, nextDue: s.nextDue || '', remindDays: s.remindDays }); setFormError(''); }} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200">Edit</button>
                        <button disabled={busy === s.id} onClick={() => act(s.id, () => api.updateSubscription(s.id, { status: 'PAUSED' }))} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200">Pause</button>
                        <button disabled={busy === s.id} onClick={() => act(s.id, () => api.updateSubscription(s.id, { status: 'CANCELLED' }))} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200">Cancelled</button>
                        <button disabled={busy === s.id} onClick={() => { if (confirm(`Remove ${s.name} from the list?`)) act(s.id, () => api.removeSubscription(s.id)); }} className="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20">Remove</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {data.suggestions?.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4 space-y-3">
              <div className="flex items-center gap-2 text-white text-sm font-semibold"><Sparkles className="w-4 h-4 text-indigo-400" />We think these repeat. Are they subscriptions?</div>
              {data.suggestions.map((g: any) => (
                <div key={g.key} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div><span className="text-white font-semibold">{g.name}</span> <span className="text-slate-400">{formatINR(g.amount, false)} · {label(CYCLES, g.cycle)} · seen {g.occurrences} times, last {formatDate(g.lastCharged)}</span></div>
                  <div className="flex gap-1.5">
                    <button disabled={busy === g.key} onClick={() => act(g.key, () => api.addSubscription({ name: g.name, amount: g.amount, cycle: g.cycle, paymentMethod: g.paymentMethod, key: g.key, source: 'DETECTED' }))} className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white">Track it</button>
                    <button disabled={busy === g.key} onClick={() => act(g.key, () => api.dismissSubscriptionSuggestion({ key: g.key, name: g.name, amount: g.amount, cycle: g.cycle }))} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200">Not one</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {inactive.length > 0 && (
            <div className="rounded-2xl border border-slate-800 p-4 space-y-2 text-xs">
              <div className="text-slate-400 font-semibold">Paused or cancelled</div>
              {inactive.map((s) => (
                <div key={s.id} className="flex justify-between items-center text-slate-300">
                  <span>{s.name} · {formatINR(s.amount, false)} · {s.status === 'PAUSED' ? 'Paused' : 'Cancelled'}</span>
                  <button disabled={busy === s.id} onClick={() => act(s.id, () => api.updateSubscription(s.id, { status: 'ACTIVE' }))} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700">Turn on</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {form && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={save} className="glass-panel w-full max-w-md rounded-2xl p-6 border border-slate-700 shadow-2xl space-y-3.5 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="font-bold text-white text-base">{form.id ? 'Edit subscription' : 'Add subscription'}</h3>
              <button type="button" onClick={() => setForm(null)} className="p-1 text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>
            {formError && <div className="rounded-lg px-3 py-2 border bg-rose-500/10 border-rose-500/30 text-rose-300">{formError}</div>}
            <div><label className="block text-slate-300 mb-1">Name *</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Netflix, gym, insurance…" className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="block text-slate-300 mb-1">Amount each time (₹) *</label><input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white" /></div>
              <div><label className="block text-slate-300 mb-1">Repeats</label><select value={form.cycle} onChange={(e) => setForm({ ...form, cycle: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white">{CYCLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="block text-slate-300 mb-1">Paid by</label><select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white">{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
              <div><label className="block text-slate-300 mb-1">Next charge date</label><input type="date" value={form.nextDue} onChange={(e) => setForm({ ...form, nextDue: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white" /></div>
            </div>
            <div><label className="block text-slate-300 mb-1">Remind me</label><select value={form.remindDays} onChange={(e) => setForm({ ...form, remindDays: Number(e.target.value) })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white">{REMIND.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div className="pt-3 flex justify-end gap-2 border-t border-slate-800">
              <button type="button" onClick={() => setForm(null)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">Save</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
