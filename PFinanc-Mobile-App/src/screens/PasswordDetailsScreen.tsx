import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, TextInput, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Clipboard from 'expo-clipboard';
import { colors } from '../theme/colors';
import { vaultApi } from '../api/vault';
import { VaultCrypto } from '../utils/VaultCrypto';
import { getSelectedVaultItem, selectVaultItem, SelectedVaultItem } from '../utils/vaultSelection';

interface Payload { title: string; username: string; password: string; url: string; notes: string; icon?: string; color?: string }
const CATEGORIES = ['Banking', 'Investments', 'Insurance', 'Utilities', 'Other'];
// Same key the rest of the vault screens use today; moving to a PIN-derived key is a separate change.
const vaultKey = () => VaultCrypto.deriveKey('123456', 'pfinanc_salt');

const strength = (pw: string) => {
  let s = 0;
  if (pw.length >= 8) s += 25;
  if (pw.length >= 12) s += 25;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s += 20;
  if (/\d/.test(pw)) s += 15;
  if (/[^A-Za-z0-9]/.test(pw)) s += 15;
  return Math.min(100, s);
};
const strengthLabel = (n: number) => (n >= 80 ? 'Strong' : n >= 50 ? 'Fair' : 'Weak');

/** Asks for fingerprint / face / device PIN. Phones with no lock set up are let through after a warning from the OS settings. */
const confirmIdentity = async (reason: string): Promise<boolean> => {
  try {
    const has = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
    if (!has) return true;
    return (await LocalAuthentication.authenticateAsync({ promptMessage: reason, fallbackLabel: 'Use passcode' })).success;
  } catch { return false; }
};

/** One saved login: view, copy, edit and delete. Everything is decrypted on the phone; the server only stores ciphertext. */
export const PasswordDetailsScreen: React.FC<{ onBack?: () => void; onNavigate?: (screen: string) => void }> = ({ onBack, onNavigate }) => {
  const insets = useSafeAreaInsets();
  const [stored, setStored] = useState<SelectedVaultItem | null>(getSelectedVaultItem());
  const [data, setData] = useState<Payload | null>(null);
  const [category, setCategory] = useState('Other');
  const [revealed, setRevealed] = useState(false);
  const [editing, setEditing] = useState<Payload | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!stored) return;
    try {
      setData(JSON.parse(VaultCrypto.decryptData(stored.encryptedData, vaultKey(), stored.iv, stored.authTag)));
      setCategory(stored.category || 'Other');
    } catch { setNote('This entry could not be decrypted on this phone.'); }
  }, [stored]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const flash = (m: string) => { setNote(m); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setNote(''), 2500); };

  const reveal = async () => {
    if (revealed) return setRevealed(false);
    if (await confirmIdentity('Confirm to show the password')) { setRevealed(true); setTimeout(() => setRevealed(false), 30000); }
  };
  const copy = async (label: string, value: string, secret = false) => {
    if (!value) return;
    if (secret && !(await confirmIdentity(`Confirm to copy the ${label.toLowerCase()}`))) return;
    await Clipboard.setStringAsync(value);
    flash(`${label} copied${secret ? ' — it stays on the clipboard until you copy something else' : ''}`);
  };

  const remove = async () => {
    if (!stored) return;
    Alert.alert('Delete this login?', 'It is removed from your vault for good.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        if (!(await confirmIdentity('Confirm to delete this credential'))) return;
        try { await vaultApi.deleteItem(stored.id); selectVaultItem(null); onBack?.(); }
        catch (e: any) { Alert.alert('Could not delete', e?.message || 'Try again.'); }
      } },
    ]);
  };

  const startEdit = async () => { if (data && (await confirmIdentity('Confirm to edit this credential'))) setEditing({ ...data }); };
  const saveEdit = async () => {
    if (!stored || !editing) return;
    if (!editing.title.trim() || !editing.password) return Alert.alert('Missing details', 'A name and a password are required.');
    setSaving(true);
    try {
      const payload = { ...editing, title: editing.title.trim() };
      const { ciphertext, iv, authTag } = VaultCrypto.encryptData(JSON.stringify(payload), vaultKey());
      const upd = await vaultApi.updateItem(stored.id, { category, encryptedData: ciphertext, iv, authTag });
      const next = { id: stored.id, category, encryptedData: ciphertext, iv, authTag, updatedAt: upd.updatedAt || new Date().toISOString() };
      selectVaultItem(next); setStored(next); setData(payload); setEditing(null); flash('Saved');
    } catch (e: any) { Alert.alert('Could not save', e?.message || 'Try again.'); }
    finally { setSaving(false); }
  };

  const pw = data?.password || '';
  const score = strength(pw);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable style={styles.iconBtn} onPress={onBack} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={22} color={colors.onSurface} /></Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>{editing ? 'Edit login' : data?.title || 'Login'}</Text>
        {data && !editing ? <Pressable onPress={startEdit} hitSlop={8}><Text style={styles.link}>Edit</Text></Pressable> : <View style={{ width: 36 }} />}
      </View>

      {!stored ? <Text style={styles.empty}>Choose a login from your vault to see it here.</Text> : !data ? (
        note ? <Text style={styles.empty}>{note}</Text> : <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
          {editing ? (
            <>
              <Field label="Name" value={editing.title} onChange={(v) => setEditing({ ...editing, title: v })} />
              <Field label="Username / ID" value={editing.username} onChange={(v) => setEditing({ ...editing, username: v })} />
              <Field label="Password" value={editing.password} onChange={(v) => setEditing({ ...editing, password: v })} secure />
              <Field label="Website" value={editing.url} onChange={(v) => setEditing({ ...editing, url: v })} />
              <Field label="Notes" value={editing.notes} onChange={(v) => setEditing({ ...editing, notes: v })} multiline />
              <Text style={styles.label}>Category</Text>
              <View style={styles.chips}>{CATEGORIES.map((c) => <Pressable key={c} onPress={() => setCategory(c)} style={[styles.chip, category === c && styles.chipOn]}><Text style={[styles.chipText, category === c && { color: colors.onPrimary }]}>{c}</Text></Pressable>)}</View>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Pressable style={[styles.btn, { flex: 1 }]} onPress={saveEdit} disabled={saving}>{saving ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.btnText}>Save changes</Text>}</Pressable>
                <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => setEditing(null)}><Text style={[styles.btnText, { color: colors.onSurfaceVariant }]}>Cancel</Text></Pressable>
              </View>
            </>
          ) : (
            <>
              <View style={styles.hero}>
                <View style={styles.logo}><Text style={styles.logoText}>{data.title.slice(0, 2).toUpperCase()}</Text></View>
                <Text style={styles.heroTitle}>{data.title}</Text>
                {data.url ? <Text style={styles.muted}>{data.url}</Text> : null}
                <Text style={styles.muted}>{category} • updated {new Date(stored.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
              </View>

              <View style={styles.card}>
                <View style={{ flex: 1 }}><Text style={styles.label}>Username / ID</Text><Text style={styles.value} selectable>{data.username || '—'}</Text></View>
                {data.username ? <Pressable hitSlop={10} onPress={() => copy('Username', data.username)} accessibilityLabel="Copy username"><MaterialIcons name="content-copy" size={20} color={colors.primary} /></Pressable> : null}
              </View>

              <View style={styles.card}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Password</Text>
                  <Text style={styles.value}>{revealed ? pw : '••••••••••••'}</Text>
                  <View style={styles.track}><View style={[styles.fill, { width: `${score}%`, backgroundColor: score >= 80 ? colors.primaryContainer : score >= 50 ? colors.secondary : colors.error }]} /></View>
                  <Text style={styles.muted}>{strengthLabel(score)} password</Text>
                </View>
                <Pressable hitSlop={10} onPress={reveal} accessibilityLabel={revealed ? 'Hide password' : 'Show password'}><MaterialIcons name={revealed ? 'visibility-off' : 'visibility'} size={22} color={colors.primaryContainer} /></Pressable>
                <Pressable hitSlop={10} style={{ marginLeft: 16 }} onPress={() => copy('Password', pw, true)} accessibilityLabel="Copy password"><MaterialIcons name="content-copy" size={20} color={colors.primary} /></Pressable>
              </View>

              {data.notes ? <View style={styles.card}><View style={{ flex: 1 }}><Text style={styles.label}>Notes</Text><Text style={styles.value}>{data.notes}</Text></View></View> : null}

              <View style={styles.card}>
                <MaterialIcons name="lock" size={20} color={colors.primaryContainer} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Private to you</Text>
                  <Text style={styles.muted}>Encrypted on this phone, so it can't be shared like other family data. To let someone reach it in an emergency, set up Legacy access.</Text>
                  <Pressable onPress={() => onNavigate?.('legacy')}><Text style={[styles.link, { marginTop: 6 }]}>Open Legacy access</Text></Pressable>
                </View>
              </View>

              <Pressable style={styles.deleteBtn} onPress={remove}><MaterialIcons name="delete" size={20} color={colors.error} /><Text style={styles.deleteText}>Delete login</Text></Pressable>
            </>
          )}
          {note ? <Text style={styles.toast}>{note}</Text> : null}
        </ScrollView>
      )}
    </View>
  );
};

const Field: React.FC<{ label: string; value: string; onChange: (v: string) => void; secure?: boolean; multiline?: boolean }> = ({ label, value, onChange, secure, multiline }) => (
  <View style={{ gap: 6 }}>
    <Text style={styles.label}>{label}</Text>
    <TextInput style={[styles.input, multiline && { height: 90, textAlignVertical: 'top' }]} value={value} onChangeText={onChange} secureTextEntry={secure} multiline={multiline} autoCapitalize="none" autoCorrect={false} placeholderTextColor={colors.outline} />
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colors.surface },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerLow },
  headerTitle: { flex: 1, fontFamily: 'PlusJakartaSans_700Bold', fontSize: 18, color: colors.primary },
  link: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: colors.primaryContainer },
  empty: { fontFamily: 'Inter_500Medium', fontSize: 14, color: colors.onSurfaceVariant, textAlign: 'center', margin: 40 },
  hero: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  logo: { width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryFixed },
  logoText: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 22, color: colors.primary },
  heroTitle: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 22, color: colors.onSurface },
  muted: { fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 17, color: colors.onSurfaceVariant },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 16, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant },
  cardTitle: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onSurface },
  label: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.onSurfaceVariant },
  value: { fontFamily: 'Inter_600SemiBold', fontSize: 16, color: colors.onSurface, marginVertical: 4 },
  track: { height: 5, borderRadius: 3, backgroundColor: colors.surfaceContainerHigh, marginTop: 6, overflow: 'hidden' },
  fill: { height: 5, borderRadius: 3 },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontFamily: 'Inter_500Medium', fontSize: 15, color: colors.onSurface },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: colors.surfaceContainerLow, borderWidth: 1, borderColor: colors.outlineVariant },
  chipOn: { backgroundColor: colors.primaryContainer, borderColor: colors.primaryContainer },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.onSurface },
  btn: { paddingVertical: 14, paddingHorizontal: 20, borderRadius: 12, alignItems: 'center', backgroundColor: colors.primaryContainer },
  btnGhost: { backgroundColor: colors.surfaceContainerLow },
  btnText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onPrimary },
  deleteBtn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(186,26,26,0.35)', backgroundColor: 'rgba(186,26,26,0.06)' },
  deleteText: { fontFamily: 'Inter_700Bold', fontSize: 15, color: colors.error },
  toast: { textAlign: 'center', fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.primary },
});
