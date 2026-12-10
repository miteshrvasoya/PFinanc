import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Switch, Modal, TextInput, ActivityIndicator, Alert, Share, RefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { useAuth } from '../context/AuthContext';

type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
type Perms = Record<string, boolean>;
interface Member { id: string; user_id: string; role: Role; status: string; joined_at: string; name: string; email: string; effective_permissions: Perms }
interface Invite { id: string; email: string; name?: string | null; role: Role; status: string; expires_at: string; invite_code: string; invite_url: string | null }

const SWITCHES = [
  { key: 'add_transactions', label: 'Add and edit transactions' },
  { key: 'view_investments', label: 'See investments and portfolio' },
  { key: 'use_ai', label: 'Use the AI advisor and voice entry' },
];
const ROLE_HELP: Record<Role, string> = {
  OWNER: 'Everything, including roles and ownership',
  ADMIN: 'Invites people, manages accounts and access',
  MEMBER: 'Records transactions in own and shared accounts',
  VIEWER: 'Read-only',
};

export const FamilyMemberScreen: React.FC<{ onBack?: () => void; onNavigate?: (screen: string) => void }> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const { householdId, user } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [myRole, setMyRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [form, setForm] = useState<{ email: string; name: string; role: Role; permissions: Perms }>({ email: '', name: '', role: 'MEMBER', permissions: {} });
  const [created, setCreated] = useState<Invite | null>(null);
  const [saving, setSaving] = useState(false);

  const isOwner = myRole === 'OWNER';
  const isManager = isOwner || myRole === 'ADMIN';
  const base = `/api/households/${householdId}`;

  const load = useCallback(async (isRefresh = false) => {
    if (!householdId) return;
    if (isRefresh) setRefreshing(true); else setLoading(true);
    setError(null);
    try {
      const res = await apiClient.get(base);
      if (!res?.success) throw new Error(res?.error?.message || 'Could not load your family.');
      setMembers(res.data.members || []);
      setMyRole(res.data.my_role);
      if (['OWNER', 'ADMIN'].includes(res.data.my_role)) {
        const inv = await apiClient.get('/api/invitations');
        setInvites((inv?.data || []).filter((i: Invite) => i.status === 'PENDING'));
      } else setInvites([]);
    } catch (e: any) {
      setError(e?.message || 'Could not load your family.');
    } finally { setLoading(false); setRefreshing(false); }
  }, [householdId, base]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<any>, ok: string) => {
    try {
      const res = await fn();
      if (res?.success === false) throw new Error(res?.error?.message || 'That did not work.');
      setNotice(ok); setTimeout(() => setNotice(null), 4000);
      await load(true);
      return true;
    } catch (e: any) { Alert.alert('Could not do that', e?.message || 'Try again.'); return false; }
  };
  const confirm = (title: string, msg: string, ok: string, run: () => void) =>
    Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: ok, style: 'destructive', onPress: run }]);

  const canManage = (m: Member) => m.role !== 'OWNER' && m.user_id !== user?.id && (isOwner || (myRole === 'ADMIN' && m.role !== 'ADMIN'));
  const joinText = (i: Invite) => i.invite_url || `Join our family on PFinanc. Open the app, tap "Have an invite code?" on the sign-in screen and paste this code:\n\n${i.invite_code}`;

  const createInvite = async () => {
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) return Alert.alert('Email', 'Enter a valid email address.');
    setSaving(true);
    try {
      const res = await apiClient.post('/api/invitations', { email: form.email.trim(), name: form.name.trim() || undefined, role: form.role, permissions: form.permissions });
      if (!res?.success) throw new Error(res?.error?.message || 'Could not create the invitation.');
      setCreated(res.data);
      load(true);
    } catch (e: any) { Alert.alert('Could not invite', e?.message || 'Try again.'); }
    finally { setSaving(false); }
  };

  const Toggle = ({ label, value, locked, note, onChange }: { label: string; value: boolean; locked?: boolean; note?: string; onChange: (v: boolean) => void }) => (
    <View style={styles.switchRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.switchLabel}>{label}</Text>
        {!!note && <Text style={styles.switchNote}>{note}</Text>}
      </View>
      <Switch value={value} disabled={locked} onValueChange={onChange} trackColor={{ true: colors.primaryContainer, false: colors.outlineVariant }} />
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable style={styles.iconBtn} onPress={onBack}><MaterialIcons name="arrow-back" size={24} color={colors.primary} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>FAMILY</Text>
          <Text style={styles.title}>Members & access</Text>
        </View>
        {isManager && (
          <Pressable style={styles.inviteBtn} onPress={() => { setCreated(null); setInviteOpen(true); }}>
            <MaterialIcons name="person-add" size={18} color={colors.onPrimary} />
            <Text style={styles.inviteBtnText}>Invite</Text>
          </Pressable>
        )}
      </View>

      <ScrollView contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />} keyboardShouldPersistTaps="handled">
        {!!notice && <View style={[styles.banner, { backgroundColor: colors.primaryFixed }]}><Text style={[styles.bannerText, { color: colors.onPrimaryFixed }]}>{notice}</Text></View>}
        {!!error && <View style={[styles.banner, { backgroundColor: colors.errorContainer }]}><Text style={[styles.bannerText, { color: colors.onErrorContainer }]}>{error}</Text></View>}
        {loading && <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />}

        {invites.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Waiting to join</Text>
            {invites.map((i) => (
              <View key={i.id} style={styles.inviteRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{i.name || i.email}</Text>
                  <Text style={styles.sub}>{i.role} · expires {new Date(i.expires_at).toLocaleDateString('en-IN')}</Text>
                </View>
                <Pressable style={styles.smallBtn} onPress={() => Share.share({ message: joinText(i) })}><Text style={styles.smallBtnText}>Share</Text></Pressable>
                <Pressable style={[styles.smallBtn, { backgroundColor: colors.errorContainer }]} onPress={() => act(() => apiClient.post(`/api/invitations/${i.id}/revoke`, {}), 'Invitation cancelled.')}>
                  <Text style={[styles.smallBtnText, { color: colors.onErrorContainer }]}>Cancel</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {members.map((m) => {
          const manage = isManager && canManage(m);
          const expanded = open === m.id;
          return (
            <View key={m.id} style={styles.card}>
              <Pressable style={styles.memberRow} disabled={!manage} onPress={() => setOpen(expanded ? null : m.id)}>
                <View style={styles.avatar}><MaterialIcons name="person" size={22} color={colors.primary} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>{m.name}{m.user_id === user?.id ? ' (you)' : ''}</Text>
                  <Text style={styles.sub} numberOfLines={1}>{m.email}</Text>
                </View>
                {m.status === 'SUSPENDED' && <View style={[styles.pill, { backgroundColor: colors.errorContainer }]}><Text style={[styles.pillText, { color: colors.onErrorContainer }]}>Paused</Text></View>}
                <View style={styles.pill}><Text style={styles.pillText}>{m.role}</Text></View>
                {manage && <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={22} color={colors.onSurfaceVariant} />}
              </Pressable>
              {!manage && <Text style={styles.sub}>{ROLE_HELP[m.role]}</Text>}

              {manage && expanded && (
                <View style={styles.panel}>
                  {isOwner && (
                    <>
                      <Text style={styles.sectionLabel}>Role</Text>
                      <View style={styles.chipRow}>
                        {(['ADMIN', 'MEMBER', 'VIEWER'] as Role[]).map((r) => (
                          <Pressable key={r} style={[styles.chip, m.role === r && styles.chipOn]} onPress={() => m.role !== r && act(() => apiClient.patch(`${base}/members/${m.id}`, { role: r }), 'Role updated.')}>
                            <Text style={[styles.chipText, m.role === r && styles.chipTextOn]}>{r}</Text>
                          </Pressable>
                        ))}
                      </View>
                      <Text style={styles.sub}>{ROLE_HELP[m.role]}</Text>
                    </>
                  )}
                  <Text style={styles.sectionLabel}>What they can do</Text>
                  {SWITCHES.map((sw) => {
                    const locked = m.role === 'ADMIN' || (m.role === 'VIEWER' && sw.key === 'add_transactions');
                    return (
                      <Toggle key={sw.key} label={sw.label} value={!!m.effective_permissions?.[sw.key]} locked={locked}
                        note={locked ? (m.role === 'ADMIN' ? 'Admins always have this' : 'Viewers are read-only') : undefined}
                        onChange={(v) => act(() => apiClient.patch(`${base}/members/${m.id}`, { permissions: { [sw.key]: v } }), 'Access updated.')} />
                    );
                  })}
                  <View style={styles.actions}>
                    <Pressable style={styles.actionBtn} onPress={() => act(() => apiClient.patch(`${base}/members/${m.id}`, { status: m.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' }), m.status === 'SUSPENDED' ? 'Access restored.' : 'Access paused.')}>
                      <Text style={styles.actionText}>{m.status === 'SUSPENDED' ? 'Restore access' : 'Pause access'}</Text>
                    </Pressable>
                    {isOwner && m.status === 'ACTIVE' && (
                      <Pressable style={styles.actionBtn} onPress={() => confirm('Make owner?', `${m.name} becomes the owner and you become an admin.`, 'Hand over', () => act(() => apiClient.post(`${base}/transfer-ownership`, { member_id: m.id }), 'Ownership handed over.'))}>
                        <Text style={styles.actionText}>Make owner</Text>
                      </Pressable>
                    )}
                    <Pressable style={[styles.actionBtn, { backgroundColor: colors.errorContainer }]} onPress={() => confirm('Remove member?', `${m.name} will lose access right away. You can invite them again later.`, 'Remove', () => act(() => apiClient.delete(`${base}/members/${m.id}`), 'Member removed.'))}>
                      <Text style={[styles.actionText, { color: colors.onErrorContainer }]}>Remove</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          );
        })}

        {!loading && myRole && !isOwner && (
          <Pressable style={styles.leave} onPress={() => confirm('Leave this household?', 'You will lose access to its accounts and data.', 'Leave', async () => { if (await act(() => apiClient.post(`${base}/leave`, {}), 'You left the household.')) onBack && onBack(); })}>
            <Text style={styles.leaveText}>Leave household</Text>
          </Pressable>
        )}
        <View style={{ height: 80 }} />
      </ScrollView>

      <Modal transparent visible={inviteOpen} animationType="slide" onRequestClose={() => setInviteOpen(false)}>
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setInviteOpen(false)} />
          <ScrollView style={styles.sheet} keyboardShouldPersistTaps="handled">
            <Text style={styles.sheetTitle}>{created ? 'Invitation ready' : 'Invite a family member'}</Text>
            {created ? (
              <>
                <Text style={styles.sub}>Send this to {created.email}. It works for 7 days and only for that email.</Text>
                <Text selectable style={styles.code}>{created.invite_url || created.invite_code}</Text>
                <Pressable style={styles.primary} onPress={() => Share.share({ message: joinText(created) })}><Text style={styles.primaryText}>Share</Text></Pressable>
                <Pressable style={styles.secondary} onPress={async () => { await Clipboard.setStringAsync(created.invite_url || created.invite_code); setNotice('Copied.'); setTimeout(() => setNotice(null), 3000); }}><Text style={styles.secondaryText}>Copy</Text></Pressable>
                <Pressable style={styles.secondary} onPress={() => setInviteOpen(false)}><Text style={styles.secondaryText}>Done</Text></Pressable>
              </>
            ) : (
              <>
                <TextInput style={styles.input} placeholder="Email" placeholderTextColor={colors.outline} value={form.email} onChangeText={(v) => setForm({ ...form, email: v })} autoCapitalize="none" keyboardType="email-address" autoCorrect={false} />
                <TextInput style={styles.input} placeholder="Name (optional)" placeholderTextColor={colors.outline} value={form.name} onChangeText={(v) => setForm({ ...form, name: v })} />
                <Text style={styles.sectionLabel}>Role</Text>
                <View style={styles.chipRow}>
                  {((isOwner ? ['ADMIN', 'MEMBER', 'VIEWER'] : ['MEMBER', 'VIEWER']) as Role[]).map((r) => (
                    <Pressable key={r} style={[styles.chip, form.role === r && styles.chipOn]} onPress={() => setForm({ ...form, role: r })}>
                      <Text style={[styles.chipText, form.role === r && styles.chipTextOn]}>{r}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.sub}>{ROLE_HELP[form.role]}</Text>
                {form.role !== 'ADMIN' && (
                  <>
                    <Text style={styles.sectionLabel}>What they can do</Text>
                    {SWITCHES.map((sw) => {
                      const locked = form.role === 'VIEWER' && sw.key === 'add_transactions';
                      return <Toggle key={sw.key} label={sw.label} locked={locked} value={locked ? false : form.permissions[sw.key] ?? true} onChange={(v) => setForm({ ...form, permissions: { ...form.permissions, [sw.key]: v } })} />;
                    })}
                  </>
                )}
                <Pressable style={[styles.primary, saving && { opacity: 0.6 }]} disabled={saving} onPress={createInvite}>
                  {saving ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryText}>Create invitation</Text>}
                </Pressable>
                <Pressable style={styles.secondary} onPress={() => setInviteOpen(false)}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
              </>
            )}
            <View style={{ height: 24 }} />
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainer },
  kicker: { fontFamily: 'Inter_600SemiBold', fontSize: 10, letterSpacing: 1, color: colors.onSurfaceVariant },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 20, color: colors.primary },
  inviteBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.primary, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18 },
  inviteBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.onPrimary },
  scroll: { padding: 16, gap: 12 },
  banner: { padding: 12, borderRadius: 12 },
  bannerText: { fontFamily: 'Inter_500Medium', fontSize: 12.5 },
  card: { backgroundColor: colors.surfaceContainerLowest, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: colors.outlineVariant, gap: 8 },
  cardTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 11, letterSpacing: 0.5, color: colors.onSurfaceVariant },
  inviteRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primaryFixed, alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 15, color: colors.onSurface },
  sub: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surfaceContainer },
  pillText: { fontFamily: 'Inter_700Bold', fontSize: 10, color: colors.primary },
  panel: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
  sectionLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 11, letterSpacing: 0.4, color: colors.onSurfaceVariant, marginTop: 4 },
  chipRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surfaceContainer },
  chipOn: { backgroundColor: colors.primaryContainer },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.onSurfaceVariant },
  chipTextOn: { color: colors.onPrimary },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  switchLabel: { fontFamily: 'Inter_500Medium', fontSize: 13.5, color: colors.onSurface },
  switchNote: { fontFamily: 'Inter_500Medium', fontSize: 11, color: colors.onSurfaceVariant },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  actionBtn: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, backgroundColor: colors.surfaceContainer },
  actionText: { fontFamily: 'Inter_600SemiBold', fontSize: 12.5, color: colors.primary },
  smallBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: colors.surfaceContainer },
  smallBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.primary },
  leave: { alignSelf: 'center', padding: 14 },
  leaveText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: colors.error },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(11,17,15,0.5)' },
  sheet: { maxHeight: '88%', backgroundColor: colors.surfaceContainerLowest, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 },
  sheetTitle: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 20, color: colors.primary, marginBottom: 10 },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 10, fontFamily: 'Inter_500Medium', fontSize: 14, color: colors.onSurface },
  code: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurface, backgroundColor: colors.surfaceContainerLow, padding: 12, borderRadius: 10, marginVertical: 12 },
  primary: { backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 14 },
  primaryText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: colors.onPrimary },
  secondary: { alignItems: 'center', paddingVertical: 12 },
  secondaryText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: colors.onSurfaceVariant },
});
