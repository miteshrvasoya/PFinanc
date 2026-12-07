import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';
import { ago } from '../utils/portfolioRefresh';

type Kind = 'weekly' | 'monthly';
interface Highlight { title: string; detail: string; tone: 'good' | 'watch' | 'info' }
interface Report {
  id: string | null; kind: 'WEEKLY' | 'MONTHLY'; source: 'AI' | 'RULES'; model: string | null; inProgress: boolean; generatedAt: string;
  period: { start: string; end: string; days: number; label: string; inProgress: boolean };
  narrative: { headline: string; summary: string; highlights: Highlight[]; suggestions: string[]; note?: string };
  stats: {
    previous: { income: number; expense: number };
    totals: { income: number; expense: number; netSavings: number; savingsRatePct: number | null; expenseChangePct: number | null; incomeChangePct: number | null; transactionCount: number };
    avgDailySpend: number;
    categories: Array<{ name: string; amount: number; sharePct: number | null; previousAmount: number; changePct: number | null }>;
    topMerchants: Array<{ name: string; amount: number; count: number }>;
    largestExpenses: Array<{ date: string; name: string; amount: number; category: string | null }>;
    daily: Array<{ date: string; spend: number }>;
    busiestDay: { date: string; spend: number } | null;
    budgets: Array<{ category: string; budget: number; spent: number; usedPct: number | null }>;
    dataQuality: { uncategorizedExpenses: number; uncategorizedAmount: number; needsReview: number; pendingSmsDrafts: number };
  };
}

const TONE = { good: { icon: 'trending-down', color: '#0f7a4f', bg: '#e3f5ec' }, watch: { icon: 'priority-high', color: '#b45309', bg: '#fef3c7' }, info: { icon: 'info-outline', color: '#075985', bg: '#e0f2fe' } } as const;
const CAT_COLORS = ['#0d3829', '#2f7a5b', '#c9962f', '#5b7fa6', '#a35a7a', '#7a6bb0', '#c4673a', '#8a9a5b'];
const dayName = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' });
const dayNum = (ymd: string) => String(Number(ymd.slice(8, 10)));
const shortDate = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export const ReportsScreen: React.FC<{ onBack: () => void; onNavigate?: (screen: string) => void; initialKind?: Kind }> = ({ onBack, onNavigate, initialKind = 'weekly' }) => {
  const insets = useSafeAreaInsets();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [offset, setOffset] = useState(1);                 // 1 = last complete week/month, 0 = the current one so far
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const max = kind === 'weekly' ? 12 : 11;

  const load = useCallback(async (k: Kind, o: number, soft = false) => {
    if (!soft) setLoading(true);
    setError('');
    try {
      const res = await apiClient.get(`/api/reports/${k}?offset=${o}`);
      setReport(res.data);
    } catch (e: any) {
      setError(e?.message || 'Could not load the report.');
      setReport(null);
    } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(kind, offset); }, [kind, offset, load]);

  const regenerate = () => {
    Alert.alert('Write this report again?', 'The numbers stay the same. The written analysis is generated again with your AI provider.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Regenerate', onPress: async () => {
        setBusy(true); setError('');
        try { const res = await apiClient.post(`/api/reports/${kind}/regenerate?offset=${offset}`, {}); setReport(res.data); }
        catch (e: any) { setError(e?.message || 'Could not regenerate the report.'); }
        finally { setBusy(false); }
      } },
    ]);
  };

  const r = report;
  const t = r?.stats.totals;
  const unit = kind === 'weekly' ? 'week' : 'month';
  const chg = t?.expenseChangePct;
  const maxDaily = Math.max(1, ...(r?.stats.daily.map((d) => d.spend) || [1]));
  const maxCat = Math.max(1, ...(r?.stats.categories.map((c) => c.amount) || [1]));

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={24} color={colors.onSurface} /></Pressable>
        <Text style={s.title}>Spending report</Text>
      </View>

      <View style={s.segment}>
        {(['weekly', 'monthly'] as Kind[]).map((k) => (
          <Pressable key={k} onPress={() => { setKind(k); setOffset(1); }} style={[s.segBtn, kind === k && s.segOn]} accessibilityState={{ selected: kind === k }}>
            <Text style={[s.segText, kind === k && { color: colors.onPrimary }]}>{k === 'weekly' ? 'Weekly' : 'Monthly'}</Text>
          </Pressable>
        ))}
      </View>

      <View style={s.nav}>
        <Pressable onPress={() => setOffset((o) => Math.min(max, o + 1))} disabled={offset >= max} hitSlop={10} accessibilityLabel={`Earlier ${unit}`}><MaterialIcons name="chevron-left" size={28} color={offset >= max ? colors.outlineVariant : colors.primary} /></Pressable>
        <View style={{ alignItems: 'center' }}>
          <Text style={s.navLabel}>{r ? r.period.label : '…'}</Text>
          <Text style={s.navSub}>{offset === 0 ? `This ${unit} so far` : offset === 1 ? `Last ${unit}` : `${offset} ${unit}s ago`}</Text>
        </View>
        <Pressable onPress={() => setOffset((o) => Math.max(0, o - 1))} disabled={offset <= 0} hitSlop={10} accessibilityLabel={`Later ${unit}`}><MaterialIcons name="chevron-right" size={28} color={offset <= 0 ? colors.outlineVariant : colors.primary} /></Pressable>
      </View>

      <ScrollView contentContainerStyle={s.body} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(kind, offset, true); }} />}>
        {loading && (
          <View style={s.center}><ActivityIndicator color={colors.primaryContainer} /><Text style={s.muted}>Preparing your {unit}ly report…{offset > 0 ? ' The first time can take a few seconds while the analysis is written.' : ''}</Text></View>
        )}
        {!!error && !loading && <View style={s.errBox}><MaterialIcons name="error-outline" size={18} color={colors.onErrorContainer} /><Text style={[s.muted, { flex: 1, color: colors.onErrorContainer }]}>{error}</Text></View>}

        {r && !loading && t && (<>
          <View style={s.hero}>
            <Text style={s.heroLabel}>{r.inProgress ? `Spent so far this ${unit}` : `You spent`}</Text>
            <Text style={s.heroValue}>{inr(t.expense)}</Text>
            {chg !== null && chg !== undefined && (
              <View style={[s.chip, { backgroundColor: chg > 0 ? 'rgba(255,180,171,0.2)' : 'rgba(155,227,191,0.2)' }]}>
                <MaterialIcons name={chg > 0 ? 'arrow-upward' : 'arrow-downward'} size={14} color={chg > 0 ? '#ffb4ab' : '#9be3bf'} />
                <Text style={[s.chipText, { color: chg > 0 ? '#ffb4ab' : '#9be3bf' }]}>{Math.abs(Math.round(chg))}% {chg > 0 ? 'more' : 'less'} than the {unit} before</Text>
              </View>
            )}
            <View style={s.heroRow}>
              <View><Text style={s.heroSub}>Income</Text><Text style={s.heroSubV}>{inr(t.income)}</Text></View>
              <View><Text style={s.heroSub}>{t.netSavings >= 0 ? 'Saved' : 'Overspent'}</Text><Text style={s.heroSubV}>{inr(Math.abs(t.netSavings))}{t.savingsRatePct !== null && t.income > 0 ? ` · ${t.savingsRatePct}%` : ''}</Text></View>
              <View><Text style={s.heroSub}>Per day</Text><Text style={s.heroSubV}>{inr(r.stats.avgDailySpend)}</Text></View>
            </View>
          </View>

          <View style={s.card}>
            <View style={s.rowBetween}>
              <View style={[s.badge, { backgroundColor: r.source === 'AI' ? '#ede9fe' : colors.surfaceContainerHigh }]}>
                <MaterialIcons name={r.source === 'AI' ? 'auto-awesome' : 'summarize'} size={13} color={r.source === 'AI' ? '#5b21b6' : colors.onSurfaceVariant} />
                <Text style={[s.badgeText, { color: r.source === 'AI' ? '#5b21b6' : colors.onSurfaceVariant }]}>{r.source === 'AI' ? 'AI analysis' : 'Summary'}</Text>
              </View>
              {!r.inProgress && r.id && <Pressable onPress={regenerate} disabled={busy} hitSlop={8}>{busy ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={s.link}>Regenerate</Text>}</Pressable>}
            </View>
            <Text style={s.headline}>{r.narrative.headline}</Text>
            <Text style={s.body2}>{r.narrative.summary}</Text>
            {!!r.narrative.note && <Text style={s.note}>{r.narrative.note}</Text>}
            <View style={{ gap: 8, marginTop: 4 }}>
              {r.narrative.highlights.map((h, i) => { const tone = TONE[h.tone] || TONE.info; return (
                <View key={i} style={[s.highlight, { backgroundColor: tone.bg }]}>
                  <MaterialIcons name={tone.icon as any} size={18} color={tone.color} />
                  <View style={{ flex: 1 }}><Text style={[s.hTitle, { color: tone.color }]}>{h.title}</Text><Text style={s.hDetail}>{h.detail}</Text></View>
                </View>
              ); })}
            </View>
            <Text style={s.h2}>What you could do</Text>
            {r.narrative.suggestions.map((x, i) => <View key={i} style={s.sugRow}><Text style={s.bullet}>•</Text><Text style={[s.body2, { flex: 1 }]}>{x}</Text></View>)}
            <Text style={s.fine}>{r.inProgress ? 'Live view: updates as you add transactions.' : `Written ${ago(r.generatedAt)}.`} The numbers are calculated by PFinanc from your recorded transactions; the AI only explains them. This is not financial advice.</Text>
          </View>

          {r.stats.dataQuality.pendingSmsDrafts > 0 && (
            <Pressable style={[s.card, s.draftCard]} onPress={() => onNavigate && onNavigate('smsReview')}>
              <MaterialIcons name="sms" size={22} color="#92400e" />
              <View style={{ flex: 1 }}><Text style={s.hTitle}>{r.stats.dataQuality.pendingSmsDrafts} transaction{r.stats.dataQuality.pendingSmsDrafts === 1 ? '' : 's'} waiting for your approval</Text><Text style={s.muted}>This report does not include them yet. Tap to review.</Text></View>
              <MaterialIcons name="chevron-right" size={20} color="#92400e" />
            </Pressable>
          )}

          {t.transactionCount > 0 && (<>
            <View style={s.card}>
              <Text style={s.h2}>{kind === 'weekly' ? 'Day by day' : 'Through the month'}</Text>
              <View style={s.bars}>
                {r.stats.daily.map((d) => {
                  const busiest = r.stats.busiestDay?.date === d.date;
                  return (
                    <View key={d.date} style={s.barCol}>
                      <View style={s.barTrack}><View style={[s.bar, { height: Math.max(d.spend > 0 ? 3 : 0, (d.spend / maxDaily) * 92), backgroundColor: busiest ? '#c9962f' : colors.primaryContainer }]} /></View>
                      {(kind === 'weekly' || Number(dayNum(d.date)) % 5 === 1) && <Text style={s.barLabel}>{kind === 'weekly' ? dayName(d.date).slice(0, 3) : dayNum(d.date)}</Text>}
                    </View>
                  );
                })}
              </View>
              {r.stats.busiestDay && <Text style={s.muted}>Busiest day: {shortDate(r.stats.busiestDay.date)} with {inr(r.stats.busiestDay.spend)}.</Text>}
            </View>

            {r.stats.categories.length > 0 && (
              <View style={s.card}>
                <Text style={s.h2}>Where it went</Text>
                {r.stats.categories.map((c, i) => (
                  <View key={c.name} style={{ gap: 5 }}>
                    <View style={s.rowBetween}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}><View style={[s.dot, { backgroundColor: CAT_COLORS[i % CAT_COLORS.length] }]} /><Text style={s.catName} numberOfLines={1}>{c.name}</Text></View>
                      <Text style={s.catAmt}>{inr(c.amount)}{c.sharePct !== null ? <Text style={s.muted}> · {Math.round(c.sharePct)}%</Text> : null}</Text>
                    </View>
                    <View style={s.track}><View style={[s.fill, { width: `${Math.max(2, (c.amount / maxCat) * 100)}%`, backgroundColor: CAT_COLORS[i % CAT_COLORS.length] }]} /></View>
                    {c.changePct !== null && Math.abs(c.changePct) >= 10 && <Text style={[s.muted, { color: c.changePct > 0 ? '#b45309' : '#0f7a4f' }]}>{c.changePct > 0 ? '▲' : '▼'} {Math.abs(Math.round(c.changePct))}% vs the {unit} before ({inr(c.previousAmount)})</Text>}
                  </View>
                ))}
              </View>
            )}

            {r.stats.topMerchants.length > 0 && (
              <View style={s.card}>
                <Text style={s.h2}>Top places</Text>
                {r.stats.topMerchants.map((m) => <View key={m.name} style={s.rowBetween}><Text style={s.catName} numberOfLines={1}>{m.name}</Text><Text style={s.catAmt}>{inr(m.amount)}<Text style={s.muted}> · {m.count}×</Text></Text></View>)}
              </View>
            )}

            {r.stats.largestExpenses.length > 0 && (
              <View style={s.card}>
                <Text style={s.h2}>Biggest payments</Text>
                {r.stats.largestExpenses.map((e, i) => <View key={i} style={s.rowBetween}><View style={{ flex: 1 }}><Text style={s.catName} numberOfLines={1}>{e.name}</Text><Text style={s.muted}>{shortDate(e.date)}{e.category ? ` · ${e.category}` : ''}</Text></View><Text style={s.catAmt}>{inr(e.amount)}</Text></View>)}
              </View>
            )}

            {r.stats.budgets.length > 0 && (
              <View style={s.card}>
                <Text style={s.h2}>Budgets</Text>
                {r.stats.budgets.map((b) => { const used = Math.min(100, b.usedPct || 0); const over = (b.usedPct || 0) >= 100; return (
                  <View key={b.category} style={{ gap: 5 }}>
                    <View style={s.rowBetween}><Text style={s.catName}>{b.category}</Text><Text style={s.catAmt}>{inr(b.spent)}<Text style={s.muted}> of {inr(b.budget)}</Text></Text></View>
                    <View style={s.track}><View style={[s.fill, { width: `${used}%`, backgroundColor: over ? '#dc2626' : (b.usedPct || 0) >= 80 ? '#c9962f' : '#2f7a5b' }]} /></View>
                  </View>
                ); })}
              </View>
            )}
          </>)}

          {t.transactionCount === 0 && (
            <View style={s.empty}><MaterialIcons name="receipt-long" size={42} color={colors.outline} /><Text style={s.emptyText}>No transactions in this {unit} yet.</Text></View>
          )}
        </>)}
        <View style={{ height: 150 }} />
      </ScrollView>
    </View>
  );
};

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  title: { fontSize: 20, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  segment: { flexDirection: 'row', marginHorizontal: 16, backgroundColor: colors.surfaceContainerHigh, borderRadius: 14, padding: 3 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 11 },
  segOn: { backgroundColor: colors.primaryContainer },
  segText: { fontSize: 13.5, fontFamily: 'Inter_700Bold', color: colors.onSurfaceVariant },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8 },
  navLabel: { fontSize: 16, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  navSub: { fontSize: 11.5, color: colors.onSurfaceVariant },
  body: { paddingHorizontal: 16, gap: 14 },
  center: { alignItems: 'center', gap: 10, paddingVertical: 50 },
  muted: { fontSize: 12, fontFamily: 'Inter_400Regular', color: colors.onSurfaceVariant, lineHeight: 17 },
  errBox: { flexDirection: 'row', gap: 8, backgroundColor: colors.errorContainer, padding: 12, borderRadius: 12, alignItems: 'flex-start' },
  hero: { backgroundColor: colors.primaryContainer, borderRadius: 22, padding: 18, gap: 8 },
  heroLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12.5, fontFamily: 'Inter_500Medium' },
  heroValue: { color: '#fff', fontSize: 34, fontFamily: 'Inter_700Bold' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  chipText: { fontSize: 12, fontFamily: 'Inter_700Bold' },
  heroRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  heroSub: { color: 'rgba(255,255,255,0.7)', fontSize: 11.5, fontFamily: 'Inter_500Medium' },
  heroSubV: { color: '#fff', fontSize: 14, fontFamily: 'Inter_700Bold' },
  card: { backgroundColor: colors.surfaceContainerLowest, borderRadius: 18, padding: 14, gap: 10, borderWidth: 1, borderColor: 'rgba(193,200,194,0.5)' },
  draftCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fef3c7', borderColor: '#f3d98a' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  badgeText: { fontSize: 11, fontFamily: 'Inter_700Bold' },
  link: { fontSize: 12.5, fontFamily: 'Inter_700Bold', color: colors.primary },
  headline: { fontSize: 18, fontFamily: 'Inter_700Bold', color: colors.onSurface, lineHeight: 24 },
  body2: { fontSize: 13.5, fontFamily: 'Inter_400Regular', color: colors.onSurface, lineHeight: 20 },
  note: { fontSize: 12, color: '#92400e', backgroundColor: '#fef3c7', padding: 10, borderRadius: 10, lineHeight: 17 },
  highlight: { flexDirection: 'row', gap: 10, padding: 11, borderRadius: 12, alignItems: 'flex-start' },
  hTitle: { fontSize: 13.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  hDetail: { fontSize: 12.5, color: colors.onSurface, lineHeight: 18, marginTop: 1 },
  h2: { fontSize: 14.5, fontFamily: 'Inter_700Bold', color: colors.onSurface, marginTop: 4 },
  sugRow: { flexDirection: 'row', gap: 8 },
  bullet: { fontSize: 14, color: colors.primary, fontFamily: 'Inter_700Bold' },
  fine: { fontSize: 11, color: colors.outline, lineHeight: 16 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 118, paddingTop: 6 },
  barCol: { flex: 1, alignItems: 'center', gap: 4, justifyContent: 'flex-end' },
  barTrack: { height: 92, justifyContent: 'flex-end', width: '100%', alignItems: 'center' },
  bar: { width: '78%', borderRadius: 4, minHeight: 0 },
  barLabel: { fontSize: 10, color: colors.onSurfaceVariant, position: 'absolute', bottom: -2 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  catName: { fontSize: 13.5, fontFamily: 'Inter_500Medium', color: colors.onSurface, flexShrink: 1 },
  catAmt: { fontSize: 13.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  track: { height: 7, borderRadius: 4, backgroundColor: colors.surfaceContainerHigh, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 4 },
  empty: { alignItems: 'center', gap: 8, padding: 30 },
  emptyText: { fontSize: 13.5, color: colors.onSurfaceVariant },
});
