import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, TextInput, Switch } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';

interface Account { id: string; name: string; account_type: string; institution_name?: string | null }
type Action = 'NEW' | 'ADD' | 'REDUCE' | 'UNCHANGED' | 'TRADE' | 'DUPLICATE' | 'CLOSE';
interface PlanRow {
  key: string; name: string; symbol: string | null; isin: string | null; action: Action; side: 'BUY' | 'SELL' | null;
  quantity: number; statementQuantity: number | null; currentQuantity: number; price: number | null; amount: number | null; date: string;
  newSecurity: boolean; symbolGuessed: boolean; priceEstimated: boolean; note: string | null;
}
interface Plan {
  account: { id: string | null; name: string; willCreate: boolean }; kind: 'HOLDINGS' | 'ORDERS'; assetType: 'STOCK' | 'MUTUAL_FUND';
  rows: PlanRow[]; skipped: Array<{ line: number; name: string; reason: string }>; warnings: string[];
  summary: { new: number; add: number; reduce: number; unchanged: number; trades: number; duplicates: number; close: number; skipped: number };
}
interface Result { account: string; created: { account: boolean; securities: number }; buys: number; sells: number; unchanged: number; duplicates: number }
type Step = 'setup' | 'review' | 'done';

const BROKERS = ['Groww', 'Zerodha', 'Upstox', 'Kuvera', 'ICICI Direct', 'HDFC Securities'];
const LABEL: Record<Action, { text: string; color: string; icon: keyof typeof MaterialIcons.glyphMap }> = {
  NEW: { text: 'New', color: '#1b7f4b', icon: 'add-circle' },
  ADD: { text: 'Bought more', color: '#1b7f4b', icon: 'trending-up' },
  REDUCE: { text: 'Sold some', color: '#b3261e', icon: 'trending-down' },
  UNCHANGED: { text: 'No change', color: colors.outline, icon: 'check' },
  TRADE: { text: 'Trade', color: colors.primary, icon: 'swap-horiz' },
  DUPLICATE: { text: 'Already added', color: colors.outline, icon: 'check' },
  CLOSE: { text: 'Not in file', color: '#b3261e', icon: 'remove-circle' },
};
const units = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));
const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' });

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('Could not read that file.'));
    fr.readAsDataURL(blob);
  });
}

/** Import stocks and mutual funds from a broker that has no live connection (Groww, Zerodha, Upstox ...). */
export const BrokerImportScreen: React.FC<{ onBack?: () => void; onNavigate?: (screen: string) => void }> = ({ onBack, onNavigate }) => {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('setup');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState('');
  const [broker, setBroker] = useState('');
  const [file, setFile] = useState<{ name: string; csv?: string; b64?: string } | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [closeMissing, setCloseMissing] = useState(false);
  const [symbols, setSymbols] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  useEffect(() => {
    apiClient.get('/api/accounts')
      .then((r) => setAccounts((r?.data || []).filter((a: Account) => ['BROKERAGE', 'MUTUAL_FUND'].includes(a.account_type) && (a.institution_name || '').toLowerCase() !== 'angel one')))
      .catch(() => { /* the list is a convenience; typing a broker name still works */ });
  }, []);

  const body = (extra: Record<string, unknown> = {}) => ({
    ...(accountId ? { investment_account_id: accountId } : { broker: broker.trim() }),
    ...(file?.b64 ? { file_base64: file.b64 } : { content: file?.csv }),
    filename: file?.name,
    close_missing: closeMissing,
    skip: Array.from(skip),
    symbols,
    ...extra,
  });

  const chooseFile = async () => {
    setError('');
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.[0]) return;
      const a = res.assets[0];
      const name = a.name || 'holdings.csv';
      const resp = await fetch(a.uri);
      if (/\.(xlsx|xlsm)$/i.test(name)) setFile({ name, b64: await readAsDataUrl(await resp.blob()) });
      else {
        const csv = await resp.text();
        if (!csv.trim()) return setError('That file is empty.');
        setFile({ name, csv });
      }
      setPlan(null);
    } catch (e: any) { setError(e?.message || 'Could not open that file.'); }
  };

  const review = async (keepChoices = false) => {
    if (!file || (!accountId && broker.trim().length < 2)) return;
    setBusy(true); setError('');
    try {
      const r = await apiClient.post('/api/investments/broker-import/preview', body());
      if (!alive.current) return;
      setPlan(r.data);
      if (!keepChoices) { setSkip(new Set()); setCloseMissing(false); }
      setStep('review');
    } catch (e: any) { setError(e?.message || 'Could not read the file.'); }
    finally { if (alive.current) setBusy(false); }
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = await apiClient.post('/api/investments/broker-import/commit', body());
      setResult(r.data); setStep('done');
    } catch (e: any) { setError(e?.message || 'Could not save the changes.'); }
    finally { if (alive.current) setBusy(false); }
  };

  const reset = () => { setStep('setup'); setPlan(null); setFile(null); setResult(null); setSkip(new Set()); setSymbols({}); setError(''); };
  const toggle = (k: string) => { const n = new Set(skip); if (n.has(k)) n.delete(k); else n.add(k); setSkip(n); };
  const writes = (r: PlanRow) => r.action !== 'UNCHANGED' && r.action !== 'DUPLICATE' && !skip.has(r.key) && (r.action !== 'CLOSE' || closeMissing);
  const count = plan ? plan.rows.filter(writes).length : 0;
  const guessed = plan ? plan.rows.filter((r) => r.symbolGuessed) : [];
  const setupReady = !!file && (!!accountId || broker.trim().length >= 2);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable style={styles.iconBtn} onPress={step === 'review' ? () => setStep('setup') : onBack} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={20} color={colors.onSurface} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Import stocks & funds</Text>
          <Text style={styles.subtitle}>{step === 'setup' ? 'From a broker without a live connection' : step === 'review' ? 'Check what will change' : 'All done'}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {step === 'setup' && (
          <>
            <Text style={styles.help}>
              Download your holdings (or order history) from your broker as CSV or Excel, then add it here. Stocks and funds already in PFinanc are updated with the buys and sells the file shows. New ones are added. Importing the same file twice changes nothing.
            </Text>

            <Text style={styles.label}>1. Which broker?</Text>
            {accounts.length > 0 && (
              <View style={styles.chips}>
                {accounts.map((a) => (
                  <Pressable key={a.id} style={[styles.chip, accountId === a.id && styles.chipOn]} onPress={() => { setAccountId(accountId === a.id ? '' : a.id); setBroker(''); }}>
                    <Text style={[styles.chipText, accountId === a.id && styles.chipTextOn]}>{a.name}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <View style={styles.chips}>
              {BROKERS.map((b) => (
                <Pressable key={b} style={[styles.chip, !accountId && broker === b && styles.chipOn]} onPress={() => { setAccountId(''); setBroker(b); }}>
                  <Text style={[styles.chipText, !accountId && broker === b && styles.chipTextOn]}>{b}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput style={styles.input} placeholder="Or type another broker name" placeholderTextColor={colors.outline} value={accountId ? '' : broker} onChangeText={(t) => { setAccountId(''); setBroker(t); }} maxLength={40} />

            <Text style={styles.label}>2. Add the file</Text>
            <Pressable style={styles.ghostBtn} onPress={chooseFile}>
              <MaterialIcons name="upload-file" size={20} color={colors.onSurface} />
              <Text style={styles.ghostText}>{file ? file.name : 'Choose CSV or Excel file'}</Text>
            </Pressable>
            <Text style={styles.muted}>Holdings file: one row per stock or fund with quantity and average price. Order file: one row per buy or sell with its date.</Text>
          </>
        )}

        {step === 'review' && plan && (
          <>
            <View style={styles.summary}>
              <Text style={styles.summaryBig}>{plan.assetType === 'MUTUAL_FUND' ? 'Mutual funds' : 'Stocks'} • {plan.kind === 'ORDERS' ? 'order history' : 'holdings'}</Text>
              <Text style={styles.summarySmall}>
                {plan.account.willCreate ? `New account "${plan.account.name}" will be created. ` : `Into ${plan.account.name}. `}
                {plan.kind === 'HOLDINGS'
                  ? `${plan.summary.new} new, ${plan.summary.add} bought more, ${plan.summary.reduce} sold some, ${plan.summary.unchanged} unchanged.`
                  : `${plan.summary.trades} trades to add, ${plan.summary.duplicates} already added.`}
              </Text>
            </View>
            {plan.warnings.map((w, i) => <Text key={i} style={styles.warn}>{w}</Text>)}

            {guessed.length > 0 && (
              <View style={styles.warnBox}>
                <Text style={styles.cardTitle}>Trading symbol needed</Text>
                <Text style={styles.muted}>These stocks have no symbol in the file and none was found online. Type the NSE symbol (for example TCS) so live prices work, then tap Check again.</Text>
                {guessed.map((g) => (
                  <TextInput key={g.key} style={styles.input} placeholder={`Symbol for ${g.name}`} placeholderTextColor={colors.outline} autoCapitalize="characters" value={symbols[g.key] ?? ''} onChangeText={(t) => setSymbols({ ...symbols, [g.key]: t })} />
                ))}
                <Pressable onPress={() => review(true)}><Text style={styles.link}>Check again</Text></Pressable>
              </View>
            )}

            {plan.rows.map((r) => {
              const meta = LABEL[r.action];
              const inactive = r.action === 'UNCHANGED' || r.action === 'DUPLICATE';
              const off = skip.has(r.key) || (r.action === 'CLOSE' && !closeMissing);
              return (
                <View key={r.key} style={[styles.rowCard, (inactive || off) && { opacity: 0.55 }]}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.cardTitle} numberOfLines={2}>{r.name}</Text>
                      <Text style={styles.muted}>{[r.symbol, r.isin].filter(Boolean).join(' • ') || (r.newSecurity ? 'New to PFinanc' : '')}</Text>
                    </View>
                    <View style={[styles.tag, { backgroundColor: `${meta.color}1f` }]}>
                      <MaterialIcons name={meta.icon} size={13} color={meta.color} />
                      <Text style={[styles.tagText, { color: meta.color }]}>{meta.text}</Text>
                    </View>
                  </View>
                  {r.action === 'TRADE' || r.action === 'DUPLICATE'
                    ? <Text style={styles.detail}>{r.side === 'SELL' ? 'Sold' : 'Bought'} {units(r.quantity)} on {shortDate(r.date)}{r.price ? ` at ${inr(r.price, { decimals: 2 })}` : ''}</Text>
                    : r.action === 'UNCHANGED'
                      ? <Text style={styles.detail}>{units(r.currentQuantity)} held, file shows the same</Text>
                      : <Text style={styles.detail}>
                          {units(r.currentQuantity)} held → {units(r.statementQuantity ?? 0)} in file. {r.side === 'SELL' ? 'Sell' : 'Buy'} {units(r.quantity)}{r.price ? ` at ${inr(r.price, { decimals: 2 })}` : ''}{r.amount ? ` (${inr(r.amount)})` : ''}
                        </Text>}
                  {r.note ? <Text style={[styles.muted, r.priceEstimated && { color: '#8a5a00' }]}>{r.note}</Text> : null}
                  {!inactive && r.action !== 'CLOSE' && (
                    <Pressable onPress={() => toggle(r.key)}><Text style={styles.link}>{skip.has(r.key) ? 'Include this row' : 'Leave this row out'}</Text></Pressable>
                  )}
                </View>
              );
            })}

            {plan.summary.close > 0 && (
              <View style={styles.rowCard}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={styles.cardTitle}>Close holdings not in the file</Text>
                    <Text style={styles.muted}>Only turn this on if the file lists everything you own with this broker. Those holdings are then counted as sold.</Text>
                  </View>
                  <Switch value={closeMissing} onValueChange={setCloseMissing} />
                </View>
              </View>
            )}

            {plan.skipped.length > 0 && (
              <View style={styles.rowCard}>
                <Text style={styles.cardTitle}>{plan.skipped.length} rows left out</Text>
                {plan.skipped.slice(0, 8).map((s, i) => <Text key={i} style={styles.muted}>{s.name || `Row ${s.line}`}: {s.reason}</Text>)}
              </View>
            )}
          </>
        )}

        {step === 'done' && result && (
          <View style={styles.center}>
            <MaterialIcons name="check-circle" size={56} color={colors.primaryContainer} />
            <Text style={styles.cardTitle}>{result.buys + result.sells === 0 ? 'Already up to date' : `${result.buys} buys and ${result.sells} sells recorded`}</Text>
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              {result.account}{result.created.securities ? `. ${result.created.securities} new stocks or funds added` : ''}{result.unchanged ? `. ${result.unchanged} unchanged` : ''}{result.duplicates ? `. ${result.duplicates} already added` : ''}.
            </Text>
            <Pressable style={[styles.primaryBtn, { alignSelf: 'stretch', marginTop: 10 }]} onPress={() => onNavigate?.('portfolio')}><Text style={styles.primaryText}>View portfolio</Text></Pressable>
            <Pressable onPress={reset}><Text style={styles.link}>Import another file</Text></Pressable>
          </View>
        )}
      </ScrollView>

      {step !== 'done' && (
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          {step === 'setup' ? (
            <Pressable style={[styles.primaryBtn, (!setupReady || busy) && { opacity: 0.6 }]} disabled={!setupReady || busy} onPress={() => review()}>
              {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryText}>Review changes</Text>}
            </Pressable>
          ) : (
            <Pressable style={[styles.primaryBtn, (busy || count === 0) && { opacity: 0.6 }]} disabled={busy || count === 0} onPress={save}>
              {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryText}>{count === 0 ? 'Nothing to change' : `Apply ${count} change${count > 1 ? 's' : ''}`}</Text>}
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colors.surface },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerLow },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 20, color: colors.primary },
  subtitle: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  help: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 19, color: colors.onSurfaceVariant },
  label: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onSurface, marginTop: 6 },
  cardTitle: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onSurface },
  muted: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  detail: { fontFamily: 'Inter_500Medium', fontSize: 13, color: colors.onSurface },
  link: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.primaryContainer },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: colors.error },
  warn: { fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 17, color: '#8a5a00' },
  warnBox: { padding: 14, borderRadius: 16, backgroundColor: '#fff6e0', gap: 8 },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, padding: 12, fontFamily: 'Inter_500Medium', fontSize: 14, color: colors.onSurface, backgroundColor: colors.surfaceContainerLowest },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18, borderWidth: 1, borderColor: colors.outlineVariant },
  chipOn: { backgroundColor: colors.primaryContainer, borderColor: colors.primaryContainer },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.onSurface },
  chipTextOn: { color: colors.onPrimary },
  ghostBtn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 12, backgroundColor: colors.surfaceContainerLow },
  ghostText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onSurface },
  primaryBtn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 15, borderRadius: 14, backgroundColor: colors.primaryContainer },
  primaryText: { fontFamily: 'Inter_700Bold', fontSize: 15, color: colors.onPrimary },
  center: { alignItems: 'center', gap: 10, paddingVertical: 24 },
  summary: { padding: 16, borderRadius: 18, backgroundColor: colors.primary, gap: 4 },
  summaryBig: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 18, color: colors.onPrimary },
  summarySmall: { fontFamily: 'Inter_500Medium', fontSize: 13, color: colors.primaryFixedDim },
  rowCard: { padding: 14, borderRadius: 16, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant, gap: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  tagText: { fontFamily: 'Inter_700Bold', fontSize: 11 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 12, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
});
