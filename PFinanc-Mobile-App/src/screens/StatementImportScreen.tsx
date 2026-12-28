import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, TextInput, Switch } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';

interface Account { id: string; name: string; account_type: string; institution_name?: string | null }
interface Upload { importId: string; filename: string; transactionRowCount: number; parsedRowCount: number; warningMessage?: string | null }
interface Row { aiResultId: string; parsedRowId: string; date: string | null; description: string; amount: number; direction: 'DEBIT' | 'CREDIT'; suggestedCategory: string; suggestedCategoryId: string | null; isDuplicate: boolean; duplicateReason: string | null }
interface Category { id: string; name: string; type: string }
type Step = 'account' | 'file' | 'analysing' | 'review' | 'done';

const NO_BANK_TYPES = ['CASH'];
const shortDate = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '–');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Bank statement import: choose the account, pick a CSV, let PFinanc sort the rows, check them and save. */
export const StatementImportScreen: React.FC<{ onBack?: () => void; onNavigate?: (screen: string, params?: { filter?: string }) => void }> = ({ onBack, onNavigate }) => {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('account');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [account, setAccount] = useState<Account | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [pickFor, setPickFor] = useState('');
  const [includeDup, setIncludeDup] = useState(false);
  const [committed, setCommitted] = useState(0);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  useEffect(() => {
    apiClient.get('/api/accounts')
      .then((r) => setAccounts((r?.data || []).filter((a: Account) => !NO_BANK_TYPES.includes(a.account_type))))
      .catch((e: any) => setError(e?.message || 'Could not load your accounts.'));
  }, []);

  const sendCsv = async (csv: string, filename: string, allowDuplicateFile = false) => {
    if (!account) return;
    setBusy(true); setError('');
    try {
      const r = await apiClient.post('/api/statement-imports/upload', { account_id: account.id, csv_content: csv, filename, allow_duplicate_file: allowDuplicateFile });
      setUpload(r.data);
      if (!r.data.transactionRowCount) setError('No transactions were found in this file. Check it is a bank statement in CSV format.');
    } catch (e: any) {
      setError(/already|duplicate/i.test(e?.message || '') ? 'This exact file was imported before. Tap "Import again anyway" if you want to repeat it.' : e?.message || 'Upload failed.');
    } finally { setBusy(false); }
  };

  const chooseFile = async () => {
    setError('');
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'text/plain', 'application/vnd.ms-excel', '*/*'], copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.[0]) return;
      const a = res.assets[0];
      const text = await (await fetch(a.uri)).text();
      if (!text.trim()) return setError('That file is empty.');
      await sendCsv(text, a.name || 'statement.csv');
    } catch (e: any) { setError(e?.message || 'Could not open that file.'); }
  };

  const analyse = async (forceMock = false) => {
    if (!upload) return;
    setStep('analysing'); setError('');
    try {
      await apiClient.post(`/api/statement-imports/${upload.importId}/ai-run`, { force_mock: forceMock, async_execution: true });
      for (let i = 0; i < 90 && alive.current; i++) {
        await wait(2000);
        const st = (await apiClient.get(`/api/statement-imports/${upload.importId}`)).data?.status;
        if (st === 'READY_FOR_REVIEW' || st === 'AI_PARTIAL_FAILURE' || st === 'COMPLETED') break;
        if (st === 'FAILED') throw new Error('The analysis could not finish.');
        if (i === 89) throw new Error('This is taking too long. Try again in a minute.');
      }
      const rev = (await apiClient.get(`/api/statement-imports/${upload.importId}/review`)).data;
      if (!alive.current) return;
      setRows(rev.results || []);
      setCats(rev.categories || []);
      setOverrides({}); setIncludeDup(false);
      setStep('review');
    } catch (e: any) {
      if (!alive.current) return;
      setError(`${e?.message || 'Analysis failed.'} You can retry with basic categories, which needs no online service.`);
      setStep('file');
    }
  };

  const confirm = async () => {
    if (!upload) return;
    setBusy(true); setError('');
    try {
      const row_overrides: Record<string, { category_id: string }> = {};
      Object.entries(overrides).forEach(([rid, cid]) => { row_overrides[rid] = { category_id: cid }; });
      const r = await apiClient.post(`/api/statement-imports/${upload.importId}/confirm`, { include_duplicates: includeDup, row_overrides });
      setCommitted(r.data?.committedCount ?? 0);
      setStep('done');
    } catch (e: any) { setError(e?.message || 'Could not save the transactions.'); }
    finally { setBusy(false); }
  };

  const reset = useCallback(() => { setUpload(null); setRows([]); setPasted(''); setError(''); setStep('account'); setAccount(null); }, []);
  const toSave = rows.filter((r) => includeDup || !r.isDuplicate);
  const dupCount = rows.filter((r) => r.isDuplicate).length;
  const catName = (r: Row) => cats.find((c) => c.id === (overrides[r.parsedRowId] || r.suggestedCategoryId))?.name || r.suggestedCategory || 'Uncategorised';

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable style={styles.iconBtn} onPress={step === 'account' || step === 'done' ? onBack : () => (step === 'review' ? setStep('file') : step === 'file' ? reset() : undefined)} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={20} color={colors.onSurface} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Import statement</Text>
          <Text style={styles.subtitle}>{step === 'account' ? 'Step 1 of 3 • Choose the account' : step === 'file' || step === 'analysing' ? 'Step 2 of 3 • Add the file' : step === 'review' ? 'Step 3 of 3 • Check and save' : 'All done'}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {step === 'account' && (
          <>
            <Text style={styles.help}>Which account is this statement from? Download the statement as CSV from your bank's app or website.</Text>
            {accounts.length === 0 && !error && <ActivityIndicator color={colors.primary} />}
            {accounts.map((a) => (
              <Pressable key={a.id} style={styles.card} onPress={() => { setAccount(a); setStep('file'); }}>
                <View style={styles.badge}><Text style={styles.badgeText}>{(a.name || '?')[0].toUpperCase()}</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{a.name}</Text>
                  <Text style={styles.muted}>{a.institution_name || a.account_type.replace('_', ' ').toLowerCase()}</Text>
                </View>
                <MaterialIcons name="chevron-right" size={22} color={colors.outline} />
              </Pressable>
            ))}
          </>
        )}

        {(step === 'file' || step === 'analysing') && account && (
          <>
            <View style={styles.card}>
              <MaterialIcons name="account-balance" size={22} color={colors.primary} />
              <View style={{ flex: 1 }}><Text style={styles.cardTitle}>{account.name}</Text><Text style={styles.muted}>Statement goes into this account</Text></View>
              {!upload && <Pressable onPress={reset}><Text style={styles.link}>Change</Text></Pressable>}
            </View>

            {!upload ? (
              <>
                <Pressable style={[styles.primaryBtn, busy && { opacity: 0.6 }]} onPress={chooseFile} disabled={busy}>
                  {busy ? <ActivityIndicator color={colors.onPrimary} /> : <><MaterialIcons name="upload-file" size={20} color={colors.onPrimary} /><Text style={styles.primaryText}>Choose CSV file</Text></>}
                </Pressable>
                <Text style={styles.muted}>Or paste the statement text here:</Text>
                <TextInput style={[styles.input, { height: 120, textAlignVertical: 'top' }]} multiline placeholder={'Date,Description,Debit,Credit,Balance\n05/12/2026,Swiggy,450,,12000'} placeholderTextColor={colors.outline} value={pasted} onChangeText={setPasted} autoCapitalize="none" autoCorrect={false} />
                <Pressable style={[styles.ghostBtn, (!pasted.trim() || busy) && { opacity: 0.5 }]} disabled={!pasted.trim() || busy} onPress={() => sendCsv(pasted, 'pasted-statement.csv')}><Text style={styles.ghostText}>Use pasted text</Text></Pressable>
                {/already|duplicate/i.test(error) && pasted.trim() ? <Pressable onPress={() => sendCsv(pasted, 'pasted-statement.csv', true)}><Text style={styles.link}>Import again anyway</Text></Pressable> : null}
              </>
            ) : (
              <View style={styles.card}>
                <MaterialIcons name="description" size={22} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{upload.filename}</Text>
                  <Text style={styles.muted}>{upload.transactionRowCount} transactions found</Text>
                  {upload.warningMessage ? <Text style={[styles.muted, { color: colors.secondary }]}>{upload.warningMessage}</Text> : null}
                </View>
              </View>
            )}

            {step === 'analysing' && (
              <View style={styles.center}><ActivityIndicator color={colors.primary} /><Text style={styles.muted}>Sorting your transactions into categories…</Text></View>
            )}
            {upload && step === 'file' && upload.transactionRowCount > 0 && (
              <>
                <Pressable style={styles.primaryBtn} onPress={() => analyse(false)}><Text style={styles.primaryText}>Sort into categories</Text><MaterialIcons name="arrow-forward" size={18} color={colors.onPrimary} /></Pressable>
                <Pressable onPress={() => analyse(true)}><Text style={[styles.link, { textAlign: 'center' }]}>Use basic categories (no online service)</Text></Pressable>
                <Pressable onPress={() => { setUpload(null); setError(''); }}><Text style={[styles.muted, { textAlign: 'center' }]}>Choose a different file</Text></Pressable>
              </>
            )}
          </>
        )}

        {step === 'review' && (
          <>
            <View style={styles.summary}>
              <Text style={styles.summaryBig}>{toSave.length} <Text style={styles.summarySmall}>transactions will be saved</Text></Text>
              <Text style={styles.summarySmall}>{dupCount ? `${dupCount} look like duplicates of entries you already have` : 'No duplicates found'}</Text>
            </View>
            {dupCount > 0 && (
              <View style={[styles.card, { justifyContent: 'space-between' }]}>
                <Text style={[styles.cardTitle, { flex: 1 }]}>Save duplicates too</Text>
                <Switch value={includeDup} onValueChange={setIncludeDup} />
              </View>
            )}
            <Text style={styles.muted}>Tap a category to change it.</Text>
            {rows.map((r) => {
              const skip = r.isDuplicate && !includeDup;
              return (
                <View key={r.aiResultId} style={[styles.txCard, skip && { opacity: 0.45 }]}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text style={styles.cardTitle} numberOfLines={1}>{r.description}</Text>
                      <Text style={styles.muted}>{shortDate(r.date)}{skip ? ' • duplicate, will be skipped' : ''}</Text>
                    </View>
                    <Text style={[styles.amount, { color: r.direction === 'CREDIT' ? colors.primaryContainer : colors.onSurface }]}>{r.direction === 'CREDIT' ? '+' : '-'}{inr(r.amount)}</Text>
                  </View>
                  <Pressable style={styles.catChip} onPress={() => setPickFor(pickFor === r.parsedRowId ? '' : r.parsedRowId)}>
                    <MaterialIcons name="label-outline" size={14} color={colors.primary} /><Text style={styles.catText}>{catName(r)}</Text>
                  </Pressable>
                  {pickFor === r.parsedRowId && (
                    <View style={styles.chips}>
                      {cats.filter((c) => c.type === 'BOTH' || c.type === (r.direction === 'CREDIT' ? 'INCOME' : 'EXPENSE')).map((c) => (
                        <Pressable key={c.id} style={styles.chip} onPress={() => { setOverrides({ ...overrides, [r.parsedRowId]: c.id }); setPickFor(''); }}><Text style={styles.chipText}>{c.name}</Text></Pressable>
                      ))}
                    </View>
                  )}
                </View>
              );
            })}
          </>
        )}

        {step === 'done' && (
          <View style={styles.center}>
            <MaterialIcons name="check-circle" size={56} color={colors.primaryContainer} />
            <Text style={styles.cardTitle}>{committed} transactions saved</Text>
            <Text style={styles.muted}>They are now in your Transactions and reports.</Text>
            <Pressable style={[styles.primaryBtn, { alignSelf: 'stretch', marginTop: 10 }]} onPress={() => onNavigate?.('history')}><Text style={styles.primaryText}>View transactions</Text></Pressable>
            <Pressable onPress={reset}><Text style={styles.link}>Import another statement</Text></Pressable>
          </View>
        )}
      </ScrollView>

      {step === 'review' && (
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <Pressable style={[styles.primaryBtn, (busy || toSave.length === 0) && { opacity: 0.6 }]} disabled={busy || toSave.length === 0} onPress={confirm}>
            {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryText}>Save {toSave.length} transactions</Text>}
          </Pressable>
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
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant },
  badge: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryFixed },
  badgeText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 16, color: colors.primary },
  cardTitle: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onSurface },
  muted: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  link: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.primaryContainer },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: colors.error },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, padding: 12, fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurface },
  primaryBtn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 15, borderRadius: 14, backgroundColor: colors.primaryContainer },
  primaryText: { fontFamily: 'Inter_700Bold', fontSize: 15, color: colors.onPrimary },
  ghostBtn: { alignItems: 'center', paddingVertical: 12, borderRadius: 12, backgroundColor: colors.surfaceContainerLow },
  ghostText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onSurface },
  center: { alignItems: 'center', gap: 10, paddingVertical: 24 },
  summary: { padding: 16, borderRadius: 18, backgroundColor: colors.primary, gap: 4 },
  summaryBig: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 24, color: colors.onPrimary },
  summarySmall: { fontFamily: 'Inter_500Medium', fontSize: 13, color: colors.primaryFixedDim },
  txCard: { padding: 14, borderRadius: 16, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant, gap: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  amount: { fontFamily: 'Inter_700Bold', fontSize: 14 },
  catChip: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: colors.surfaceContainerLow },
  catText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.primary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.outlineVariant },
  chipText: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurface },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 12, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
});
