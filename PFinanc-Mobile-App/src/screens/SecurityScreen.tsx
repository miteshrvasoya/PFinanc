import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Switch, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as LocalAuthentication from 'expo-local-authentication';
import { colors } from '../theme/colors';
import { usePrivacy } from '../context/PrivacyContext';
import { useAuth } from '../context/AuthContext';
import { DEFAULT_LOCK, GRACE_CHOICES, LockSettings, loadLockSettings, saveLockSettings } from '../utils/lockSettings';

/** Settings that are really enforced: the app lock, how soon it locks again, and hiding balances. */
export const SecurityScreen: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const { hideBalances, setHideBalances } = usePrivacy();
  const { logout, user } = useAuth();
  const [lock, setLock] = useState<LockSettings>(DEFAULT_LOCK);
  const [phoneHasLock, setPhoneHasLock] = useState<boolean | null>(null);

  useEffect(() => {
    loadLockSettings().then(setLock);
    (async () => {
      try { setPhoneHasLock((await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())); }
      catch { setPhoneHasLock(false); }
    })();
  }, []);

  const change = async (next: LockSettings) => { setLock(next); await saveLockSettings(next); };

  const toggleLock = async (on: boolean) => {
    if (!on) {
      // Turning protection off must itself be confirmed, so someone holding an unlocked phone cannot just switch it off.
      if (phoneHasLock) {
        const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm to turn off the app lock' });
        if (!r.success) return;
      }
      return change({ ...lock, enabled: false });
    }
    if (!phoneHasLock) {
      Alert.alert('Set up a screen lock first', 'Your phone has no fingerprint, face or PIN set up. Add one in your phone settings, then turn this on.');
      return;
    }
    change({ ...lock, enabled: true });
  };

  const testNow = async () => {
    try {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Test your unlock' });
      Alert.alert(r.success ? 'Works' : 'Did not unlock', r.success ? 'Your phone unlock is working with PFinanc.' : 'The check was cancelled or failed.');
    } catch (e: any) { Alert.alert('Could not check', e?.message || 'Try again.'); }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable style={styles.backBtn} onPress={onBack} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={22} color={colors.onSurface} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Security & privacy</Text>
          <Text style={styles.subtitle}>{user?.email}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: insets.bottom + 40 }}>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.icon}><MaterialIcons name="fingerprint" size={22} color={colors.primary} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>App lock</Text>
              <Text style={styles.muted}>Ask for your fingerprint, face or phone PIN to open PFinanc.</Text>
            </View>
            <Switch value={lock.enabled} onValueChange={toggleLock} trackColor={{ false: colors.surfaceContainerHighest, true: colors.primaryContainer }} thumbColor={colors.onPrimary} />
          </View>
          {phoneHasLock === false && <Text style={styles.warn}>Your phone has no screen lock set up, so PFinanc cannot ask for one. Set a fingerprint, face or PIN in your phone settings.</Text>}
          {lock.enabled && phoneHasLock && <Pressable onPress={testNow}><Text style={styles.link}>Test my unlock</Text></Pressable>}
        </View>

        {lock.enabled && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Ask again</Text>
            <Text style={styles.muted}>How long PFinanc can stay in the background before it asks again.</Text>
            <View style={styles.chips}>
              {GRACE_CHOICES.map(([secs, label]) => (
                <Pressable key={secs} onPress={() => change({ ...lock, graceSeconds: secs })} style={[styles.chip, lock.graceSeconds === secs && styles.chipOn]}>
                  <Text style={[styles.chipText, lock.graceSeconds === secs && { color: colors.onPrimary }]}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.icon}><MaterialIcons name="visibility-off" size={22} color={colors.primary} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Hide balances</Text>
              <Text style={styles.muted}>Amounts show as •••• until you tap the eye and confirm with your fingerprint.</Text>
            </View>
            <Switch value={hideBalances} onValueChange={(v) => { setHideBalances(v); }} trackColor={{ false: colors.surfaceContainerHighest, true: colors.primaryContainer }} thumbColor={colors.onPrimary} />
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Your data</Text>
          <Text style={styles.muted}>Your records live on your own PFinanc server, not on a public cloud. Vault passwords are encrypted on this phone before they are sent. Family members only see what the household owner lets them see.</Text>
        </View>

        <Pressable style={styles.signOut} onPress={() => Alert.alert('Sign out?', 'You will need your email and password to sign in again.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => { logout(); } }])}>
          <MaterialIcons name="logout" size={20} color={colors.error} /><Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colors.surface },
  backBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerLow },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 20, color: colors.primary },
  subtitle: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  card: { padding: 16, borderRadius: 18, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryFixed },
  cardTitle: { fontFamily: 'Inter_700Bold', fontSize: 15, color: colors.onSurface },
  muted: { fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 17, color: colors.onSurfaceVariant },
  warn: { fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 17, color: colors.error },
  link: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.primaryContainer },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: colors.surfaceContainerLow, borderWidth: 1, borderColor: colors.outlineVariant },
  chipOn: { backgroundColor: colors.primaryContainer, borderColor: colors.primaryContainer },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.onSurface },
  signOut: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(186,26,26,0.35)', backgroundColor: 'rgba(186,26,26,0.06)' },
  signOutText: { fontFamily: 'Inter_700Bold', fontSize: 15, color: colors.error },
});
