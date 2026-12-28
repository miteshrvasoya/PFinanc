import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';

type Period = 'WEEKLY' | 'MONTHLY' | 'YEARLY';
interface Budget { id: string; category_id: string | null; category_name: string | null; amount: number; period: Period; spent: number; remaining: number; percent: number }
interface Category { id: string; name: string; type: string }
interface Form { id?: string; categoryId: string | null; amount: string; period: Period; error: string; saving: boolean }

const PERIODS: Array<[Period, string]> = [['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']];
const periodWord = (p: Period) => (p === 'WEEKLY' ? 'this week' : p === 'YEARLY' ? 'this year' : 'this month');
const tone = (pct: number) => (pct >= 100 ? colors.error : pct >= 80 ? colors.secondary : colors.primaryContainer);

/** Spending limits per category, measured against what was really spent this week, month or year. */
export const BudgetsScreen: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [confirmId, setConfirmId] = useState('');

  const load = useCallback(async (soft = false) => {
    if (!soft) setLoading(true);
    setError('');
    try {
      const [b, c] = await Promise.all([apiClient.get('/api/budgets/status'), apiClient.get('/api/categories')]);
      setBudgets(b?.data || []);
      setCats((c?.data || []).filter((x: Category) => x.type === 'EXPENSE' || x.type === 'BOTH'));
    } catch (e: any) { setError(e?.message || 'Could not load your budgets.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!form) return;
    const amount = Number(form.amount.replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) return setForm({ ...form, error: 'Enter the limit in rupees, like 5000.' });
    setForm({ ...form, error: '', saving: true });
    try {
      const body = { category_id: form.categoryId, amount, period: form.period };
      if (form.id) await apiClient.patch(`/api/budgets/${form.id}`, body); else await apiClient.post('/api/budgets', body);
      setForm(null);
      await load(true);
    } catch (e: any) {
      const m: string = e?.message || '';
      setForm({ ...form, saving: false, error: /unique|duplicate|already/i.test(m) ? 'You already have a budget for this category and period. Edit that one instead.' : m || 'Could not save. Try again.' });
    }
  };

  const remove = async (id: string) => {
    try { await apiClient.delete(`/api/budgets/${id}`); setConfirmId(''); await load(true); }
    catch (e: any) { setError(e?.message || 'Could not delete this budget.'); }
  };

  const monthly = budgets.filter((b) => b.period === 'MONTHLY');
  const totalLimit = monthly.reduce((s, b) => s + b.amount, 0);
  const totalSpent = monthly.reduce((s, b) => s + b.spent, 0);
  const totalPct = totalLimit > 0 ? Math.round((totalSpent / totalLimit) * 100) : 0;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable style={styles.backBtn} onPress={onBack} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={20} color={colors.primary} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Budgets</Text>
          <Text style={styles.subtitle}>Spending limits per category</Text>
        </View>
        <Pressable style={styles.newBtn} onPress={() => setForm({ categoryId: null, amount: '', period: 'MONTHLY', error: '', saving: false })}>
          <MaterialIcons name="add" size={16} color={colors.onPrimary} /><Text style={styles.newBtnText}>New</Text>
        </Pressable>
      </View>

      {loading ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} /> : (
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 120 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />}>
          {error ? <Text style={styles.error}>{error}</Text> : null}

          {monthly.length > 0 && (
            <View style={styles.hero}>
              <Text style={styles.heroLabel}>Monthly budgets in total</Text>
              <Text style={styles.heroValue}>{inr(totalSpent)} <Text style={styles.heroOf}>of {inr(totalLimit)}</Text></Text>
              <View style={styles.track}><View style={[styles.fill, { width: `${Math.min(100, totalPct)}%`, backgroundColor: totalPct >= 100 ? '#ffb4ab' : colors.primaryFixed }]} /></View>
              <Text style={styles.heroNote}>{totalSpent <= totalLimit ? `${inr(totalLimit - totalSpent)} left this month` : `${inr(totalSpent - totalLimit)} over this month`}</Text>
            </View>
          )}

          {form && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{form.id ? 'Edit budget' : 'New budget'}</Text>
              <Text style={styles.label}>Category</Text>
              <View style={styles.chips}>
                <Chip label="All spending" on={form.categoryId === null} onPress={() => setForm({ ...form, categoryId: null })} />
                {cats.map((c) => <Chip key={c.id} label={c.name} on={form.categoryId === c.id} onPress={() => setForm({ ...form, categoryId: c.id })} />)}
              </View>
              <Text style={styles.label}>Limit (₹)</Text>
              <TextInput style={styles.input} keyboardType="numeric" placeholder="5000" placeholderTextColor={colors.outline} value={form.amount} onChangeText={(v) => setForm({ ...form, amount: v })} />
              <Text style={styles.label}>Resets</Text>
              <View style={styles.chips}>{PERIODS.map(([p, l]) => <Chip key={p} label={l} on={form.period === p} onPress={() => setForm({ ...form, period: p })} />)}</View>
              {form.error ? <Text style={styles.error}>{form.error}</Text> : null}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                <Pressable style={[styles.btn, { flex: 1 }]} onPress={save} disabled={form.saving}>{form.saving ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.btnText}>Save</Text>}</Pressable>
                <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => setForm(null)}><Text style={[styles.btnText, { color: colors.onSurfaceVariant }]}>Cancel</Text></Pressable>
              </View>
            </View>
          )}

          {budgets.length === 0 && !form && (
            <View style={styles.empty}>
              <MaterialIcons name="savings" size={36} color={colors.outline} />
              <Text style={styles.emptyTitle}>No budgets yet</Text>
              <Text style={styles.emptyText}>Set a limit for something like Groceries or Eating out and see how much is left as you spend.</Text>
            </View>
          )}

          {budgets.map((b) => (
            <View key={b.id} style={styles.card}>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{b.category_name || 'All spending'}</Text>
                  <Text style={styles.muted}>{PERIODS.find((p) => p[0] === b.period)![1]} limit {inr(b.amount)}</Text>
                </View>
                <Pressable hitSlop={10} onPress={() => setForm({ id: b.id, categoryId: b.category_id, amount: String(b.amount), period: b.period, error: '', saving: false })} accessibilityLabel="Edit budget"><MaterialIcons name="edit" size={20} color={colors.onSurfaceVariant} /></Pressable>
                <Pressable hitSlop={10} style={{ marginLeft: 14 }} onPress={() => setConfirmId(confirmId === b.id ? '' : b.id)} accessibilityLabel="Delete budget"><MaterialIcons name="delete-outline" size={22} color={colors.error} /></Pressable>
              </View>
              <View style={styles.row}>
                <Text style={styles.spent}>{inr(b.spent)} <Text style={styles.muted}>spent {periodWord(b.period)}</Text></Text>
                <Text style={[styles.pct, { color: tone(b.percent) }]}>{b.percent}%</Text>
              </View>
              <View style={[styles.track, { backgroundColor: colors.surfaceContainerHigh }]}><View style={[styles.fill, { width: `${Math.min(100, b.percent)}%`, backgroundColor: tone(b.percent) }]} /></View>
              <Text style={[styles.muted, b.remaining < 0 && { color: colors.error }]}>{b.remaining >= 0 ? `${inr(b.remaining)} left` : `${inr(-b.remaining)} over the limit`}</Text>
              {confirmId === b.id && (
                <View style={styles.confirm}>
                  <Text style={styles.muted}>Delete this budget? Your transactions are not affected.</Text>
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                    <Pressable style={[styles.btn, { backgroundColor: colors.error }]} onPress={() => remove(b.id)}><Text style={styles.btnText}>Delete</Text></Pressable>
                    <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => setConfirmId('')}><Text style={[styles.btnText, { color: colors.onSurfaceVariant }]}>Keep</Text></Pressable>
                  </View>
                </View>
              )}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
};

const Chip: React.FC<{ label: string; on: boolean; onPress: () => void }> = ({ label, on, onPress }) => (
  <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]}><Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{label}</Text></Pressable>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colors.surface },
  backBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerLow },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 20, color: colors.primary },
  subtitle: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.primaryContainer },
  newBtnText: { fontFamily: 'Inter_700Bold', fontSize: 13, color: colors.onPrimary },
  hero: { padding: 18, borderRadius: 20, backgroundColor: colors.primary, gap: 8 },
  heroLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.primaryFixedDim },
  heroValue: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 26, color: colors.onPrimary },
  heroOf: { fontFamily: 'Inter_500Medium', fontSize: 14, color: colors.primaryFixedDim },
  heroNote: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.primaryFixedDim },
  card: { padding: 16, borderRadius: 18, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant, gap: 8 },
  cardTitle: { fontFamily: 'Inter_700Bold', fontSize: 15, color: colors.onSurface },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  muted: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  spent: { fontFamily: 'Inter_700Bold', fontSize: 16, color: colors.onSurface },
  pct: { fontFamily: 'Inter_700Bold', fontSize: 14 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.2)' },
  fill: { height: 8, borderRadius: 4 },
  label: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.onSurfaceVariant, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: colors.surfaceContainerLow, borderWidth: 1, borderColor: colors.outlineVariant },
  chipOn: { backgroundColor: colors.primaryContainer, borderColor: colors.primaryContainer },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.onSurface },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontFamily: 'Inter_500Medium', fontSize: 15, color: colors.onSurface },
  btn: { paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12, alignItems: 'center', backgroundColor: colors.primaryContainer },
  btnGhost: { backgroundColor: colors.surfaceContainerLow },
  btnText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onPrimary },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: colors.error },
  empty: { alignItems: 'center', padding: 32, gap: 8 },
  emptyTitle: { fontFamily: 'Inter_700Bold', fontSize: 16, color: colors.onSurface },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 13, textAlign: 'center', color: colors.onSurfaceVariant },
  confirm: { paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
});
