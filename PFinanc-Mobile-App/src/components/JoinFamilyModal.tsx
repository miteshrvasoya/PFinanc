import React, { useState } from 'react';
import { View, Text, TextInput, Modal, Pressable, StyleSheet, ActivityIndicator, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { useAuth } from '../context/AuthContext';

/** Pulls the invite code out of whatever was pasted: the bare code or a full link ending in ?token=… */
export const extractInviteCode = (raw: string): string => {
  const t = raw.trim();
  const m = t.match(/[?&]token=([A-Za-z0-9]+)/);
  return (m ? m[1] : t.replace(/[^A-Za-z0-9]/g, '')).trim();
};

export const JoinFamilyModal: React.FC<{ visible: boolean; onClose: () => void }> = ({ visible, onClose }) => {
  const { login } = useAuth();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const join = async () => {
    const token = extractInviteCode(code);
    if (token.length < 20) return Alert.alert('Invite code', 'Paste the full invite code or link you were sent.');
    if (password.length < 6) return Alert.alert('Password', 'Use at least 6 characters.');
    setBusy(true);
    try {
      const res = await apiClient.post(`/api/invitations/public/${token}/accept`, { name: name.trim() || undefined, password });
      if (!res?.success) throw new Error(res?.error?.message || 'Could not join.');
      const { token: jwt, user, householdId } = res.data;
      await login(jwt, user, householdId);
      onClose();
    } catch (e: any) {
      Alert.alert('Could not join', e?.message || 'The invitation may have expired. Ask for a new one.');
    } finally { setBusy(false); }
  };

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <Text style={styles.title}>Join your family</Text>
          <Text style={styles.hint}>Paste the invite code or link your family member sent you. If you already have a PFinanc account with that email, enter its password. Otherwise choose a new one.</Text>
          <TextInput style={styles.input} placeholder="Invite code or link" placeholderTextColor={colors.outline} value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} />
          <TextInput style={styles.input} placeholder="Your name (new accounts)" placeholderTextColor={colors.outline} value={name} onChangeText={setName} />
          <TextInput style={styles.input} placeholder="Password" placeholderTextColor={colors.outline} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
          <Pressable style={[styles.btn, busy && { opacity: 0.6 }]} disabled={busy} onPress={join}>
            {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.btnText}>Join</Text>}
          </Pressable>
          <Pressable onPress={onClose} style={{ alignSelf: 'center', padding: 10 }}><Text style={styles.cancel}>Cancel</Text></Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(11,17,15,0.5)' },
  sheet: { backgroundColor: colors.surfaceContainerLowest, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 12 },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 20, color: colors.primary },
  hint: { fontFamily: 'Inter_500Medium', fontSize: 12.5, lineHeight: 18, color: colors.onSurfaceVariant },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontFamily: 'Inter_500Medium', fontSize: 14, color: colors.onSurface },
  btn: { backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  btnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: colors.onPrimary },
  cancel: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.onSurfaceVariant },
});
