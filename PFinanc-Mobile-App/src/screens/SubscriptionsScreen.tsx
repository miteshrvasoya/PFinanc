import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';
import { syncSubscriptionReminders } from '../background/subscriptionReminders';

type Cycle = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
type Method = 'UPI' | 'CARD' | 'AUTOPAY' | 'OTHER';
interface Sub { id: string; name: string; amount: number; cycle: Cycle; paymentMethod: Method; category: string | null; source: 'MANUAL' | 'DETECTED'; status: 'ACTIVE' | 'PAUSED' | 'CANCELLED'; nextDue: string | null; lastCharged: string | null; previousAmount: number | null; yearlyCost: number; notes: string | null; remindDays: number; daysUntil: number | null }
interface Suggestion { key: string; name: string; amount: number; cycle: Cycle; paymentMethod: Method; occurrences: number; lastCharged: string; nextDue: string; confidence: 'high' | 'medium' }
interface Leak { kind: string; severity: 'info' | 'watch'; title: string; detail: string; subscriptionIds: string[]; yearlyImpact: number | null }
interface Overview { subscriptions: Sub[]; suggestions: Suggestion[]; leaks: Leak[]; upcoming: Array<{ id: string; name: string; amount: number; dueOn: string }>; totals: { activeCount: number; monthly: number; yearly: number } }

const REMIND: Array<[number, string]> = [[0, 'Off'], [1, '1 day'], [3, '3 days'], [5, '5 days'], [7, '7 days']];
const dueText = (d: number | null) => (d == null ? '' : d < 0 ? 'overdue' : d === 0 ? 'due today' : d === 1 ? 'due tomorrow' : `in ${d} days`);
const CYCLES: Array<[Cycle, string]> = [['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['QUARTERLY', 'Every 3 months'], ['HALF_YEARLY', 'Every 6 months'], ['YEARLY', 'Yearly']];
const METHODS: Array<[Method, string]> = [['UPI', 'UPI'], ['CARD', 'Card'], ['AUTOPAY', 'Bank autopay'], ['OTHER', 'Other']];
const cycleLabel = (c: Cycle) => CYCLES.find((x) => x[0] === c)![1].toLowerCase();
const methodLabel = (m: Method) => METHODS.find((x) => x[0] === m)![1];
const shortDate = (ymd: string | null) => (ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '–');
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export const SubscriptionsScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const [form, setForm] = useState<null | { id?: string; name: string; amount: string; cycle: Cycle; method: Method; nextDue: string; remindDays: number; error: string; saving: boolean }>(null);

  const load = useCallback(async (soft = false) => {
    if (!soft) setLoading(true);
    setError('');
    try { const d = (await apiClient.get('/api/subscriptions')).data; setData(d); syncSubscriptionReminders(d?.subscriptions); }
    catch (e: any) { setError(e?.message || 'Could not load your subscriptions.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id); setError('');
    try { await fn(); await load(true); } catch (e: any) { setError(e?.message || 'That did not work. Try again.'); } finally { setBusyId(''); setConfirmId(''); }
  };

  const save = async () => {
    if (!form) return;
    const amount = Number(form.amount.replace(/,/g, ''));
    if (!form.name.trim()) return setForm({ ...form, error: 'Enter a name, like Netflix or Gym.' });
    if (!Number.isFinite(amount) || amount <= 0) return setForm({ ...form, error: 'Enter the amount charged each time.' });
    if (form.nextDue.trim() && !isDate(form.nextDue.trim())) return setForm({ ...form, error: 'Use the date format 2026-12-31, or leave it empty.' });
    setForm({ ...form, error: '', saving: true });
    try {
      const body = { name: form.name.trim(), amount, cycle: form.cycle, paymentMethod: form.method, nextDue: form.nextDue.trim() || null, remindDays: form.remindDays };
      if (form.id) await apiClient.patch(`/api/subscriptions/${form.id}`, body); else await apiClient.post('/api/subscriptions', body);
      setForm(null); await load(true);
    } catch (e: any) { setForm((f) => (f ? { ...f, saving: false, error: e?.message || 'Could not save.' } : f)); }
  };

  const addSuggestion = (g: Suggestion) => act(g.key, () => apiClient.post('/api/subscriptions', { name: g.name, amount: g.amount, cycle: g.cycle, paymentMethod: g.paymentMethod, key: g.key, source: 'DETECTED' }));
  const notSub = (g: Suggestion) => act(g.key, () => apiClient.post('/api/subscriptions/dismiss', { key: g.key, name: g.name, amount: g.amount, cycle: g.cycle }));

  const t = data?.totals;
  const watch = data?.leaks.filter((l) => l.severity === 'watch') ?? [];
  const info = data?.leaks.filter((l) => l.severity === 'info') ?? [];
  const live = data?.subscriptions.filter((x) => x.status !== 'CANCELLED') ?? [];
  const cancelled = data?.subscriptions.filter((x) => x.status === 'CANCELLED') ?? [];

  const SubCard = (x: Sub) => {
    const hike = x.previousAmount && x.amount > x.previousAmount * 1.05;
    return (
      <View key={x.id} style={[s.card, x.status !== 'ACTIVE' && { opacity: 0.65 }]}>
        <View style={s.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={s.name}>{x.name}</Text>
            <Text style={s.muted}>{cycleLabel(x.cycle)} · {methodLabel(x.paymentMethod)}{x.source === 'DETECTED' ? ' · found automatically' : ''}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.amount}>{inr(x.amount)}</Text>
            {hike ? <Text style={[s.muted, { color: '#b45309' }]}>was {inr(x.previousAmount!)}</Text> : <Text style={s.muted}>{inr(x.yearlyCost)} a year</Text>}
          </View>
        </View>
        <Text style={s.muted}>
          {x.status === 'ACTIVE' ? `Next: ${shortDate(x.nextDue)}${x.daysUntil != null ? ` (${dueText(x.daysUntil)})` : ''}` : x.status === 'PAUSED' ? 'Paused' : 'Cancelled'}{x.lastCharged ? ` · last charged ${shortDate(x.lastCharged)}` : ''}
        </Text>
        {x.status === 'ACTIVE' && <Text style={s.muted}>{x.remindDays > 0 ? `Reminder ${x.remindDays} day${x.remindDays === 1 ? '' : 's'} before` : 'No reminder'}</Text>}
        {confirmId === x.id ? (
          <View style={s.rowBetween}>
            <Text style={[s.muted, { flex: 1 }]}>{x.source === 'DETECTED' ? 'Remove it from your list?' : 'Delete this subscription?'}</Text>
            <Pressable onPress={() => setConfirmId('')} style={s.ghost}><Text style={s.ghostText}>Keep</Text></Pressable>
            <Pressable onPress={() => act(x.id, () => apiClient.delete(`/api/subscriptions/${x.id}`))} style={[s.ghost, { backgroundColor: colors.errorContainer }]}><Text style={[s.ghostText, { color: colors.onErrorContainer }]}>Remove</Text></Pressable>
          </View>
        ) : (
          <View style={s.actions}>
            <Pressable style={s.ghost} onPress={() => setForm({ id: x.id, name: x.name, amount: String(x.amount), cycle: x.cycle, method: x.paymentMethod, nextDue: x.nextDue ?? '', remindDays: x.remindDays ?? 3, error: '', saving: false })}><Text style={s.ghostText}>Edit</Text></Pressable>
            {x.status === 'ACTIVE'
              ? <>
                  <Pressable style={s.ghost} onPress={() => act(x.id, () => apiClient.patch(`/api/subscriptions/${x.id}`, { status: 'PAUSED' }))}><Text style={s.ghostText}>Pause</Text></Pressable>
                  <Pressable style={s.ghost} onPress={() => act(x.id, () => apiClient.patch(`/api/subscriptions/${x.id}`, { status: 'CANCELLED' }))}><Text style={s.ghostText}>I cancelled it</Text></Pressable>
                </>
              : <Pressable style={s.ghost} onPress={() => act(x.id, () => apiClient.patch(`/api/subscriptions/${x.id}`, { status: 'ACTIVE' }))}><Text style={s.ghostText}>Turn on</Text></Pressable>}
            <Pressable style={s.ghost} onPress={() => setConfirmId(x.id)} accessibilityLabel={`Remove ${x.name}`}><MaterialIcons name="delete-outline" size={16} color={colors.onSurfaceVariant} /></Pressable>
            {busyId === x.id && <ActivityIndicator size="small" color={colors.primaryContainer} />}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={24} color={colors.onSurface} /></Pressable>
        <Text style={s.title}>Subscriptions</Text>
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => setForm({ name: '', amount: '', cycle: 'MONTHLY', method: 'UPI', nextDue: '', remindDays: 3, error: '', saving: false })} style={s.addBtn} accessibilityLabel="Add a subscription">
          <MaterialIcons name="add" size={18} color={colors.onPrimary} /><Text style={s.addText}>Add</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={s.body} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />}>
        {loading && <View style={s.center}><ActivityIndicator color={colors.primaryContainer} /><Text style={s.muted}>Looking through your payments for subscriptions…</Text></View>}
        {!!error && !loading && <View style={s.errBox}><MaterialIcons name="error-outline" size={18} color={colors.onErrorContainer} /><Text style={[s.muted, { flex: 1, color: colors.onErrorContainer }]}>{error}</Text></View>}

        {data && !loading && t && (<>
          <View style={s.hero}>
            <Text style={s.heroLabel}>You pay about</Text>
            <Text style={s.heroValue}>{inr(t.monthly)} <Text style={s.heroUnit}>a month</Text></Text>
            <Text style={s.heroSub}>{inr(t.yearly)} a year across {t.activeCount} active subscription{t.activeCount === 1 ? '' : 's'} and autopays</Text>
          </View>

          {watch.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={s.section}>Possible leaks</Text>
              {watch.map((l, i) => (
                <View key={i} style={[s.card, { backgroundColor: '#fef3c7', borderColor: '#f3d98a' }]}>
                  <View style={s.rowBetween}><MaterialIcons name="warning-amber" size={18} color="#b45309" /><Text style={[s.name, { flex: 1 }]}>{l.title}</Text></View>
                  <Text style={s.body2}>{l.detail}</Text>
                </View>
              ))}
            </View>
          )}

          {data.suggestions.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={s.section}>Looks like a subscription. Is it?</Text>
              {data.suggestions.map((g) => (
                <View key={g.key} style={s.card}>
                  <View style={s.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.name}>{g.name}</Text>
                      <Text style={s.muted}>{inr(g.amount)} {cycleLabel(g.cycle)} · {methodLabel(g.paymentMethod)} · seen {g.occurrences} time{g.occurrences === 1 ? '' : 's'}, last {shortDate(g.lastCharged)}</Text>
                    </View>
                    {busyId === g.key && <ActivityIndicator size="small" color={colors.primaryContainer} />}
                  </View>
                  <View style={s.actions}>
                    <Pressable style={[s.ghost, { backgroundColor: colors.primaryContainer }]} onPress={() => addSuggestion(g)}><Text style={[s.ghostText, { color: colors.onPrimary }]}>Yes, track it</Text></Pressable>
                    <Pressable style={s.ghost} onPress={() => notSub(g)}><Text style={s.ghostText}>Not a subscription</Text></Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}

          {data.upcoming.length > 0 && (
            <View style={s.card}>
              <Text style={s.section}>Coming up in 30 days</Text>
              {data.upcoming.map((u) => (
                <View key={u.id} style={s.rowBetween}><Text style={s.body2}>{shortDate(u.dueOn)} · {u.name}</Text><Text style={s.name}>{inr(u.amount)}</Text></View>
              ))}
            </View>
          )}

          <Text style={s.section}>Your subscriptions</Text>
          {live.length === 0 && (
            <View style={s.card}><Text style={s.body2}>None yet. They are found from your transactions automatically (UPI, card and bank autopay). You can also add one by hand with Add.</Text></View>
          )}
          {live.map(SubCard)}

          {info.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={s.section}>Worth a look</Text>
              {info.map((l, i) => <View key={i} style={s.card}><Text style={s.name}>{l.title}</Text><Text style={s.body2}>{l.detail}</Text></View>)}
            </View>
          )}

          {cancelled.length > 0 && (<><Text style={s.section}>Cancelled</Text>{cancelled.map(SubCard)}</>)}
          <Text style={s.foot}>Found by looking for charges that repeat on a steady schedule at a steady price. Amounts come from your transactions. If something is wrong, edit or remove it.</Text>
        </>)}
      </ScrollView>

      {form && (
        <View style={s.sheetWrap}>
          <Pressable style={s.scrim} onPress={() => !form.saving && setForm(null)} />
          <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
            <Text style={s.title}>{form.id ? 'Edit subscription' : 'Add a subscription'}</Text>
            <TextInput style={s.input} placeholder="Name (Netflix, Gym, Rent app…)" placeholderTextColor={colors.outline} value={form.name} onChangeText={(v) => setForm({ ...form, name: v, error: '' })} />
            <TextInput style={s.input} placeholder="Amount each time (₹)" placeholderTextColor={colors.outline} keyboardType="decimal-pad" value={form.amount} onChangeText={(v) => setForm({ ...form, amount: v, error: '' })} />
            <Text style={s.label}>How often</Text>
            <View style={s.chips}>{CYCLES.map(([k, l]) => <Pressable key={k} onPress={() => setForm({ ...form, cycle: k })} style={[s.chip, form.cycle === k && s.chipOn]}><Text style={[s.chipText, form.cycle === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>
            <Text style={s.label}>Paid through</Text>
            <View style={s.chips}>{METHODS.map(([k, l]) => <Pressable key={k} onPress={() => setForm({ ...form, method: k })} style={[s.chip, form.method === k && s.chipOn]}><Text style={[s.chipText, form.method === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>
            <TextInput style={s.input} placeholder="Next charge date (optional, 2026-12-31)" placeholderTextColor={colors.outline} value={form.nextDue} onChangeText={(v) => setForm({ ...form, nextDue: v, error: '' })} autoCapitalize="none" />
            <Text style={s.label}>Remind me before it is charged</Text>
            <View style={s.chips}>{REMIND.map(([d, l]) => <Pressable key={d} onPress={() => setForm({ ...form, remindDays: d })} style={[s.chip, form.remindDays === d && s.chipOn]}><Text style={[s.chipText, form.remindDays === d && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>
            {!!form.error && <Text style={{ color: colors.error, fontSize: 12.5 }}>{form.error}</Text>}
            <View style={s.actions}>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center' }]} onPress={() => setForm(null)} disabled={form.saving}><Text style={s.ghostText}>Cancel</Text></Pressable>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center', backgroundColor: colors.primaryContainer }]} onPress={save} disabled={form.saving}>
                {form.saving ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={[s.ghostText, { color: colors.onPrimary }]}>Save</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </View>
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
  heroValue: { color: '#fff', fontSize: 32, fontFamily: 'Inter_700Bold' },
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
