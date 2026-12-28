import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { apiClient } from '../api/client';

interface Item { id: string; entity: string; action: string; by: string; at: string; summary: string }
const FILTERS: Array<[string, string]> = [['', 'All'], ['CREATE', 'Added'], ['UPDATE', 'Changed'], ['DELETE', 'Removed'], ['IMPORT', 'Imported']];
const VERB: Record<string, string> = { CREATE: 'added', UPDATE: 'changed', DELETE: 'removed', CONFIRM: 'confirmed', REJECT: 'rejected', VOID: 'voided', IMPORT: 'imported', TRANSFER: 'transferred' };
const ICON: Record<string, keyof typeof MaterialIcons.glyphMap> = { CREATE: 'add-circle-outline', UPDATE: 'edit', DELETE: 'delete-outline', CONFIRM: 'check-circle-outline', REJECT: 'block', VOID: 'block', IMPORT: 'upload-file', TRANSFER: 'swap-horiz' };
const label = (entity: string) => entity.toLowerCase().replace(/_/g, ' ');
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** A plain list of who changed what in the household. Owners and admins see everyone; members see their own changes. */
export const AuditLogScreen: React.FC<{ onBack?: () => void; onNavigate?: (screen: string) => void }> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<Item[]>([]);
  const [filter, setFilter] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [scope, setScope] = useState<'household' | 'mine'>('household');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (reset: boolean, current: Item[] = []) => {
    if (reset) setLoading(true);
    setError('');
    try {
      const qs = `limit=30&offset=${reset ? 0 : current.length}${filter ? `&action=${filter}` : ''}`;
      const d = (await apiClient.get(`/api/audit?${qs}`)).data;
      setItems(reset ? d.items : [...current, ...d.items]);
      setHasMore(d.hasMore); setScope(d.scope);
    } catch (e: any) { setError(e?.message || 'Could not load the activity log.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [filter]);
  useEffect(() => { load(true); }, [load]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable style={styles.backBtn} onPress={onBack} accessibilityLabel="Back"><MaterialIcons name="arrow-back" size={22} color={colors.onSurface} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Activity log</Text>
          <Text style={styles.subtitle}>{scope === 'household' ? 'Everything changed in your household' : 'Changes you made'}</Text>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 20, paddingVertical: 10 }}>
        {FILTERS.map(([k, l]) => (
          <Pressable key={k} onPress={() => setFilter(k)} style={[styles.chip, filter === k && styles.chipOn]}><Text style={[styles.chipText, filter === k && { color: colors.onPrimary }]}>{l}</Text></Pressable>
        ))}
      </ScrollView>

      {loading ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} /> : (
        <ScrollView contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: insets.bottom + 40 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />}>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {!error && items.length === 0 && <Text style={styles.empty}>Nothing here yet. Changes show up as soon as someone adds, edits or removes something.</Text>}
          {items.map((i) => (
            <View key={i.id} style={styles.card}>
              <View style={styles.icon}><MaterialIcons name={ICON[i.action] || 'history'} size={18} color={i.action === 'DELETE' ? colors.error : colors.primary} /></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.line}><Text style={styles.bold}>{i.by}</Text> {VERB[i.action] || i.action.toLowerCase()} a {label(i.entity)}</Text>
                <Text style={styles.muted} numberOfLines={2}>{i.summary}</Text>
                <Text style={styles.time}>{when(i.at)}</Text>
              </View>
            </View>
          ))}
          {hasMore && <Pressable style={styles.more} onPress={() => load(false, items)}><Text style={styles.moreText}>Show older</Text></Pressable>}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colors.surface },
  backBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerLow },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 20, color: colors.primary },
  subtitle: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: colors.surfaceContainerLow, borderWidth: 1, borderColor: colors.outlineVariant },
  chipOn: { backgroundColor: colors.primaryContainer, borderColor: colors.primaryContainer },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: colors.onSurface },
  card: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 16, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant },
  icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerLow },
  line: { fontFamily: 'Inter_500Medium', fontSize: 14, color: colors.onSurface },
  bold: { fontFamily: 'Inter_700Bold' },
  muted: { fontFamily: 'Inter_500Medium', fontSize: 12, color: colors.onSurfaceVariant, marginTop: 2 },
  time: { fontFamily: 'Inter_500Medium', fontSize: 11, color: colors.outline, marginTop: 4 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: colors.error },
  empty: { fontFamily: 'Inter_500Medium', fontSize: 13, textAlign: 'center', color: colors.onSurfaceVariant, marginTop: 30 },
  more: { alignItems: 'center', paddingVertical: 12 },
  moreText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: colors.primaryContainer },
});
