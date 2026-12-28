import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Modal, TextInput, ScrollView, ActivityIndicator, Alert } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';

interface VoiceAIModalProps {
  visible: boolean;
  onClose: () => void;
  /** Called after a transaction was saved, so screens can reload. */
  onSaved?: () => void;
  /** When set, the sheet reads this receipt photo instead of listening: it fills the draft and the person checks it. */
  receipt?: { base64: string; mime: string } | null;
}

type Named = { id: string; name: string; type?: string | null; category_type?: string | null };
type Draft = {
  transcript: string; amount: number | null; transaction_type: 'EXPENSE' | 'INCOME'; merchant_name: string | null; description: string | null;
  transaction_date: string; account_id: string | null; category_id: string | null; confidence: number; language: string | null;
};

const MAX_SECONDS = 60;
// Small, mono, 16 kHz: plenty for speech and quick to upload.
const RECORDING_OPTIONS = { ...RecordingPresets.HIGH_QUALITY, sampleRate: 16000, numberOfChannels: 1, bitRate: 32000 };

const readBase64 = (uri: string) =>
  new Promise<string>(async (resolve, reject) => {
    try {
      const blob = await (await fetch(uri)).blob();
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = () => reject(new Error('Could not read the recording.'));
      reader.readAsDataURL(blob);
    } catch (e) { reject(e); }
  });

const fmtTime = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export const VoiceAIModal: React.FC<VoiceAIModalProps> = ({ visible, onClose, onSaved, receipt }) => {
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const recState = useAudioRecorderState(recorder, 250);
  const [mode, setMode] = useState<'voice' | 'text'>('voice');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<'parsing' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [amountText, setAmountText] = useState('');
  const [merchant, setMerchant] = useState('');
  const [note, setNote] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Named[]>([]);
  const [categories, setCategories] = useState<Named[]>([]);
  const recording = recState.isRecording;
  const stopping = useRef(false);

  const reset = useCallback(() => {
    setDraft(null); setError(null); setTyped(''); setBusy(null);
  }, []);

  // Fresh start every time the sheet opens; load the lists used to pick account and category.
  useEffect(() => {
    if (!visible) { if (recorder.isRecording) recorder.stop().catch(() => {}); return; }
    reset();
    if (receipt) readReceipt();
    (async () => {
      try {
        const [a, c] = await Promise.all([apiClient.get('/api/accounts'), apiClient.get('/api/categories')]);
        const accs = Array.isArray(a?.data) ? a.data : a?.data?.accounts || [];
        setAccounts(accs.filter((x: any) => x.is_active !== false));
        setCategories(Array.isArray(c?.data) ? c.data : []);
      } catch { /* the draft can still be saved once the lists load later */ }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const applyDraft = (d: Draft) => {
    setDraft(d);
    setAmountText(d.amount != null ? String(d.amount) : '');
    setMerchant(d.merchant_name || '');
    setNote(d.description || '');
    setAccountId(d.account_id);
    setCategoryId(d.category_id);
  };

  const parse = async (payload: any) => {
    setBusy('parsing'); setError(null);
    try {
      const res = await apiClient.post('/api/voice/parse', payload);
      if (!res?.success) throw new Error(res?.error?.message || 'Could not understand that.');
      applyDraft(res.data);
    } catch (e: any) {
      setError(e?.message || 'Could not understand that. Try again or type it.');
    } finally { setBusy(null); }
  };

  const readReceipt = async () => {
    if (!receipt) return;
    setBusy('parsing'); setError(null);
    try {
      const res = await apiClient.post('/api/receipts/parse', { image_base64: receipt.base64, mime: receipt.mime });
      if (!res?.success) throw new Error(res?.error?.message || 'Could not read the receipt.');
      applyDraft(res.data);
    } catch (e: any) {
      setError(e?.message || 'Could not read the receipt. You can add it by hand instead.');
    } finally { setBusy(null); }
  };

  const startRecording = async () => {
    setError(null); setDraft(null);
    try {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) { setError('Microphone permission is off. Allow it in your phone settings, or use Text Prompt.'); return; }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (e: any) {
      setError(e?.message || 'Could not start the microphone.');
    }
  };

  const stopAndParse = useCallback(async () => {
    if (stopping.current) return;
    stopping.current = true;
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      const uri = recorder.uri;
      if (!uri) throw new Error('Nothing was recorded.');
      const base64 = await readBase64(uri);
      if (!base64) throw new Error('The recording was empty. Try again.');
      await parse({ audio_base64: base64, format: 'm4a' });
    } catch (e: any) {
      setError(e?.message || 'Could not process the recording.');
    } finally { stopping.current = false; }
  }, [recorder]);

  // One minute is the limit: stop and send on its own.
  useEffect(() => {
    if (recording && recState.durationMillis >= MAX_SECONDS * 1000) stopAndParse();
  }, [recording, recState.durationMillis, stopAndParse]);

  const save = async () => {
    const amount = parseFloat(amountText);
    if (!draft || !(amount > 0)) return Alert.alert('Enter an amount', 'Please check the amount before saving.');
    if (!accountId) return Alert.alert('Pick an account', 'Choose which account this was paid from.');
    if (!categoryId) return Alert.alert('Pick a category', 'Choose a category for this transaction.');
    const account = accounts.find((a) => a.id === accountId);
    setBusy('saving');
    try {
      const res = await apiClient.post('/api/transactions', {
        account_id: accountId, category_id: categoryId, transaction_type: draft.transaction_type, amount,
        currency: (account as any)?.currency || 'INR', transaction_date: draft.transaction_date,
        description: note || draft.transcript || null, merchant_name: merchant.trim() || null,
        source_type: 'MANUAL', status: 'CONFIRMED',
      });
      if (!res?.success) throw new Error(res?.error?.message || res?.message || 'Could not save.');
      onSaved && onSaved();
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Could not save the transaction.');
    } finally { setBusy(null); }
  };

  const typeMatches = (c: Named) => { const t = c.type || c.category_type; return !t || t === 'BOTH' || t === draft?.transaction_type; };
  const lowConfidence = !!draft && (draft.confidence < 0.6 || draft.amount == null);
  const working = busy !== null;

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheetContainer}>
          <View style={styles.dragHandle} />
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <View style={styles.headerIconWrapper}><MaterialIcons name="graphic-eq" size={16} color={colors.onPrimaryFixed} /></View>
              <View>
                <Text style={styles.headerTitle}>{receipt ? 'Scan receipt' : 'Voice entry'}</Text>
                <Text style={styles.headerSubtitle}>{receipt ? 'Check what was read, then save' : 'Speak in Gujarati, Hindi or English'}</Text>
              </View>
            </View>
            <Pressable onPress={onClose} style={styles.closeButton}><MaterialIcons name="close" size={22} color={colors.onSurfaceVariant} /></Pressable>
          </View>

          <ScrollView style={styles.scrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {!receipt && <View style={styles.modeSwitcherRow}>
              <View style={styles.modeSwitcher}>
                {(['voice', 'text'] as const).map((m) => (
                  <Pressable key={m} style={[styles.modeBtn, mode === m && styles.modeBtnActive]} disabled={recording || working} onPress={() => setMode(m)}>
                    <MaterialIcons name={m === 'voice' ? 'mic' : 'keyboard'} size={14} color={mode === m ? colors.primary : colors.onSurfaceVariant} />
                    <Text style={[styles.modeBtnText, mode === m && styles.modeBtnTextActive]}>{m === 'voice' ? 'Voice' : 'Text Prompt'}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.langBadge}>
                <MaterialIcons name="translate" size={14} color={colors.surfaceTint} />
                <Text style={styles.langBadgeText}>ગુજરાતી / हिंदी / EN</Text>
              </View>
            </View>}
            {!!receipt && !draft && busy === 'parsing' && (
              <View style={styles.listeningContainer}><ActivityIndicator color={colors.primary} /><Text style={styles.listeningSubtext}>Reading your receipt…</Text></View>
            )}
            {!!receipt && !draft && !busy && !!error && (
              <Pressable style={[styles.primaryBtn, { marginBottom: 12 }]} onPress={readReceipt}><MaterialIcons name="refresh" size={20} color={colors.onPrimary} /><Text style={styles.primaryBtnText}>Try again</Text></Pressable>
            )}

            {!receipt && !draft && mode === 'voice' && (
              <View style={styles.listeningContainer}>
                <View style={{ alignItems: 'center', gap: 12 }}>
                  <Pressable
                    onPress={recording ? stopAndParse : startRecording}
                    disabled={working}
                    style={[styles.primaryBtn, { paddingHorizontal: 28, backgroundColor: recording ? colors.error : colors.primary, opacity: working ? 0.6 : 1 }]}
                  >
                    <MaterialIcons name={recording ? 'stop' : 'mic'} size={22} color={colors.onPrimary} />
                    <Text style={styles.primaryBtnText}>{recording ? 'Stop and send' : busy === 'parsing' ? 'Understanding…' : 'Tap to speak'}</Text>
                  </Pressable>
                  {recording && <Text style={styles.listeningText}>Listening… {fmtTime(recState.durationMillis)} / {fmtTime(MAX_SECONDS * 1000)}</Text>}
                  {busy === 'parsing' && <ActivityIndicator color={colors.primary} />}
                  {!recording && busy !== 'parsing' && (
                    <Text style={styles.listeningSubtext}>Try: "ચા પર વીસ રૂપિયા ખર્ચ્યા" or "Paid 850 at Blue Tokai by HDFC card"</Text>
                  )}
                </View>
              </View>
            )}

            {!receipt && !draft && mode === 'text' && (
              <View style={styles.listeningContainer}>
                <TextInput
                  style={[styles.speechText, { minHeight: 70, textAlignVertical: 'top' }]}
                  placeholder="e.g. Paid 850 rupees at Blue Tokai yesterday"
                  placeholderTextColor={colors.onSurfaceVariant}
                  value={typed} onChangeText={setTyped} multiline maxLength={500}
                />
                <Pressable style={[styles.primaryBtn, { marginTop: 12, opacity: typed.trim() && !working ? 1 : 0.5 }]} disabled={!typed.trim() || working} onPress={() => parse({ text: typed.trim() })}>
                  {busy === 'parsing' ? <ActivityIndicator color={colors.onPrimary} /> : <MaterialIcons name="auto-awesome" size={20} color={colors.onPrimary} />}
                  <Text style={styles.primaryBtnText}>Understand</Text>
                </Pressable>
              </View>
            )}

            {!!error && (
              <View style={[styles.speechBubble, { marginBottom: 16, backgroundColor: colors.errorContainer }]}>
                <MaterialIcons name="error-outline" size={18} color={colors.onErrorContainer} />
                <Text style={[styles.speechText, { color: colors.onErrorContainer, fontSize: 13 }]}>{error}</Text>
              </View>
            )}

            {draft && (
              <>
                <View style={styles.speechBubble}>
                  <MaterialIcons name="textsms" size={20} color={colors.surfaceTint} style={{ marginTop: 2 }} />
                  <Text style={styles.speechText}>{draft.transcript ? (receipt ? draft.transcript : `"${draft.transcript}"`) : 'Typed note'}</Text>
                </View>
                {lowConfidence && (
                  <Text style={[styles.budgetText, { marginTop: 8, color: colors.error }]}>
                    {draft.amount == null ? (receipt ? 'No total could be read. ' : 'No amount was heard. ') : ''}Please check the details before saving.
                  </Text>
                )}

                <View style={[styles.breakdownHeader, { marginTop: 16 }]}>
                  <Text style={styles.breakdownTitle}>CHECK AND EDIT</Text>
                  <Pressable onPress={() => { setDraft(null); setError(null); }}><Text style={styles.confidenceText}>Try again</Text></Pressable>
                </View>

                <View style={styles.breakdownCard}>
                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                    {(['EXPENSE', 'INCOME'] as const).map((t) => (
                      <Pressable key={t} style={[styles.modeBtn, draft.transaction_type === t && styles.modeBtnActive, { borderWidth: 1, borderColor: colors.outlineVariant }]}
                        onPress={() => { setDraft({ ...draft, transaction_type: t }); setCategoryId(null); }}>
                        <Text style={[styles.modeBtnText, draft.transaction_type === t && styles.modeBtnTextActive]}>{t === 'EXPENSE' ? 'Expense' : 'Income'}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={styles.outflowLabel}>Amount (₹)</Text>
                  <TextInput style={[styles.outflowValue, { paddingVertical: 2 }]} keyboardType="decimal-pad" value={amountText} onChangeText={setAmountText} placeholder="0" placeholderTextColor={colors.onSurfaceVariant} />
                  <Text style={[styles.outflowLabel, { marginTop: 8 }]}>Merchant</Text>
                  <TextInput style={styles.bentoValue} value={merchant} onChangeText={setMerchant} placeholder="Optional" placeholderTextColor={colors.onSurfaceVariant} />
                  <Text style={[styles.outflowLabel, { marginTop: 8 }]}>Note · {draft.transaction_date}</Text>
                  <TextInput style={styles.bentoValue} value={note} onChangeText={setNote} placeholder="Optional" placeholderTextColor={colors.onSurfaceVariant} />

                  <Text style={[styles.outflowLabel, { marginTop: 12 }]}>Account</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 6 }}>
                    {accounts.map((a) => (
                      <Pressable key={a.id} onPress={() => setAccountId(a.id)} style={[styles.langBadge, accountId === a.id && { backgroundColor: colors.primaryContainer }]}>
                        <Text style={[styles.langBadgeText, accountId === a.id && { color: colors.onPrimary }]}>{a.name}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  <Text style={[styles.outflowLabel, { marginTop: 8 }]}>Category</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 6 }}>
                    {categories.filter(typeMatches).map((c) => (
                      <Pressable key={c.id} onPress={() => setCategoryId(c.id)} style={[styles.langBadge, categoryId === c.id && { backgroundColor: colors.primaryContainer }]}>
                        <Text style={[styles.langBadgeText, categoryId === c.id && { color: colors.onPrimary }]}>{c.name}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>

                <Pressable style={[styles.primaryBtn, { opacity: working ? 0.6 : 1 }]} disabled={working} onPress={save}>
                  {busy === 'saving' ? <ActivityIndicator color={colors.onPrimary} /> : <MaterialIcons name="check-circle" size={20} color={colors.onPrimary} />}
                  <Text style={styles.primaryBtnText}>Confirm & Save</Text>
                </Pressable>
              </>
            )}
            <View style={{ height: 40 }} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(11, 17, 15, 0.5)',
  },
  sheetContainer: {
    backgroundColor: colors.surfaceContainerLowest,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -12 },
    shadowOpacity: 0.15,
    shadowRadius: 32,
    elevation: 20,
  },
  dragHandle: {
    width: 36,
    height: 4,
    backgroundColor: 'rgba(193, 200, 194, 0.6)',
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 12,
    marginBottom: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(193, 200, 194, 0.2)',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconWrapper: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 18,
    color: colors.primary,
  },
  headerSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerSubtitle: {
    fontFamily: 'Inter_500Medium',
    fontSize: 10,
    color: colors.surfaceTint,
  },
  closeButton: {
    padding: 4,
  },
  scrollContent: {
    padding: 20,
  },
  modeSwitcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modeSwitcher: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceContainer,
    borderRadius: 20,
    padding: 4,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.3)',
  },
  modeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 16,
  },
  modeBtnActive: {
    backgroundColor: colors.surfaceContainerLowest,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  modeBtnText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    color: colors.onSurfaceVariant,
  },
  modeBtnTextActive: {
    color: colors.primary,
    fontFamily: 'Inter_600SemiBold',
  },
  langBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 16,
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.3)',
  },
  langBadgeText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    color: colors.onSurfaceVariant,
  },
  listeningContainer: {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.3)',
    marginBottom: 16,
  },
  listeningHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  listeningStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pulseDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.error,
  },
  listeningText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: colors.primary,
  },
  listeningSubtext: {
    fontFamily: 'Inter_500Medium',
    fontSize: 10,
    color: colors.onSurfaceVariant,
  },
  timerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.3)',
  },
  timerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceTint,
  },
  timerText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    color: colors.primary,
  },
  waveformContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 48,
    backgroundColor: 'rgba(255,255,255,0.8)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.2)',
    marginBottom: 14,
  },
  waveBar: {
    width: 6,
    backgroundColor: colors.primaryContainer,
    borderRadius: 3,
  },
  speechBubble: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.3)',
  },
  speechText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 20,
    color: colors.primary,
    flex: 1,
  },
  speechHighlight: {
    fontFamily: 'Inter_600SemiBold',
    textDecorationLine: 'underline',
    textDecorationColor: colors.primaryFixedDim,
  },
  breakdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  breakdownTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    letterSpacing: 0.5,
    color: colors.onSurfaceVariant,
  },
  confidenceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  confidenceText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    color: colors.surfaceTint,
  },
  breakdownCard: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.3)',
    marginBottom: 24,
  },
  breakdownHero: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(193, 200, 194, 0.2)',
    marginBottom: 12,
  },
  outflowLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    color: colors.onSurfaceVariant,
  },
  outflowValue: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 28,
    color: colors.primary,
    letterSpacing: -0.5,
  },
  budgetStatus: {
    alignItems: 'flex-end',
  },
  budgetBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryFixed,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 12,
  },
  budgetBadgeText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: colors.onPrimaryFixed,
  },
  budgetText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 10,
    color: colors.onSurfaceVariant,
    marginTop: 4,
  },
  bentoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  bentoCard: {
    width: '48%',
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(193, 200, 194, 0.2)',
  },
  bentoLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 10,
    color: colors.onSurfaceVariant,
    marginBottom: 4,
  },
  bentoValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bentoValue: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: colors.primary,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    paddingVertical: 14,
    borderRadius: 16,
  },
  primaryBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: colors.onPrimary,
  }
});
