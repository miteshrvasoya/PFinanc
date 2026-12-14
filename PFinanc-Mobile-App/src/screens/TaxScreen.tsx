import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, TextInput, Share } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';

const thisFy = () => { const d = new Date(); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; };
const fyText = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
const shortDate = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' });
const gain = (n: number) => (n > 0 ? '#15803d' : n < 0 ? colors.error : colors.onSurface);

const FIELDS: Array<[string, string]> = [
  ['grossIncome', 'Yearly income (₹)'], ['ded80cManual', 'Other 80C savings (ELSS, tuition…)'], ['ded80dManual', 'Other health premium (80D)'], ['npsSelf', 'Your NPS (80CCD(1B))'],
  ['npsEmployer', "Employer's NPS"], ['homeLoanInterest', 'Home loan interest (old regime)'], ['hraExemption', 'HRA exemption (old regime)'], ['otherDeductions', 'Other old-regime deductions'],
];

type Tab = 'planner' | 'gains' | 'harvest';

export const TaxScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const [fy, setFy] = useState(thisFy());
  const [tab, setTab] = useState<Tab>('planner');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');

  const path = tab === 'planner' ? `/api/tax/planner?fy=${fy}` : tab === 'gains' ? `/api/tax/capital-gains?fy=${fy}` : `/api/tax/harvest?fy=${fy}`;
  const load = useCallback(async (soft = false) => {
    if (!soft) { setLoading(true); setData(null); }
    setError('');
    try {
      const d = (await apiClient.get(path)).data;
      setData(d);
      if (tab === 'planner') {
        const f: Record<string, string> = {};
        FIELDS.forEach(([k]) => { f[k] = d.profile[k] ? String(d.profile[k]) : ''; });
        if (!d.profile.saved && d.detected.income) f.grossIncome = String(Math.round(d.detected.income));
        setForm(f);
      }
    } catch (e: any) { setError(e?.message || 'Could not load this.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [path, tab]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!form) return;
    setSaving(true); setNote('');
    try {
      const body: Record<string, number> = {};
      FIELDS.forEach(([k]) => { body[k] = Number((form[k] || '0').replace(/,/g, '')) || 0; });
      await apiClient.put(`/api/tax/profile?fy=${fy}`, body);
      setNote('Saved.'); await load(true);
    } catch (e: any) { setNote(e?.message || 'Could not save.'); } finally { setSaving(false); }
  };
  const shareCsv = () => {
    const lines = ['Security,Buy date,Sell date,Quantity,Buy value,Sell value,Gain,Term', ...data.rows.map((r: any) => [`"${r.name}"`, r.buyDate, r.sellDate, r.quantity, r.buyValue, r.sellValue, r.gain, r.term].join(','))];
    Share.share({ message: lines.join('\n'), title: `Capital gains ${fyText(fy)}` }).catch(() => undefined);
  };

  const Notes = ({ items }: { items: string[] }) => <View style={{ gap: 4 }}>{items.map((a) => <Text key={a} style={s.foot}>• {a}</Text>)}</View>;
  const years = Array.from({ length: 4 }, (_, i) => thisFy() - i);

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={24} color={colors.onSurface} /></Pressable>
        <Text style={s.title}>Tax</Text>
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />}>
        <View style={s.chips}>{years.map((y) => <Pressable key={y} onPress={() => setFy(y)} style={[s.chip, fy === y && s.chipOn]}><Text style={[s.chipText, fy === y && { color: colors.onPrimary }]}>{fyText(y)}</Text></Pressable>)}</View>
        <View style={s.chips}>{([['planner', 'Planner'], ['gains', 'Capital gains'], ['harvest', 'Save tax']] as Array<[Tab, string]>).map(([k, l]) => <Pressable key={k} onPress={() => setTab(k)} style={[s.chip, tab === k && s.chipOn]}><Text style={[s.chipText, tab === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>

        {loading && <View style={s.center}><ActivityIndicator color={colors.primaryContainer} /></View>}
        {!!error && !loading && <View style={s.errBox}><MaterialIcons name="error-outline" size={18} color={colors.onErrorContainer} /><Text style={[s.muted, { flex: 1, color: colors.onErrorContainer }]}>{error}</Text></View>}

        {data && !loading && tab === 'planner' && form && (<>
          {data.needsIncome ? <View style={s.card}><Text style={s.body2}>Enter your yearly income below to see the tax under both regimes.</Text></View> : (<>
            <View style={s.hero}>
              <Text style={s.heroLabel}>Better for you: {data.better === 'NEW' ? 'new regime' : 'old regime'}</Text>
              <Text style={s.heroValue}>{inr(data.regimes[data.better].totalTax)}</Text>
              <Text style={s.heroSub}>saves {inr(data.savings)} against the other one</Text>
            </View>
            {(['NEW', 'OLD'] as const).map((k) => (
              <View key={k} style={[s.card, data.better === k && { borderColor: '#15803d' }]}>
                <View style={s.rowBetween}><Text style={s.name}>{k === 'NEW' ? 'New regime' : 'Old regime'}</Text><Text style={s.amount}>{inr(data.regimes[k].totalTax)}</Text></View>
                <Text style={s.muted}>Taxable income {inr(data.regimes[k].taxableIncome)} · {data.regimes[k].effectiveRate}% of income{data.regimes[k].rebate ? ` · rebate ${inr(data.regimes[k].rebate)}` : ''}</Text>
              </View>
            ))}
            {data.opportunities.length > 0 && (
              <View style={s.card}>
                <Text style={s.section}>Ways to save tax (old regime)</Text>
                {data.opportunities.map((o: any) => <Text key={o.key} style={s.body2}><Text style={s.name}>{o.label}</Text>: {inr(o.room)} of room could save {inr(o.taxSaved)}.</Text>)}
                {data.better === 'NEW' && <Text style={s.muted}>These only help if you choose the old regime.</Text>}
              </View>
            )}
            {data.advanceTax.length > 0 && (
              <View style={s.card}>
                <Text style={s.section}>Advance tax</Text>
                {data.advanceTax.map((a: any) => <View key={a.date} style={s.rowBetween}><Text style={s.body2}>By {shortDate(a.date)} ({a.cumulativePercent}%)</Text><Text style={s.name}>{inr(a.cumulativeAmount)}</Text></View>)}
              </View>
            )}
          </>)}
          <View style={s.card}>
            <Text style={s.section}>Your numbers for {data.label}</Text>
            {FIELDS.map(([k, label]) => (
              <View key={k} style={{ gap: 4 }}>
                <Text style={s.label}>{label}</Text>
                <TextInput style={s.input} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.outline} value={form[k]} onChangeText={(v) => setForm({ ...form, [k]: v })} />
              </View>
            ))}
            <Text style={s.muted}>EPF, PPF, life and health insurance are picked up automatically ({inr(data.detected.epfPpf + data.detected.lifePremium)} for 80C, {inr(data.detected.healthPremium)} for 80D).</Text>
            <Pressable style={[s.ghost, { backgroundColor: colors.primaryContainer, alignItems: 'center' }]} onPress={save} disabled={saving}>
              {saving ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={[s.ghostText, { color: colors.onPrimary }]}>Save and recalculate</Text>}
            </Pressable>
            {!!note && <Text style={s.muted}>{note}</Text>}
          </View>
          <Notes items={data.assumptions} />
        </>)}

        {data && !loading && tab === 'gains' && (<>
          <View style={s.hero}>
            <Text style={s.heroLabel}>Gain or loss in {data.label}</Text>
            <Text style={s.heroValue}>{inr(data.summary.totalGain)}</Text>
            <Text style={s.heroSub}>Estimated tax {inr(data.summary.totalTax)}</Text>
          </View>
          <View style={s.card}>
            <Text style={s.body2}>Short-term equity {inr(data.summary.equity.shortTerm)} · long-term equity {inr(data.summary.equity.longTerm)}.</Text>
            <Text style={s.body2}>{inr(data.summary.equity.exemptionUsed)} of the {inr(data.summary.equity.exemption)} tax-free long-term limit used.</Text>
            {data.summary.equity.carryForwardLoss > 0 && <Text style={s.muted}>Unused loss of {inr(data.summary.equity.carryForwardLoss)} can be carried forward if you file on time.</Text>}
            {data.summary.slabIncome > 0 && <Text style={s.muted}>{inr(data.summary.slabIncome)} of debt and short-term gold gains are taxed at your slab rate (counted in the planner).</Text>}
          </View>
          {data.warnings.map((w: string) => <View key={w} style={[s.card, { backgroundColor: '#fef3c7', borderColor: '#f3d98a' }]}><Text style={s.body2}>{w}</Text></View>)}
          <View style={s.rowBetween}><Text style={s.section}>Sales</Text>{data.rows.length > 0 && <Pressable style={s.ghost} onPress={shareCsv}><Text style={s.ghostText}>Share as CSV</Text></Pressable>}</View>
          {data.rows.length === 0 && <View style={s.card}><Text style={s.body2}>No sales in this year.</Text></View>}
          {data.rows.map((r: any, i: number) => (
            <View key={i} style={s.card}>
              <View style={s.rowBetween}><Text style={[s.name, { flex: 1 }]}>{r.name}</Text><Text style={[s.amount, { color: gain(r.gain) }]}>{inr(r.gain)}</Text></View>
              <Text style={s.muted}>{r.quantity} units · bought {shortDate(r.buyDate)} for {inr(r.buyValue)} · sold {shortDate(r.sellDate)} for {inr(r.sellValue)}</Text>
              <Text style={s.muted}>{r.term === 'LONG' ? 'Long-term' : 'Short-term'}{r.slab ? ', taxed at slab rate' : ''} · held {r.holdingDays} days</Text>
            </View>
          ))}
          <Notes items={data.assumptions} />
        </>)}

        {data && !loading && tab === 'harvest' && (<>
          <View style={s.hero}>
            <Text style={s.heroLabel}>Tax-free limit left this year</Text>
            <Text style={s.heroValue}>{inr(data.exemptionLeft)}</Text>
            <Text style={s.heroSub}>{inr(data.exemptionUsed)} of {inr(data.exemption)} used</Text>
          </View>
          {data.ideas.length === 0 ? <View style={s.card}><Text style={s.body2}>No ideas right now.</Text></View> : data.ideas.map((x: string) => <View key={x} style={s.card}><Text style={s.body2}>{x}</Text></View>)}
          <Text style={s.section}>What you hold</Text>
          {data.holdings.length === 0 && <View style={s.card}><Text style={s.body2}>No open holdings with a price yet.</Text></View>}
          {data.holdings.map((h: any) => (
            <View key={h.securityId} style={s.card}>
              <View style={s.rowBetween}><Text style={[s.name, { flex: 1 }]}>{h.name}</Text><Text style={[s.amount, { color: gain(h.unrealisedGain) }]}>{inr(h.unrealisedGain)}</Text></View>
              <Text style={s.muted}>Cost {inr(h.cost)} · worth {inr(h.value)}</Text>
              <Text style={s.muted}>Long-term part {inr(h.longTermGain)} · short-term part {inr(h.shortTermGain)}{h.nearLongTerm ? ` · a lot turns long-term in ${h.nearLongTerm.inDays} days` : ''}</Text>
            </View>
          ))}
          <Text style={s.foot}>Selling to use the tax-free limit and buying back costs brokerage and can move the price, so weigh that against the saving.</Text>
        </>)}
      </ScrollView>
    </View>
  );
};

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  title: { fontSize: 20, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  body: { paddingHorizontal: 16, paddingBottom: 40, gap: 12 },
  center: { alignItems: 'center', paddingVertical: 50 },
  muted: { fontSize: 12, fontFamily: 'Inter_400Regular', color: colors.onSurfaceVariant, lineHeight: 17 },
  errBox: { flexDirection: 'row', gap: 8, backgroundColor: colors.errorContainer, padding: 12, borderRadius: 12, alignItems: 'flex-start' },
  hero: { backgroundColor: colors.primaryContainer, borderRadius: 22, padding: 18, gap: 6 },
  heroLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12.5, fontFamily: 'Inter_500Medium' },
  heroValue: { color: '#fff', fontSize: 30, fontFamily: 'Inter_700Bold' },
  heroSub: { color: 'rgba(255,255,255,0.75)', fontSize: 12.5 },
  section: { fontSize: 13, fontFamily: 'Inter_700Bold', color: colors.onSurface, marginTop: 4 },
  card: { backgroundColor: colors.surfaceContainerLowest, borderRadius: 16, padding: 14, gap: 8, borderWidth: 1, borderColor: 'rgba(193,200,194,0.5)' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { fontSize: 14.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  amount: { fontSize: 15, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  body2: { fontSize: 13, fontFamily: 'Inter_400Regular', color: colors.onSurface, lineHeight: 19 },
  ghost: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surfaceContainerHigh },
  ghostText: { fontSize: 12.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  foot: { fontSize: 11.5, color: colors.outline, lineHeight: 16 },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: colors.onSurface, backgroundColor: colors.surfaceContainerLowest },
  label: { fontSize: 12, fontFamily: 'Inter_700Bold', color: colors.onSurfaceVariant },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surfaceContainerHigh },
  chipOn: { backgroundColor: colors.primaryContainer },
  chipText: { fontSize: 12.5, fontFamily: 'Inter_500Medium', color: colors.onSurface },
});
