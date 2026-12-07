import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Switch, Modal, ScrollView, ActivityIndicator, Alert, Platform } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { checkSmsPermission, requestSmsPermission, scanAndSync } from '../api/smsService';
import { AutoScanSettings, DEFAULT_AUTO_SCAN, LastRun, loadLastRun, loadSettings, saveLastRun, saveSettings } from '../background/autoScanSettings';
import { describeLastRun } from '../background/describe';
import { notificationsAllowed, requestNotificationPermission, sendTestNotification } from '../background/notify';
import { describeSchedule } from '../background/schedule';
import { syncBackgroundRegistration } from '../background/smsTask';

type Choice = { key: string; label: string; apply: Partial<AutoScanSettings> };
const CHOICES: Choice[] = [
  { key: 'h3', label: 'Every 3 hours', apply: { mode: 'INTERVAL', intervalHours: 3 } },
  { key: 'h6', label: 'Every 6 hours', apply: { mode: 'INTERVAL', intervalHours: 6 } },
  { key: 'h12', label: 'Every 12 hours', apply: { mode: 'INTERVAL', intervalHours: 12 } },
  { key: 'h24', label: 'Once a day', apply: { mode: 'INTERVAL', intervalHours: 24 } },
  { key: 'night', label: 'At night only', apply: { mode: 'NIGHTLY' } },
];
const choiceOf = (s: AutoScanSettings) => (s.mode === 'NIGHTLY' ? 'night' : `h${s.intervalHours}`);

export const AutoScanSheet: React.FC<{ visible: boolean; onClose: () => void; onScanned?: () => void }> = ({ visible, onClose, onScanned }) => {
  const [s, setS] = useState<AutoScanSettings>(DEFAULT_AUTO_SCAN);
  const [last, setLast] = useState<LastRun | null>(null);
  const [notifOk, setNotifOk] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<'enable' | 'scan' | 'test' | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const reload = useCallback(async () => {
    setS(await loadSettings()); setLast(await loadLastRun()); setNotifOk(Platform.OS === 'android' ? await notificationsAllowed() : null);
  }, []);
  useEffect(() => { if (visible) { setNote(null); reload(); } }, [visible, reload]);

  const update = async (patch: Partial<AutoScanSettings>) => { const next = { ...s, ...patch }; setS(next); await saveSettings(next); return next; };

  const toggleEnabled = async (on: boolean) => {
    setNote(null);
    if (!on) { await update({ enabled: false }); await syncBackgroundRegistration(false); return; }
    if (Platform.OS !== 'android') { setNote({ ok: false, text: 'Reading SMS and background scanning work on Android only.' }); return; }
    setBusy('enable');
    try {
      if (!(await checkSmsPermission()) && !(await requestSmsPermission())) { setNote({ ok: false, text: 'PFinanc needs permission to read SMS. Allow it and try again.' }); return; }
      const allowed = await requestNotificationPermission();
      setNotifOk(allowed);
      const reg = await syncBackgroundRegistration(true);
      if (reg === 'unavailable') { setNote({ ok: false, text: 'Background work is switched off for this app on your phone (battery saver or app restrictions). Allow background activity for PFinanc in Android settings.' }); return; }
      await update({ enabled: true });
      setNote({ ok: true, text: allowed ? 'Automatic scan is on. You will be told when transactions need approval.' : 'Automatic scan is on, but notifications are blocked, so you will not be told. Allow notifications for PFinanc in Android settings.' });
    } finally { setBusy(null); }
  };

  const scanNow = async () => {
    setBusy('scan'); setNote(null);
    try {
      const run = await scanAndSync({ trigger: 'MANUAL' });
      const rec: LastRun = { at: Date.now(), ok: run.summary.errors === 0, trigger: 'MANUAL', scanned: run.scan.scanned, matched: run.scan.messages.length, created: run.summary.created, pending: null, error: run.summary.firstError };
      await saveLastRun(rec); setLast(rec); onScanned && onScanned();
      setNote({ ok: rec.ok, text: rec.ok ? `Checked ${run.scan.scanned} messages. ${run.summary.created} new transaction${run.summary.created === 1 ? '' : 's'} to review.` : rec.error || 'The scan did not finish.' });
    } catch (e: any) { setNote({ ok: false, text: e?.message || 'The scan did not finish.' }); }
    finally { setBusy(null); }
  };

  const test = async () => {
    setBusy('test'); setNote(null);
    const allowed = await requestNotificationPermission(); setNotifOk(allowed);
    const sent = allowed && (await sendTestNotification());
    setNote(sent ? { ok: true, text: 'Test notification sent. Pull down the notification shade to see it.' } : { ok: false, text: 'Notifications are blocked for PFinanc. Allow them in Android settings, then try again.' });
    setBusy(null);
  };

  const lastLine = describeLastRun(last);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={st.wrap}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
        <View style={st.sheet}>
          <View style={st.rowBetween}><Text style={st.title}>Automatic scan</Text><Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><MaterialIcons name="close" size={22} color={colors.outline} /></Pressable></View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
            <View style={st.rowBetween}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={st.h}>Scan new messages in the background</Text>
                <Text style={st.muted}>{describeSchedule(s)}</Text>
              </View>
              {busy === 'enable' ? <ActivityIndicator color={colors.primary} /> : <Switch value={s.enabled} onValueChange={toggleEnabled} trackColor={{ false: colors.surfaceContainerHighest, true: colors.primaryContainer }} thumbColor={colors.onPrimary} />}
            </View>

            <View>
              <Text style={st.label}>How often</Text>
              <View style={st.chips}>
                {CHOICES.map((c) => { const on = choiceOf(s) === c.key; return (
                  <Pressable key={c.key} onPress={() => update(c.apply)} style={[st.chip, on && st.chipOn]} accessibilityState={{ selected: on }}><Text style={[st.chipText, on && { color: colors.onPrimary }]}>{c.label}</Text></Pressable>
                ); })}
              </View>
            </View>

            <View style={st.rowBetween}>
              <View style={{ flex: 1, paddingRight: 12 }}><Text style={st.h}>Tell me about drafts to approve</Text><Text style={st.muted}>One notification when transactions are waiting. Nothing at night: it waits until 8 AM.</Text></View>
              <Switch value={s.notifyDrafts} onValueChange={(v) => { update({ notifyDrafts: v }); }} trackColor={{ false: colors.surfaceContainerHighest, true: colors.primaryContainer }} thumbColor={colors.onPrimary} />
            </View>
            <View style={st.rowBetween}>
              <View style={{ flex: 1, paddingRight: 12 }}><Text style={st.h}>Tell me when a report is ready</Text><Text style={st.muted}>Your weekly and monthly spending reports.</Text></View>
              <Switch value={s.notifyReports} onValueChange={(v) => { update({ notifyReports: v }); }} trackColor={{ false: colors.surfaceContainerHighest, true: colors.primaryContainer }} thumbColor={colors.onPrimary} />
            </View>

            {notifOk === false && <Text style={st.warn}>Notifications are blocked for PFinanc. Turn them on in Android settings to get reminders.</Text>}
            <View style={[st.status, { backgroundColor: lastLine.ok ? colors.surfaceContainerLow : colors.errorContainer }]}>
              <MaterialIcons name={lastLine.ok ? 'schedule' : 'error-outline'} size={18} color={lastLine.ok ? colors.onSurfaceVariant : colors.onErrorContainer} />
              <Text style={[st.muted, { flex: 1, color: lastLine.ok ? colors.onSurfaceVariant : colors.onErrorContainer }]}>{lastLine.text}</Text>
            </View>
            {note && <Text style={[st.muted, { color: note.ok ? colors.primary : '#b3261e', fontFamily: 'Inter_700Bold' }]}>{note.text}</Text>}

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable style={[st.btn, busy === 'scan' && { opacity: 0.6 }]} disabled={!!busy} onPress={scanNow}>{busy === 'scan' ? <ActivityIndicator color="#fff" /> : <Text style={st.btnText}>Scan now</Text>}</Pressable>
              <Pressable style={[st.btn, st.btnGhost, busy === 'test' && { opacity: 0.6 }]} disabled={!!busy} onPress={test}><Text style={[st.btnText, { color: colors.primary }]}>Test notification</Text></Pressable>
            </View>

            <Text style={st.fine}>
              Android decides exactly when background work runs, so scans can be later than set, especially with battery saver or on phones that put apps to sleep.
              For the best results set PFinanc's battery use to "Unrestricted". It cannot react the instant a message arrives. It checks on the schedule above and whenever you open this screen. Only messages that look like transactions leave your phone, and only to your own PFinanc server.
            </Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const st = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, maxHeight: '88%' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 19, fontFamily: 'Inter_700Bold', color: colors.onSurface, marginBottom: 10 },
  h: { fontSize: 14.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  label: { fontSize: 12, fontFamily: 'Inter_700Bold', color: colors.onSurfaceVariant, marginBottom: 8 },
  muted: { fontSize: 12, fontFamily: 'Inter_400Regular', color: colors.onSurfaceVariant, lineHeight: 17, marginTop: 2 },
  warn: { fontSize: 12, color: '#92400e', backgroundColor: '#fef3c7', padding: 10, borderRadius: 12 },
  fine: { fontSize: 11, color: colors.outline, lineHeight: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 16, backgroundColor: colors.surfaceContainerHigh },
  chipOn: { backgroundColor: colors.primaryContainer },
  chipText: { fontSize: 12.5, fontFamily: 'Inter_700Bold', color: colors.onSurfaceVariant },
  status: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 11, borderRadius: 12 },
  btn: { flex: 1, backgroundColor: colors.primaryContainer, borderRadius: 14, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.primaryContainer },
  btnText: { color: colors.onPrimary, fontFamily: 'Inter_700Bold', fontSize: 14 },
});
