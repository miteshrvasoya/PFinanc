import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';
import { syncDueReminders } from '../background/dueReminders';

const shortDate = (ymd: string | null) => (ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const num = (v: string) => Number(v.replace(/,/g, ''));

function useData(path: string, onData?: (d: any) => void) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async (soft = false) => {
    if (!soft) setLoading(true);
    setError('');
    try { const d = (await apiClient.get(path)).data; setData(d); onData?.(d); }
    catch (e: any) { setError(e?.message || 'Could not load this.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  return { data, loading, refreshing, error, setError, load, setRefreshing };
}

function Shell({ title, onBack, onAdd, addLabel, state, children, sheet }: { title: string; onBack: () => void; onAdd?: () => void; addLabel?: string; state: ReturnType<typeof useData>; children: React.ReactNode; sheet?: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={24} color={colors.onSurface} /></Pressable>
        <Text style={s.title}>{title}</Text>
        <View style={{ flex: 1 }} />
        {onAdd && <Pressable onPress={onAdd} style={s.addBtn} accessibilityLabel={addLabel}><MaterialIcons name="add" size={18} color={colors.onPrimary} /><Text style={s.addText}>Add</Text></Pressable>}
      </View>
      <ScrollView contentContainerStyle={s.body} refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => { state.setRefreshing(true); state.load(true); }} />}>
        {state.loading && <View style={s.center}><ActivityIndicator color={colors.primaryContainer} /></View>}
        {!!state.error && !state.loading && <View style={s.errBox}><MaterialIcons name="error-outline" size={18} color={colors.onErrorContainer} /><Text style={[s.muted, { flex: 1, color: colors.onErrorContainer }]}>{state.error}</Text></View>}
        {state.data && !state.loading && children}
      </ScrollView>
      {sheet}
    </View>
  );
}

function Sheet({ title, error, saving, onCancel, onSave, children }: { title: string; error: string; saving: boolean; onCancel: () => void; onSave: () => void; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={s.sheetWrap}>
      <Pressable style={s.scrim} onPress={() => !saving && onCancel()} />
      <ScrollView style={{ maxHeight: '88%' }} contentContainerStyle={[s.sheet, { paddingBottom: insets.bottom + 16 }]} keyboardShouldPersistTaps="handled">
        <Text style={s.title}>{title}</Text>
        {children}
        {!!error && <Text style={{ color: colors.error, fontSize: 12.5 }}>{error}</Text>}
        <View style={s.actions}>
          <Pressable style={[s.ghost, { flex: 1, alignItems: 'center' }]} onPress={onCancel} disabled={saving}><Text style={s.ghostText}>Cancel</Text></Pressable>
          <Pressable style={[s.ghost, { flex: 1, alignItems: 'center', backgroundColor: colors.primaryContainer }]} onPress={onSave} disabled={saving}>
            {saving ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={[s.ghostText, { color: colors.onPrimary }]}>Save</Text>}
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
const Input = (p: any) => <TextInput style={s.input} placeholderTextColor={colors.outline} {...p} />;
function Chips<T extends string | number>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return <View style={s.chips}>{options.map(([k, l]) => <Pressable key={String(k)} onPress={() => onChange(k)} style={[s.chip, value === k && s.chipOn]}><Text style={[s.chipText, value === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>;
}

// ── Goals ────────────────────────────────────────────────────────────────────
const PACE: Record<string, [string, string]> = { ACHIEVED: ['Goal reached', '#15803d'], ON_TRACK: ['On track', '#15803d'], BEHIND: ['Behind pace', '#b45309'], NOT_STARTED: ['Not started', colors.onSurfaceVariant], NO_DEADLINE: ['No deadline', colors.onSurfaceVariant] };

export const GoalsScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const st = useData('/api/goals');
  const [form, setForm] = useState<any>(null);
  const [add, setAdd] = useState<any>(null);
  const [confirmId, setConfirmId] = useState('');

  const saveGoal = async () => {
    const target = num(form.target);
    if (!form.name.trim()) return setForm({ ...form, error: 'Give the goal a name.' });
    if (!(target > 0)) return setForm({ ...form, error: 'Enter the target amount.' });
    if (form.date.trim() && !isDate(form.date.trim())) return setForm({ ...form, error: 'Use the date format 2027-03-31, or leave it empty.' });
    setForm({ ...form, error: '', saving: true });
    try {
      const body = { name: form.name.trim(), targetAmount: target, targetDate: form.date.trim() || null, startingAmount: form.start ? num(form.start) : 0 };
      if (form.id) await apiClient.patch(`/api/goals/${form.id}`, body); else await apiClient.post('/api/goals', body);
      setForm(null); st.load(true);
    } catch (e: any) { setForm((f: any) => ({ ...f, saving: false, error: e?.message || 'Could not save.' })); }
  };
  const saveAdd = async () => {
    const amount = num(add.amount);
    if (!amount) return setAdd({ ...add, error: 'Enter an amount.' });
    setAdd({ ...add, error: '', saving: true });
    try { await apiClient.post(`/api/goals/${add.id}/contributions`, { amount, note: add.note.trim() || undefined }); setAdd(null); st.load(true); }
    catch (e: any) { setAdd((a: any) => ({ ...a, saving: false, error: e?.message || 'Could not save.' })); }
  };
  const del = async (id: string) => { try { await apiClient.delete(`/api/goals/${id}`); } catch (e: any) { st.setError(e?.message || 'Could not delete.'); } setConfirmId(''); st.load(true); };

  const d = st.data;
  return (
    <Shell title="Savings goals" onBack={onBack} state={st} addLabel="Add a goal" onAdd={() => setForm({ name: '', target: '', date: '', start: '', error: '', saving: false })}
      sheet={<>
        {form && <Sheet title={form.id ? 'Edit goal' : 'New goal'} error={form.error} saving={form.saving} onCancel={() => setForm(null)} onSave={saveGoal}>
          <Input placeholder="Goal (Emergency fund, Vacation…)" value={form.name} onChangeText={(v: string) => setForm({ ...form, name: v, error: '' })} />
          <Input placeholder="Target amount (₹)" keyboardType="decimal-pad" value={form.target} onChangeText={(v: string) => setForm({ ...form, target: v, error: '' })} />
          <Input placeholder="Target date (optional, 2027-03-31)" autoCapitalize="none" value={form.date} onChangeText={(v: string) => setForm({ ...form, date: v, error: '' })} />
          <Input placeholder="Already saved (₹, optional)" keyboardType="decimal-pad" value={form.start} onChangeText={(v: string) => setForm({ ...form, start: v, error: '' })} />
        </Sheet>}
        {add && <Sheet title={`Add to ${add.name}`} error={add.error} saving={add.saving} onCancel={() => setAdd(null)} onSave={saveAdd}>
          <Input placeholder="Amount (₹)" keyboardType="decimal-pad" value={add.amount} onChangeText={(v: string) => setAdd({ ...add, amount: v, error: '' })} />
          <Input placeholder="Note (optional)" value={add.note} onChangeText={(v: string) => setAdd({ ...add, note: v })} />
        </Sheet>}
      </>}>
      {d && <>
        <View style={s.hero}>
          <Text style={s.heroLabel}>Saved towards {d.totals.activeCount} goal{d.totals.activeCount === 1 ? '' : 's'}</Text>
          <Text style={s.heroValue}>{inr(d.totals.saved)}</Text>
          <Text style={s.heroSub}>of {inr(d.totals.target)}{d.totals.neededPerMonth ? ` · ${inr(d.totals.neededPerMonth)} a month needed` : ''}</Text>
        </View>
        {d.goals.length === 0 && <View style={s.card}><Text style={s.body2}>No goals yet. Tap Add to start one: an emergency fund, a trip or a down payment.</Text></View>}
        {d.goals.map((g: any) => {
          const [pt, pc] = PACE[g.pace] || ['', colors.onSurface];
          return (
            <View key={g.id} style={s.card}>
              <View style={s.rowBetween}><View style={{ flex: 1 }}><Text style={s.name}>{g.name}</Text><Text style={[s.muted, { color: pc }]}>{pt}{g.targetDate ? ` · by ${shortDate(g.targetDate)}` : ''}</Text></View><Text style={s.amount}>{g.percent}%</Text></View>
              <View style={s.bar}><View style={[s.barFill, { width: `${Math.min(100, g.percent)}%` }]} /></View>
              <Text style={s.muted}>{inr(g.saved)} of {inr(g.targetAmount)}</Text>
              {!g.achieved && g.neededPerMonth != null && <Text style={s.muted}>Needs {inr(g.neededPerMonth)} a month to finish on time.</Text>}
              {!g.achieved && g.projectedDate && <Text style={s.muted}>At your recent pace: {shortDate(g.projectedDate)}.</Text>}
              {confirmId === g.id ? (
                <View style={s.rowBetween}><Text style={[s.muted, { flex: 1 }]}>Delete this goal and its history?</Text>
                  <Pressable style={s.ghost} onPress={() => setConfirmId('')}><Text style={s.ghostText}>Keep</Text></Pressable>
                  <Pressable style={[s.ghost, { backgroundColor: colors.errorContainer }]} onPress={() => del(g.id)}><Text style={[s.ghostText, { color: colors.onErrorContainer }]}>Delete</Text></Pressable></View>
              ) : (
                <View style={s.actions}>
                  <Pressable style={[s.ghost, { backgroundColor: colors.primaryContainer }]} onPress={() => setAdd({ id: g.id, name: g.name, amount: '', note: '', error: '', saving: false })}><Text style={[s.ghostText, { color: colors.onPrimary }]}>Add money</Text></Pressable>
                  <Pressable style={s.ghost} onPress={() => setForm({ id: g.id, name: g.name, target: String(g.targetAmount), date: g.targetDate ?? '', start: String(g.startingAmount || ''), error: '', saving: false })}><Text style={s.ghostText}>Edit</Text></Pressable>
                  <Pressable style={s.ghost} onPress={() => setConfirmId(g.id)} accessibilityLabel={`Delete ${g.name}`}><MaterialIcons name="delete-outline" size={16} color={colors.onSurfaceVariant} /></Pressable>
                </View>
              )}
            </View>
          );
        })}
      </>}
    </Shell>
  );
};

// ── Insurance ────────────────────────────────────────────────────────────────
const TYPES: Array<[string, string]> = [['TERM', 'Term life'], ['LIFE', 'Life'], ['HEALTH', 'Health'], ['MOTOR', 'Motor'], ['HOME', 'Home'], ['TRAVEL', 'Travel'], ['OTHER', 'Other']];
const CYCLES: Array<[string, string]> = [['MONTHLY', 'Monthly'], ['QUARTERLY', '3 months'], ['HALF_YEARLY', '6 months'], ['YEARLY', 'Yearly'], ['SINGLE', 'One-time']];
const REMIND: Array<[number, string]> = [[0, 'Off'], [3, '3 days'], [7, '7 days'], [15, '15 days'], [30, '30 days']];
const nameOf = (l: Array<[string, string]>, k: string) => l.find((x) => x[0] === k)?.[1] ?? k;

export const InsuranceScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const st = useData('/api/insurance');
  const [form, setForm] = useState<any>(null);
  const [confirmId, setConfirmId] = useState('');
  const [busy, setBusy] = useState('');

  const save = async () => {
    const premium = num(form.premium);
    if (!form.insurer.trim()) return setForm({ ...form, error: 'Enter the insurer, like LIC or Star Health.' });
    if (!(premium > 0)) return setForm({ ...form, error: 'Enter the premium amount.' });
    if (form.next.trim() && !isDate(form.next.trim())) return setForm({ ...form, error: 'Use the date format 2027-03-31, or leave it empty.' });
    setForm({ ...form, error: '', saving: true });
    try {
      const body: any = { policyType: form.type, insurer: form.insurer.trim(), policyName: form.name.trim() || null, sumAssured: form.cover ? num(form.cover) : null, premiumAmount: premium, premiumCycle: form.cycle, nextPremiumDate: form.next.trim() || null, nominee: form.nominee.trim() || null, remindDays: form.remind };
      if (form.number.trim()) body.policyNumber = form.number.trim();
      if (form.id) await apiClient.patch(`/api/insurance/${form.id}`, body); else await apiClient.post('/api/insurance', body);
      setForm(null); st.load(true);
    } catch (e: any) { setForm((f: any) => ({ ...f, saving: false, error: e?.message || 'Could not save.' })); }
  };
  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try { await fn(); await st.load(true); } catch (e: any) { st.setError(e?.message || 'That did not work.'); } finally { setBusy(''); setConfirmId(''); }
  };
  const blank = { type: 'HEALTH', insurer: '', name: '', number: '', cover: '', premium: '', cycle: 'YEARLY', next: '', nominee: '', remind: 7, error: '', saving: false };
  const d = st.data;
  return (
    <Shell title="Insurance" onBack={onBack} state={st} addLabel="Add a policy" onAdd={() => setForm({ ...blank })}
      sheet={form && <Sheet title={form.id ? 'Edit policy' : 'Add a policy'} error={form.error} saving={form.saving} onCancel={() => setForm(null)} onSave={save}>
        <Chips value={form.type} options={TYPES} onChange={(v) => setForm({ ...form, type: v })} />
        <Input placeholder="Insurer (LIC, Star Health…)" value={form.insurer} onChangeText={(v: string) => setForm({ ...form, insurer: v, error: '' })} />
        <Input placeholder="Plan name (optional)" value={form.name} onChangeText={(v: string) => setForm({ ...form, name: v })} />
        <Input placeholder="Policy number (only the last 4 are kept)" value={form.number} onChangeText={(v: string) => setForm({ ...form, number: v })} autoCapitalize="characters" />
        <Input placeholder="Cover amount (₹)" keyboardType="decimal-pad" value={form.cover} onChangeText={(v: string) => setForm({ ...form, cover: v })} />
        <Input placeholder="Premium (₹)" keyboardType="decimal-pad" value={form.premium} onChangeText={(v: string) => setForm({ ...form, premium: v, error: '' })} />
        <Text style={s.label}>Paid</Text>
        <Chips value={form.cycle} options={CYCLES} onChange={(v) => setForm({ ...form, cycle: v })} />
        <Input placeholder="Next premium date (2027-03-31)" autoCapitalize="none" value={form.next} onChangeText={(v: string) => setForm({ ...form, next: v, error: '' })} />
        <Input placeholder="Nominee (optional)" value={form.nominee} onChangeText={(v: string) => setForm({ ...form, nominee: v })} />
        <Text style={s.label}>Remind me before the premium</Text>
        <Chips value={form.remind} options={REMIND} onChange={(v) => setForm({ ...form, remind: v })} />
      </Sheet>}>
      {d && <>
        <View style={s.hero}>
          <Text style={s.heroLabel}>You pay about</Text>
          <Text style={s.heroValue}>{inr(d.totals.yearlyPremium)} <Text style={s.heroUnit}>a year</Text></Text>
          <Text style={s.heroSub}>Life cover {inr(d.totals.lifeCover)} · Health cover {inr(d.totals.healthCover)}</Text>
        </View>
        {d.policies.length === 0 && <View style={s.card}><Text style={s.body2}>No policies yet. Add your health, term and vehicle insurance to track premiums and cover.</Text></View>}
        {d.policies.map((p: any) => (
          <View key={p.id} style={[s.card, p.status !== 'ACTIVE' && { opacity: 0.65 }]}>
            <View style={s.rowBetween}>
              <View style={{ flex: 1 }}><Text style={s.name}>{p.insurer}{p.policyName ? ` · ${p.policyName}` : ''}</Text>
                <Text style={s.muted}>{nameOf(TYPES, p.policyType)}{p.policyNumber ? ` · ${p.policyNumber}` : ''}{p.nominee ? ` · nominee ${p.nominee}` : ''}</Text></View>
              <View style={{ alignItems: 'flex-end' }}><Text style={s.amount}>{inr(p.premiumAmount)}</Text><Text style={s.muted}>{nameOf(CYCLES, p.premiumCycle).toLowerCase()}</Text></View>
            </View>
            {!!p.sumAssured && <Text style={s.muted}>Cover {inr(p.sumAssured)}</Text>}
            <Text style={s.muted}>{p.status !== 'ACTIVE' ? p.status.toLowerCase() : p.nextPremiumDate ? `Next premium ${shortDate(p.nextPremiumDate)}${p.daysUntilPremium != null ? ` (${p.daysUntilPremium < 0 ? 'overdue' : p.daysUntilPremium === 0 ? 'today' : `in ${p.daysUntilPremium} days`})` : ''}` : 'No premium date set'}</Text>
            {confirmId === p.id ? (
              <View style={s.rowBetween}><Text style={[s.muted, { flex: 1 }]}>Delete this policy?</Text>
                <Pressable style={s.ghost} onPress={() => setConfirmId('')}><Text style={s.ghostText}>Keep</Text></Pressable>
                <Pressable style={[s.ghost, { backgroundColor: colors.errorContainer }]} onPress={() => act(p.id, () => apiClient.delete(`/api/insurance/${p.id}`))}><Text style={[s.ghostText, { color: colors.onErrorContainer }]}>Delete</Text></Pressable></View>
            ) : (
              <View style={s.actions}>
                {p.status === 'ACTIVE' && p.nextPremiumDate && <Pressable style={[s.ghost, { backgroundColor: colors.primaryContainer }]} onPress={() => act(p.id, () => apiClient.post(`/api/insurance/${p.id}/paid`, {}))}><Text style={[s.ghostText, { color: colors.onPrimary }]}>Mark paid</Text></Pressable>}
                <Pressable style={s.ghost} onPress={() => setForm({ id: p.id, type: p.policyType, insurer: p.insurer, name: p.policyName ?? '', number: '', cover: p.sumAssured ? String(p.sumAssured) : '', premium: String(p.premiumAmount), cycle: p.premiumCycle, next: p.nextPremiumDate ?? '', nominee: p.nominee ?? '', remind: p.remindDays, error: '', saving: false })}><Text style={s.ghostText}>Edit</Text></Pressable>
                <Pressable style={s.ghost} onPress={() => setConfirmId(p.id)} accessibilityLabel={`Delete ${p.insurer}`}><MaterialIcons name="delete-outline" size={16} color={colors.onSurfaceVariant} /></Pressable>
                {busy === p.id && <ActivityIndicator size="small" color={colors.primaryContainer} />}
              </View>
            )}
          </View>
        ))}
      </>}
    </Shell>
  );
};

// ── Money calendar, health score and cards ───────────────────────────────────
const KIND: Record<string, string> = { SUBSCRIPTION: 'Subscription', LOAN: 'Loan EMI', RENT: 'Rent', INSURANCE: 'Insurance', CARD: 'Card bill', FD: 'FD maturity' };
const tone = (v: number | null) => (v == null ? colors.onSurfaceVariant : v >= 70 ? '#15803d' : v >= 40 ? '#b45309' : colors.error);
const CARD_REMIND: Array<[number, string]> = [[0, 'Off'], [1, '1 day'], [3, '3 days'], [5, '5 days'], [7, '7 days']];

export const CalendarScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const st = useData('/api/calendar?days=45', (d) => syncDueReminders(d?.items));
  const [health, setHealth] = useState<any>(null);
  const [cards, setCards] = useState<any>(null);
  const [range, setRange] = useState(30);
  const [form, setForm] = useState<any>(null);

  const loadExtras = useCallback(() => {
    apiClient.get('/api/health-score').then((r: any) => setHealth(r.data)).catch(() => undefined);
    apiClient.get('/api/cards').then((r: any) => setCards(r.data)).catch(() => undefined);
  }, []);
  useEffect(() => { loadExtras(); }, [loadExtras]);

  const saveCard = async () => {
    const day = (v: string) => (v.trim() ? Number(v) : null);
    for (const [v, l] of [[form.statement, 'Statement day'], [form.due, 'Due day']] as const) if (v.trim() && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 31)) return setForm({ ...form, error: `${l} must be 1 to 31.` });
    setForm({ ...form, error: '', saving: true });
    try {
      await apiClient.put(`/api/cards/${form.accountId}`, { creditLimit: form.limit.trim() ? num(form.limit) : null, statementDay: day(form.statement), dueDay: day(form.due), remindDays: form.remind });
      setForm(null); st.load(true); loadExtras();
    } catch (e: any) { setForm((f: any) => ({ ...f, saving: false, error: e?.message || 'Could not save.' })); }
  };

  const d = st.data;
  const items: any[] = (d?.items || []).filter((i: any) => i.daysUntil <= range);
  return (
    <Shell title="Money calendar" onBack={onBack} state={st}
      sheet={form && <Sheet title={`${form.name} details`} error={form.error} saving={form.saving} onCancel={() => setForm(null)} onSave={saveCard}>
        <Input placeholder="Credit limit (₹)" keyboardType="decimal-pad" value={form.limit} onChangeText={(v: string) => setForm({ ...form, limit: v })} />
        <Input placeholder="Statement day of month (1–31)" keyboardType="number-pad" value={form.statement} onChangeText={(v: string) => setForm({ ...form, statement: v, error: '' })} />
        <Input placeholder="Payment due day of month (1–31)" keyboardType="number-pad" value={form.due} onChangeText={(v: string) => setForm({ ...form, due: v, error: '' })} />
        <Text style={s.label}>Remind me before the due date</Text>
        <Chips value={form.remind} options={CARD_REMIND} onChange={(v) => setForm({ ...form, remind: v })} />
      </Sheet>}>
      {d && <>
        {health && (
          <View style={s.card}>
            <Text style={s.muted}>Financial health</Text>
            <Text style={[s.heroValue, { color: tone(health.overall) }]}>{health.overall ?? '–'}<Text style={[s.heroUnit, { color: colors.onSurfaceVariant }]}> / 100 · {health.grade}</Text></Text>
            {health.parts.map((p: any) => (
              <View key={p.key} style={{ gap: 2, marginTop: 4 }}>
                <View style={s.rowBetween}><Text style={s.name}>{p.label}</Text><Text style={[s.name, { color: tone(p.score) }]}>{p.score ?? 'n/a'}</Text></View>
                <Text style={s.body2}>{p.value}</Text>
                {!!p.tip && <Text style={s.muted}>{p.tip}</Text>}
              </View>
            ))}
          </View>
        )}

        <View style={s.hero}>
          <Text style={s.heroLabel}>Next {range} days</Text>
          <Text style={s.heroValue}>{inr(items.filter((i) => i.direction === 'OUT' && !i.overdue).reduce((t, i) => t + i.amount, 0))} <Text style={s.heroUnit}>to pay</Text></Text>
          <Text style={s.heroSub}>{inr(items.filter((i) => i.direction === 'IN' && !i.overdue).reduce((t, i) => t + i.amount, 0))} expected{d.totals.overdue ? ` · ${d.totals.overdue} overdue` : ''}</Text>
        </View>
        <Chips value={range} options={[[7, '7 days'], [15, '15 days'], [30, '30 days'], [45, '45 days']]} onChange={setRange} />

        {items.length === 0 && <View style={s.card}><Text style={s.body2}>Nothing coming up in this period.</Text></View>}
        {items.map((i) => (
          <View key={`${i.kind}-${i.id}-${i.date}`} style={s.card}>
            <View style={s.rowBetween}>
              <View style={{ flex: 1 }}><Text style={s.name}>{i.title}</Text><Text style={s.muted}>{KIND[i.kind]} · {i.detail}</Text></View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[s.amount, i.direction === 'IN' && { color: '#15803d' }]}>{i.direction === 'IN' ? '+' : ''}{inr(i.amount)}</Text>
                <Text style={[s.muted, i.overdue ? { color: colors.error } : i.daysUntil <= 3 ? { color: '#b45309' } : null]}>{shortDate(i.date)} · {i.overdue ? 'overdue' : i.daysUntil === 0 ? 'today' : `in ${i.daysUntil}d`}</Text>
              </View>
            </View>
          </View>
        ))}

        {cards?.cards?.length > 0 && <>
          <Text style={s.section}>Credit cards</Text>
          {cards.cards.map((c: any) => (
            <View key={c.accountId} style={s.card}>
              <View style={s.rowBetween}><Text style={s.name}>{c.name}{c.last4 ? ` ·· ${c.last4}` : ''}</Text>
                <Pressable style={s.ghost} onPress={() => setForm({ accountId: c.accountId, name: c.name, limit: c.creditLimit ? String(c.creditLimit) : '', statement: c.statementDay ? String(c.statementDay) : '', due: c.dueDay ? String(c.dueDay) : '', remind: c.remindDays, error: '', saving: false })}><Text style={s.ghostText}>Set up</Text></Pressable></View>
              <Text style={s.body2}>Owed {inr(c.outstanding)}{c.creditLimit ? ` of ${inr(c.creditLimit)}` : ''}{c.utilization != null ? ` · ${c.utilization}% used` : ''}</Text>
              {c.utilization != null && <View style={s.bar}><View style={[s.barFill, { width: `${Math.min(100, c.utilization)}%`, backgroundColor: c.utilizationLevel === 'GOOD' ? '#15803d' : c.utilizationLevel === 'WATCH' ? '#b45309' : colors.error }]} /></View>}
              <Text style={s.muted}>{c.nextDue ? `Next due ${shortDate(c.nextDue)}` : 'Add the due day to get reminders.'}{c.utilizationLevel === 'HIGH' ? ' · Over 60% of the limit can hurt your credit score.' : ''}</Text>
            </View>
          ))}
        </>}
        <Text style={s.foot}>Built from your subscriptions, loans, rent, insurance, credit cards and fixed deposits. Loan and rent dates follow their start date.</Text>
      </>}
    </Shell>
  );
};

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  title: { fontSize: 20, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.primaryContainer, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  addText: { color: colors.onPrimary, fontSize: 13, fontFamily: 'Inter_700Bold' },
  body: { paddingHorizontal: 16, paddingBottom: 40, gap: 12 },
  center: { alignItems: 'center', gap: 10, paddingVertical: 50 },
  muted: { fontSize: 12, fontFamily: 'Inter_400Regular', color: colors.onSurfaceVariant, lineHeight: 17 },
  errBox: { flexDirection: 'row', gap: 8, backgroundColor: colors.errorContainer, padding: 12, borderRadius: 12, alignItems: 'flex-start' },
  hero: { backgroundColor: colors.primaryContainer, borderRadius: 22, padding: 18, gap: 6 },
  heroLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12.5, fontFamily: 'Inter_500Medium' },
  heroValue: { color: '#fff', fontSize: 30, fontFamily: 'Inter_700Bold' },
  heroUnit: { fontSize: 15, fontFamily: 'Inter_500Medium', color: 'rgba(255,255,255,0.8)' },
  heroSub: { color: 'rgba(255,255,255,0.75)', fontSize: 12.5 },
  section: { fontSize: 13, fontFamily: 'Inter_700Bold', color: colors.onSurface, marginTop: 4 },
  card: { backgroundColor: colors.surfaceContainerLowest, borderRadius: 16, padding: 14, gap: 8, borderWidth: 1, borderColor: 'rgba(193,200,194,0.5)' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { fontSize: 14.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  amount: { fontSize: 15, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  body2: { fontSize: 13, fontFamily: 'Inter_400Regular', color: colors.onSurface, lineHeight: 19 },
  actions: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  ghost: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surfaceContainerHigh },
  ghostText: { fontSize: 12.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  foot: { fontSize: 11.5, color: colors.outline, lineHeight: 16, textAlign: 'center', marginTop: 8 },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceContainerHigh, overflow: 'hidden' },
  barFill: { height: 8, backgroundColor: colors.primaryContainer },
  sheetWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, gap: 10 },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: colors.onSurface, backgroundColor: colors.surfaceContainerLowest },
  label: { fontSize: 12, fontFamily: 'Inter_700Bold', color: colors.onSurfaceVariant },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surfaceContainerHigh },
  chipOn: { backgroundColor: colors.primaryContainer },
  chipText: { fontSize: 12.5, fontFamily: 'Inter_500Medium', color: colors.onSurface },
});
