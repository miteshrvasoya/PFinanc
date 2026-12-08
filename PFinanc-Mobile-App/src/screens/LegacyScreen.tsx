import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, TextInput, Linking, Platform, Switch } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';
import { inr } from '../utils/money';
import { syncLegacyReminders } from '../background/legacyReminders';

type Kind = 'BANK_ACCOUNT' | 'FIXED_DEPOSIT' | 'INSURANCE' | 'DEMAT' | 'MUTUAL_FUND' | 'EPF' | 'PPF' | 'NPS' | 'LOAN' | 'CREDIT_CARD' | 'PROPERTY' | 'OTHER';
type Nominee = 'NOMINATED' | 'NONE' | 'UNKNOWN';
interface Gap { code: string; severity: 'high' | 'medium' | 'low'; text: string }
interface Asset { id: string; kind: Kind; institution: string; title: string; ref_last4: string | null; approx_value: number | null; nominee_status: Nominee; nominee_name: string | null; nominee_relation: string | null; nominee_updated_on: string | null; joint_holder: string | null; documents_location: string | null; notes: string | null; gaps: Gap[] }
interface Contact { id: string; name: string; relation: string | null; phone: string | null }
interface Sw { enabled: boolean; checkInDays: number; graceDays: number; lastCheckIn: string; state: 'OFF' | 'ACTIVE' | 'WARNING' | 'RELEASED'; checkInDueAt: string; releaseAt: string; message: string }
interface MapData { assets: Asset[]; contacts: Contact[]; switch: Sw; accessLog: Array<{ contact_name: string; ok: boolean; reason: string; at: string }>; summary: { total: number; needAttention: number; noNominee: number; outdatedNominee: number; approxValue: number } }
interface Checklist { title: string; who: string; steps: string[]; documents: string[]; tip?: string }
interface Guide { forgottenMoney: Array<{ title: string; what: string; steps: string[]; link?: { label: string; url: string } }>; checklists: Record<Kind, Checklist> }
interface Suggestions { accounts: Array<{ id: string; name: string; institution: string; kind: Kind }>; loans: Array<{ id: string; name: string; institution: string }> }

const KINDS: Array<[Kind, string, string]> = [
  ['BANK_ACCOUNT', 'Bank account', 'account-balance'], ['FIXED_DEPOSIT', 'Fixed deposit', 'savings'], ['INSURANCE', 'Insurance', 'health-and-safety'], ['DEMAT', 'Demat (shares)', 'show-chart'],
  ['MUTUAL_FUND', 'Mutual funds', 'pie-chart'], ['EPF', 'Provident fund', 'work'], ['PPF', 'PPF', 'account-balance-wallet'], ['NPS', 'NPS', 'elderly'],
  ['LOAN', 'Loan', 'request-quote'], ['CREDIT_CARD', 'Credit card', 'credit-card'], ['PROPERTY', 'Property', 'home'], ['OTHER', 'Other', 'category'],
];
const kindName = (k: Kind) => KINDS.find((x) => x[0] === k)![1];
const kindIcon = (k: Kind) => KINDS.find((x) => x[0] === k)![2] as any;
const NOMINEE_KINDS: Kind[] = ['BANK_ACCOUNT', 'FIXED_DEPOSIT', 'INSURANCE', 'DEMAT', 'MUTUAL_FUND', 'EPF', 'PPF', 'NPS'];
const SEV = { high: { bg: '#fde2e0', fg: '#9b1c12', icon: 'error-outline' }, medium: { bg: '#fef3c7', fg: '#8a5a00', icon: 'warning-amber' }, low: { bg: '#e9eef0', fg: '#4a5a60', icon: 'info-outline' } } as const;
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

interface Form { id?: string; kind: Kind; institution: string; title: string; last4: string; value: string; nominee: Nominee; nomineeName: string; nomineeRelation: string; nomineeDate: string; docs: string; notes: string; error: string; saving: boolean }
const blank = (): Form => ({ kind: 'BANK_ACCOUNT', institution: '', title: '', last4: '', value: '', nominee: 'UNKNOWN', nomineeName: '', nomineeRelation: '', nomineeDate: '', docs: '', notes: '', error: '', saving: false });

export const LegacyScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'map' | 'people' | 'find'>('map');
  const [data, setData] = useState<MapData | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [sug, setSug] = useState<Suggestions | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [open, setOpen] = useState<string>('');
  const [confirm, setConfirm] = useState('');
  const [person, setPerson] = useState<null | { name: string; relation: string; phone: string; error: string; saving: boolean }>(null);
  const [code, setCode] = useState<null | { name: string; code: string; copied: boolean }>(null);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<any>(null);

  const load = useCallback(async (soft = false) => {
    if (!soft) setLoading(true);
    setError('');
    try {
      const [m, s, g] = await Promise.all([apiClient.get('/api/legacy/map'), apiClient.get('/api/legacy/suggestions'), apiClient.get('/api/legacy/guide')]);
      setData(m.data); setSug(s.data); setGuide(g.data); setMessage((cur) => (soft && cur ? cur : m.data.switch.message || ''));
      syncLegacyReminders(m.data.switch);
    } catch (e: any) { setError(e?.message || 'Could not load your asset map.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key); setError(''); setNote('');
    try { await fn(); if (ok) setNote(ok); await load(true); } catch (e: any) { setError(e?.message || 'That did not work. Try again.'); } finally { setBusy(''); setConfirm(''); }
  };

  const saveAsset = async () => {
    if (!form) return;
    if (!form.institution.trim()) return setForm({ ...form, error: 'Enter the bank, insurer or company.' });
    const value = form.value.trim() === '' ? null : Number(form.value.replace(/,/g, ''));
    if (value !== null && (!Number.isFinite(value) || value < 0)) return setForm({ ...form, error: 'Enter the approximate value as a number, or leave it empty.' });
    if (form.nomineeDate.trim() && !isDate(form.nomineeDate.trim())) return setForm({ ...form, error: 'Use the date format 2021-06-30, or leave it empty.' });
    setForm({ ...form, error: '', saving: true });
    try {
      const body = { kind: form.kind, institution: form.institution.trim(), title: form.title.trim() || form.institution.trim(), refLast4: form.last4, approxValue: value, nomineeStatus: NOMINEE_KINDS.includes(form.kind) ? form.nominee : 'UNKNOWN', nomineeName: form.nomineeName, nomineeRelation: form.nomineeRelation, nomineeUpdatedOn: form.nomineeDate.trim() || null, documentsLocation: form.docs, notes: form.notes };
      if (form.id) await apiClient.patch(`/api/legacy/assets/${form.id}`, body); else await apiClient.post('/api/legacy/assets', body);
      setForm(null); await load(true);
    } catch (e: any) { setForm((f) => (f ? { ...f, saving: false, error: e?.message || 'Could not save.' } : f)); }
  };

  const savePerson = async () => {
    if (!person) return;
    if (!person.name.trim()) return setPerson({ ...person, error: 'Enter the person\'s name.' });
    setPerson({ ...person, error: '', saving: true });
    try {
      const r = await apiClient.post('/api/legacy/contacts', { name: person.name, relation: person.relation, phone: person.phone });
      setCode({ name: person.name.trim(), code: r.data.accessCode, copied: false });
      setPerson(null); await load(true);
    } catch (e: any) { setPerson((p) => (p ? { ...p, saving: false, error: e?.message || 'Could not save.' } : p)); }
  };

  const copy = async (text: string) => { try { await Clipboard.setStringAsync(text); setCode((c) => (c ? { ...c, copied: true } : c)); } catch { /* the code is also shown on screen */ } };
  const sw = data?.switch;
  const intervals: Array<[number, string]> = [[30, '1 month'], [60, '2 months'], [90, '3 months'], [180, '6 months'], [365, '1 year']];
  const stateText = !sw ? '' : sw.state === 'OFF' ? 'Off. Your family cannot open anything.'
    : sw.state === 'ACTIVE' ? `On. Next check-in due ${when(sw.checkInDueAt)}. Opening PFinanc counts as a check-in.`
    : sw.state === 'WARNING' ? `Check-in overdue. Your family can open the map on ${when(sw.releaseAt)}. Tap "I am fine" to stop that.`
    : 'Your family can open the map now. Tap "I am fine" to close it again.';

  const AssetCard = (a: Asset) => {
    const cl = guide?.checklists[a.kind];
    return (
      <View key={a.id} style={s.card}>
        <View style={s.rowBetween}>
          <View style={s.iconBox}><MaterialIcons name={kindIcon(a.kind)} size={20} color={colors.primaryContainer} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.name}>{a.title}</Text>
            <Text style={s.muted}>{kindName(a.kind)} · {a.institution}{a.ref_last4 ? ` · ending ${a.ref_last4}` : ''}</Text>
          </View>
          {a.approx_value != null && <Text style={s.amount}>{inr(a.approx_value)}</Text>}
        </View>
        {NOMINEE_KINDS.includes(a.kind) && (
          <Text style={s.body2}>{a.nominee_status === 'NOMINATED' ? `Nominee: ${a.nominee_name || 'recorded'}${a.nominee_relation ? ` (${a.nominee_relation})` : ''}` : a.nominee_status === 'NONE' ? 'No nominee' : 'Nominee not checked yet'}</Text>
        )}
        {a.gaps.map((g) => (
          <View key={g.code} style={[s.gap, { backgroundColor: SEV[g.severity].bg }]}>
            <MaterialIcons name={SEV[g.severity].icon as any} size={16} color={SEV[g.severity].fg} />
            <Text style={[s.gapText, { color: SEV[g.severity].fg }]}>{g.text}</Text>
          </View>
        ))}
        {open === a.id && cl && (
          <View style={s.claim}>
            <Text style={s.name}>How your family claims this</Text>
            <Text style={s.muted}>Who: {cl.who}</Text>
            {cl.steps.map((t, i) => <Text key={i} style={s.body2}>{i + 1}. {t}</Text>)}
            <Text style={[s.muted, { marginTop: 4 }]}>Usually needed:</Text>
            {cl.documents.map((t, i) => <Text key={i} style={s.body2}>• {t}</Text>)}
            {!!cl.tip && <Text style={[s.muted, { fontStyle: 'italic' }]}>{cl.tip}</Text>}
            <Text style={s.muted}>Typical steps only. The institution's own current forms and rules apply.</Text>
          </View>
        )}
        {confirm === a.id ? (
          <View style={s.rowBetween}>
            <Text style={[s.muted, { flex: 1 }]}>Remove this from your map?</Text>
            <Pressable style={s.ghost} onPress={() => setConfirm('')}><Text style={s.ghostText}>Keep</Text></Pressable>
            <Pressable style={[s.ghost, { backgroundColor: colors.errorContainer }]} onPress={() => run(a.id, () => apiClient.delete(`/api/legacy/assets/${a.id}`))}><Text style={[s.ghostText, { color: colors.onErrorContainer }]}>Remove</Text></Pressable>
          </View>
        ) : (
          <View style={s.actions}>
            <Pressable style={s.ghost} onPress={() => setForm({ id: a.id, kind: a.kind, institution: a.institution, title: a.title, last4: a.ref_last4 ?? '', value: a.approx_value != null ? String(a.approx_value) : '', nominee: a.nominee_status, nomineeName: a.nominee_name ?? '', nomineeRelation: a.nominee_relation ?? '', nomineeDate: a.nominee_updated_on ?? '', docs: a.documents_location ?? '', notes: a.notes ?? '', error: '', saving: false })}><Text style={s.ghostText}>Edit</Text></Pressable>
            <Pressable style={s.ghost} onPress={() => setOpen(open === a.id ? '' : a.id)}><Text style={s.ghostText}>{open === a.id ? 'Hide steps' : 'Claim steps'}</Text></Pressable>
            <Pressable style={s.ghost} onPress={() => setConfirm(a.id)} accessibilityLabel={`Remove ${a.title}`}><MaterialIcons name="delete-outline" size={16} color={colors.onSurfaceVariant} /></Pressable>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={24} color={colors.onSurface} /></Pressable>
        <Text style={s.title}>Family asset map</Text>
        <View style={{ flex: 1 }} />
        {tab === 'map' && <Pressable onPress={() => setForm(blank())} style={s.addBtn} accessibilityLabel="Add an asset"><MaterialIcons name="add" size={18} color={colors.onPrimary} /><Text style={s.addText}>Add</Text></Pressable>}
      </View>
      <View style={s.segment}>
        {([['map', 'Map'], ['people', 'People & switch'], ['find', 'Find money']] as const).map(([k, l]) => (
          <Pressable key={k} onPress={() => setTab(k)} style={[s.segBtn, tab === k && s.segOn]} accessibilityState={{ selected: tab === k }}><Text style={[s.segText, tab === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>
        ))}
      </View>

      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />}>
        {loading && <View style={s.center}><ActivityIndicator color={colors.primaryContainer} /></View>}
        {!!error && <View style={s.errBox}><MaterialIcons name="error-outline" size={18} color={colors.onErrorContainer} /><Text style={[s.muted, { flex: 1, color: colors.onErrorContainer }]}>{error}</Text></View>}
        {!!note && <View style={[s.errBox, { backgroundColor: colors.primaryFixed }]}><MaterialIcons name="check-circle" size={18} color={colors.onPrimaryFixed} /><Text style={[s.muted, { flex: 1, color: colors.onPrimaryFixed }]}>{note}</Text></View>}

        {data && !loading && tab === 'map' && (<>
          <View style={s.hero}>
            <Text style={s.heroLabel}>If something happens to you</Text>
            <Text style={s.heroValue}>{data.summary.total} {data.summary.total === 1 ? 'entry' : 'entries'} on your map</Text>
            <Text style={s.heroSub}>{data.summary.total === 0 ? 'List every account, policy and loan so your family knows where to look.' : data.summary.needAttention === 0 ? 'Nominees look fine on everything you listed.' : `${data.summary.needAttention} need${data.summary.needAttention === 1 ? 's' : ''} attention: ${data.summary.noNominee} without a confirmed nominee, ${data.summary.outdatedNominee} with an old one.`}</Text>
          </View>
          <View style={s.note}><MaterialIcons name="lock-outline" size={16} color={colors.onSurfaceVariant} /><Text style={[s.muted, { flex: 1 }]}>Only the last 4 digits of any number are kept. Never add passwords, PINs or card numbers.</Text></View>

          {sug && (sug.accounts.length > 0 || sug.loans.length > 0) && (
            <View style={s.card}>
              <Text style={s.name}>Add from your PFinanc accounts</Text>
              <Text style={s.muted}>{sug.accounts.length + sug.loans.length} found: {[...sug.accounts.map((a) => a.name), ...sug.loans.map((l) => l.name)].slice(0, 4).join(', ')}{sug.accounts.length + sug.loans.length > 4 ? '…' : ''}</Text>
              <View style={s.actions}>
                <Pressable style={[s.ghost, { backgroundColor: colors.primaryContainer }]} onPress={() => run('import', () => apiClient.post('/api/legacy/suggestions/import', { accountIds: sug.accounts.map((a) => a.id), loanIds: sug.loans.map((l) => l.id) }), 'Added. Now check the nominee on each one.')}>
                  {busy === 'import' ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={[s.ghostText, { color: colors.onPrimary }]}>Add all</Text>}
                </Pressable>
              </View>
            </View>
          )}

          {data.assets.map(AssetCard)}
          {data.assets.length === 0 && !sug?.accounts.length && <View style={s.card}><Text style={s.body2}>Nothing yet. Tap Add. Start with bank accounts, insurance, provident fund and any loans.</Text></View>}
          <Text style={s.foot}>The steps are typical, not legal advice. Check each institution's own current rules.</Text>
        </>)}

        {data && !loading && tab === 'people' && sw && (<>
          <View style={s.card}>
            <Text style={s.section}>Who can see your map</Text>
            <Text style={s.muted}>Only if you stop checking in. They get a private access code. There is no email or message sent for you, so give it to them yourself.</Text>
            {data.contacts.map((c) => (
              <View key={c.id} style={s.rowBetween}>
                <View style={{ flex: 1 }}><Text style={s.name}>{c.name}</Text><Text style={s.muted}>{[c.relation, c.phone].filter(Boolean).join(' · ') || 'Trusted person'}</Text></View>
                {confirm === c.id ? (<>
                  <Pressable style={s.ghost} onPress={() => setConfirm('')}><Text style={s.ghostText}>Keep</Text></Pressable>
                  <Pressable style={[s.ghost, { backgroundColor: colors.errorContainer }]} onPress={() => run(c.id, () => apiClient.delete(`/api/legacy/contacts/${c.id}`))}><Text style={[s.ghostText, { color: colors.onErrorContainer }]}>Remove</Text></Pressable>
                </>) : (<>
                  <Pressable style={s.ghost} onPress={async () => { try { const r = await apiClient.post(`/api/legacy/contacts/${c.id}/reset-code`, {}); setCode({ name: c.name, code: r.data.accessCode, copied: false }); } catch (e: any) { setError(e?.message || 'Could not make a new code.'); } }}><Text style={s.ghostText}>New code</Text></Pressable>
                  <Pressable style={s.ghost} onPress={() => setConfirm(c.id)} accessibilityLabel={`Remove ${c.name}`}><MaterialIcons name="delete-outline" size={16} color={colors.onSurfaceVariant} /></Pressable>
                </>)}
              </View>
            ))}
            <Pressable style={[s.ghost, { alignSelf: 'flex-start' }]} onPress={() => setPerson({ name: '', relation: '', phone: '', error: '', saving: false })}><Text style={s.ghostText}>+ Add a person</Text></Pressable>
          </View>

          <View style={s.card}>
            <View style={s.rowBetween}>
              <View style={{ flex: 1 }}><Text style={s.section}>Safety switch</Text><Text style={s.muted}>{stateText}</Text></View>
              <Switch value={sw.enabled} onValueChange={(v) => { run('switch', async () => { const r = await apiClient.put('/api/legacy/switch', { enabled: v }); await syncLegacyReminders(r.data); }); }} trackColor={{ true: colors.primaryContainer }} />
            </View>
            {busy === 'switch' && <ActivityIndicator size="small" color={colors.primaryContainer} />}
            {sw.enabled && sw.state !== 'ACTIVE' && (
              <Pressable style={[s.ghost, { backgroundColor: colors.primaryContainer, alignSelf: 'flex-start' }]} onPress={() => run('checkin', async () => { const r = await apiClient.post('/api/legacy/switch/check-in', {}); await syncLegacyReminders(r.data); }, 'Thank you. Your map is private again.')}><Text style={[s.ghostText, { color: colors.onPrimary }]}>I am fine</Text></Pressable>
            )}
            <Text style={s.label}>If I do not check in for</Text>
            <View style={s.chips}>{intervals.map(([d, l]) => <Pressable key={d} onPress={() => run('iv', async () => { const r = await apiClient.put('/api/legacy/switch', { checkInDays: d }); await syncLegacyReminders(r.data); })} style={[s.chip, sw.checkInDays === d && s.chipOn]}><Text style={[s.chipText, sw.checkInDays === d && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>
            <Text style={s.label}>then wait another</Text>
            <View style={s.chips}>{[7, 14, 30].map((d) => <Pressable key={d} onPress={() => run('gr', async () => { const r = await apiClient.put('/api/legacy/switch', { graceDays: d }); await syncLegacyReminders(r.data); })} style={[s.chip, sw.graceDays === d && s.chipOn]}><Text style={[s.chipText, sw.graceDays === d && { color: colors.onPrimary }]}>{d} days</Text></Pressable>)}</View>
            <Text style={s.muted}>You get reminders on this phone before anything opens. Opening PFinanc counts as a check-in.</Text>
          </View>

          <View style={s.card}>
            <Text style={s.section}>A message for your family</Text>
            <TextInput style={[s.input, { minHeight: 90, textAlignVertical: 'top' }]} multiline placeholder="Where the papers are, who to call first, anything they should know…" placeholderTextColor={colors.outline} value={message} onChangeText={setMessage} maxLength={3000} />
            <View style={s.actions}>
              <Pressable style={s.ghost} onPress={() => run('msg', () => apiClient.put('/api/legacy/switch', { message }), 'Message saved.')}><Text style={s.ghostText}>Save message</Text></Pressable>
              <Pressable style={s.ghost} onPress={async () => { try { setPreview((await apiClient.get('/api/legacy/preview')).data); } catch (e: any) { setError(e?.message || 'Could not load the preview.'); } }}><Text style={s.ghostText}>See what they will see</Text></Pressable>
            </View>
          </View>

          <View style={s.card}>
            <Text style={s.section}>How your family opens it</Text>
            <Text style={s.body2}>They open the page <Text style={{ fontFamily: 'Inter_700Bold' }}>/api/legacy/open</Text> on your PFinanc server in any browser and type their code. It shows nothing until you have stopped checking in.</Text>
          </View>

          {data.accessLog.length > 0 && (
            <View style={s.card}>
              <Text style={s.section}>Recent tries to open it</Text>
              {data.accessLog.slice(0, 8).map((l, i) => <Text key={i} style={s.muted}>{when(l.at)} · {l.contact_name} · {l.ok ? 'opened' : l.reason === 'NOT_RELEASED' ? 'tried too early' : 'wrong code'}</Text>)}
            </View>
          )}
        </>)}

        {guide && !loading && tab === 'find' && (<>
          <View style={s.hero}>
            <Text style={s.heroLabel}>Free guide</Text>
            <Text style={s.heroValue}>Find forgotten money</Text>
            <Text style={s.heroSub}>Money can sit unclaimed for years in old banks, provident funds, shares and policies. These official places are free to search.</Text>
          </View>
          {guide.forgottenMoney.map((g, i) => (
            <View key={i} style={s.card}>
              <Text style={s.name}>{g.title}</Text>
              <Text style={s.muted}>{g.what}</Text>
              {g.steps.map((t, j) => <Text key={j} style={s.body2}>{j + 1}. {t}</Text>)}
              {g.link && <Pressable style={[s.ghost, { alignSelf: 'flex-start' }]} onPress={() => { Linking.openURL(g.link!.url).catch(() => setError('Could not open the link.')); }}><Text style={s.ghostText}>Open {g.link.label}</Text></Pressable>}
            </View>
          ))}
          <Text style={s.foot}>Always type official addresses yourself. Never give a OTP, PIN or password to anyone who calls offering to "recover" money.</Text>
        </>)}
      </ScrollView>

      {form && (
        <View style={s.sheetWrap}>
          <Pressable style={s.scrim} onPress={() => !form.saving && setForm(null)} />
          <ScrollView style={[s.sheet, { maxHeight: '88%' }]} contentContainerStyle={{ gap: 10, paddingBottom: insets.bottom + 16 }} keyboardShouldPersistTaps="handled">
            <Text style={s.title}>{form.id ? 'Edit entry' : 'Add to your map'}</Text>
            <Text style={s.label}>What is it</Text>
            <View style={s.chips}>{KINDS.map(([k, l]) => <Pressable key={k} onPress={() => setForm({ ...form, kind: k })} style={[s.chip, form.kind === k && s.chipOn]}><Text style={[s.chipText, form.kind === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>
            <TextInput style={s.input} placeholder="Bank, insurer or company (HDFC Bank, LIC…)" placeholderTextColor={colors.outline} value={form.institution} onChangeText={(v) => setForm({ ...form, institution: v, error: '' })} />
            <TextInput style={s.input} placeholder="Short name (Salary account, Term plan…)" placeholderTextColor={colors.outline} value={form.title} onChangeText={(v) => setForm({ ...form, title: v })} />
            <TextInput style={s.input} placeholder="Last 4 digits of the number (optional)" placeholderTextColor={colors.outline} value={form.last4} maxLength={4} autoCapitalize="characters" onChangeText={(v) => setForm({ ...form, last4: v })} />
            <TextInput style={s.input} placeholder="Approximate value in ₹ (optional)" placeholderTextColor={colors.outline} keyboardType="decimal-pad" value={form.value} onChangeText={(v) => setForm({ ...form, value: v, error: '' })} />
            {NOMINEE_KINDS.includes(form.kind) && (<>
              <Text style={s.label}>Is there a nominee?</Text>
              <View style={s.chips}>{([['NOMINATED', 'Yes'], ['NONE', 'No'], ['UNKNOWN', 'Not sure']] as Array<[Nominee, string]>).map(([k, l]) => <Pressable key={k} onPress={() => setForm({ ...form, nominee: k })} style={[s.chip, form.nominee === k && s.chipOn]}><Text style={[s.chipText, form.nominee === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>)}</View>
              {form.nominee === 'NOMINATED' && (<>
                <TextInput style={s.input} placeholder="Nominee's name" placeholderTextColor={colors.outline} value={form.nomineeName} onChangeText={(v) => setForm({ ...form, nomineeName: v })} />
                <TextInput style={s.input} placeholder="Relation (wife, son…)" placeholderTextColor={colors.outline} value={form.nomineeRelation} onChangeText={(v) => setForm({ ...form, nomineeRelation: v })} />
                <TextInput style={s.input} placeholder="When was the nominee set? (2021-06-30)" placeholderTextColor={colors.outline} value={form.nomineeDate} autoCapitalize="none" onChangeText={(v) => setForm({ ...form, nomineeDate: v, error: '' })} />
              </>)}
            </>)}
            <TextInput style={s.input} placeholder="Where are the papers kept? (optional)" placeholderTextColor={colors.outline} value={form.docs} onChangeText={(v) => setForm({ ...form, docs: v })} />
            <TextInput style={[s.input, { minHeight: 64, textAlignVertical: 'top' }]} multiline placeholder="Notes for your family (helpline, branch, agent…)" placeholderTextColor={colors.outline} value={form.notes} onChangeText={(v) => setForm({ ...form, notes: v })} />
            {!!form.error && <Text style={{ color: colors.error, fontSize: 12.5 }}>{form.error}</Text>}
            <View style={s.actions}>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center' }]} onPress={() => setForm(null)} disabled={form.saving}><Text style={s.ghostText}>Cancel</Text></Pressable>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center', backgroundColor: colors.primaryContainer }]} onPress={saveAsset} disabled={form.saving}>{form.saving ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={[s.ghostText, { color: colors.onPrimary }]}>Save</Text>}</Pressable>
            </View>
          </ScrollView>
        </View>
      )}

      {person && (
        <View style={s.sheetWrap}>
          <Pressable style={s.scrim} onPress={() => !person.saving && setPerson(null)} />
          <View style={[s.sheet, { paddingBottom: insets.bottom + 16, gap: 10 }]}>
            <Text style={s.title}>Add a trusted person</Text>
            <TextInput style={s.input} placeholder="Name" placeholderTextColor={colors.outline} value={person.name} onChangeText={(v) => setPerson({ ...person, name: v, error: '' })} />
            <TextInput style={s.input} placeholder="Relation (wife, brother…)" placeholderTextColor={colors.outline} value={person.relation} onChangeText={(v) => setPerson({ ...person, relation: v })} />
            <TextInput style={s.input} placeholder="Phone (optional)" placeholderTextColor={colors.outline} keyboardType="phone-pad" value={person.phone} onChangeText={(v) => setPerson({ ...person, phone: v })} />
            {!!person.error && <Text style={{ color: colors.error, fontSize: 12.5 }}>{person.error}</Text>}
            <View style={s.actions}>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center' }]} onPress={() => setPerson(null)} disabled={person.saving}><Text style={s.ghostText}>Cancel</Text></Pressable>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center', backgroundColor: colors.primaryContainer }]} onPress={savePerson} disabled={person.saving}>{person.saving ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={[s.ghostText, { color: colors.onPrimary }]}>Create code</Text>}</Pressable>
            </View>
          </View>
        </View>
      )}

      {code && (
        <View style={s.sheetWrap}>
          <Pressable style={s.scrim} onPress={() => setCode(null)} />
          <View style={[s.sheet, { paddingBottom: insets.bottom + 16, gap: 10 }]}>
            <Text style={s.title}>Access code for {code.name}</Text>
            <Text style={s.body2}>Give this to {code.name} yourself, on paper or in person. It is shown only now. It opens nothing unless you stop checking in.</Text>
            <Text selectable style={s.codeBox}>{code.code}</Text>
            <View style={s.actions}>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center', backgroundColor: colors.primaryContainer }]} onPress={() => copy(code.code)}><Text style={[s.ghostText, { color: colors.onPrimary }]}>{code.copied ? 'Copied' : 'Copy code'}</Text></Pressable>
              <Pressable style={[s.ghost, { flex: 1, alignItems: 'center' }]} onPress={() => setCode(null)}><Text style={s.ghostText}>Done</Text></Pressable>
            </View>
          </View>
        </View>
      )}

      {preview && (
        <View style={s.sheetWrap}>
          <Pressable style={s.scrim} onPress={() => setPreview(null)} />
          <ScrollView style={[s.sheet, { maxHeight: '85%' }]} contentContainerStyle={{ gap: 8, paddingBottom: insets.bottom + 16 }}>
            <Text style={s.title}>What your family will see</Text>
            {!!preview.message && <View style={s.card}><Text style={s.name}>Your message</Text><Text style={s.body2}>{preview.message}</Text></View>}
            {preview.assets.map((a: any, i: number) => (
              <View key={i} style={s.card}>
                <Text style={s.name}>{a.title}</Text>
                <Text style={s.muted}>{kindName(a.kind)} · {a.institution}{a.refLast4 ? ` · ending ${a.refLast4}` : ''}</Text>
                {a.approxValue != null && <Text style={s.body2}>About {inr(a.approxValue)}</Text>}
                {!!a.documentsLocation && <Text style={s.body2}>Papers: {a.documentsLocation}</Text>}
              </View>
            ))}
            {preview.assets.length === 0 && <Text style={s.muted}>Nothing on the map yet.</Text>}
            <Text style={s.muted}>They also see the claim steps for each type and the "find forgotten money" guide.</Text>
            <Pressable style={[s.ghost, { alignItems: 'center' }]} onPress={() => setPreview(null)}><Text style={s.ghostText}>Close</Text></Pressable>
          </ScrollView>
        </View>
      )}
    </View>
  );
};

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  title: { fontSize: 20, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.primaryContainer, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  addText: { color: colors.onPrimary, fontSize: 13, fontFamily: 'Inter_700Bold' },
  segment: { flexDirection: 'row', marginHorizontal: 16, backgroundColor: colors.surfaceContainerHigh, borderRadius: 14, padding: 3, marginBottom: 8 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 11 },
  segOn: { backgroundColor: colors.primaryContainer },
  segText: { fontSize: 12.5, fontFamily: 'Inter_700Bold', color: colors.onSurfaceVariant },
  body: { paddingHorizontal: 16, paddingBottom: 40, gap: 12 },
  center: { alignItems: 'center', paddingVertical: 50 },
  muted: { fontSize: 12, fontFamily: 'Inter_400Regular', color: colors.onSurfaceVariant, lineHeight: 17 },
  errBox: { flexDirection: 'row', gap: 8, backgroundColor: colors.errorContainer, padding: 12, borderRadius: 12, alignItems: 'flex-start' },
  note: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 4 },
  hero: { backgroundColor: colors.primaryContainer, borderRadius: 22, padding: 18, gap: 6 },
  heroLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12.5, fontFamily: 'Inter_500Medium' },
  heroValue: { color: '#fff', fontSize: 24, fontFamily: 'Inter_700Bold' },
  heroSub: { color: 'rgba(255,255,255,0.8)', fontSize: 13, lineHeight: 19 },
  section: { fontSize: 14, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  card: { backgroundColor: colors.surfaceContainerLowest, borderRadius: 16, padding: 14, gap: 8, borderWidth: 1, borderColor: 'rgba(193,200,194,0.5)' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  iconBox: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.primaryFixed, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 14.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  amount: { fontSize: 14, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  body2: { fontSize: 13, fontFamily: 'Inter_400Regular', color: colors.onSurface, lineHeight: 19 },
  gap: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 10, borderRadius: 10 },
  gapText: { flex: 1, fontSize: 12.5, lineHeight: 18 },
  claim: { backgroundColor: colors.surfaceContainerLow, borderRadius: 12, padding: 12, gap: 4 },
  actions: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  ghost: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surfaceContainerHigh },
  ghostText: { fontSize: 12.5, fontFamily: 'Inter_700Bold', color: colors.onSurface },
  foot: { fontSize: 11.5, color: colors.outline, lineHeight: 16, textAlign: 'center', marginTop: 8 },
  sheetWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18 },
  input: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: colors.onSurface, backgroundColor: colors.surfaceContainerLowest },
  label: { fontSize: 12, fontFamily: 'Inter_700Bold', color: colors.onSurfaceVariant },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surfaceContainerHigh },
  chipOn: { backgroundColor: colors.primaryContainer },
  chipText: { fontSize: 12.5, fontFamily: 'Inter_500Medium', color: colors.onSurface },
  codeBox: { fontSize: 18, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', letterSpacing: 1, color: colors.onSurface, backgroundColor: colors.surfaceContainerHigh, padding: 14, borderRadius: 12, textAlign: 'center' },
});
