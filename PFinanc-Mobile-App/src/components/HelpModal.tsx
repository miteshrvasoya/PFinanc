import React from 'react';
import { View, Text, StyleSheet, Modal, Pressable, ScrollView, Linking } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';

const FAQ: { q: string; a: string }[] = [
  { q: 'I see "session expired"', a: 'Your sign-in is renewed automatically. If you were away for months you are asked to sign in once more; your data is untouched.' },
  { q: 'How do I add a transaction?', a: 'Tap the + button on Home or Transactions. You can also speak an entry, scan SMS from More → SMS Scan, or import a bank statement.' },
  { q: 'Why does my phone not reach the server?', a: 'Your phone and the computer running the backend must be on the same Wi-Fi. Use More → Server & connection to change the address.' },
  { q: 'Who can see my data?', a: 'Only members of your household, limited by the role and the switches the owner sets in Family. Vault items need your Vault PIN or Face ID.' },
  { q: 'Where do reminders come from?', a: 'Bill, subscription and insurance reminders are scheduled on your phone. Turn on notifications for PFinanc in your phone settings.' },
];

/** Plain-language help and the privacy facts people ask about most. Opens inside the app, no website needed. */
export const HelpModal: React.FC<{ visible: boolean; onClose: () => void }> = ({ visible, onClose }) => (
  <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.title}>Help</Text>
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><MaterialIcons name="close" size={24} color={colors.onSurface} /></Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        {FAQ.map((f) => (
          <View key={f.q} style={styles.card}>
            <Text style={styles.q}>{f.q}</Text>
            <Text style={styles.a}>{f.a}</Text>
          </View>
        ))}
        <Pressable style={styles.card} onPress={() => Linking.openURL('https://github.com/miteshrvasoya/pfinanc').catch(() => undefined)}>
          <Text style={styles.q}>Source code</Text>
          <Text style={styles.a}>PFinanc runs on your own server and your data stays there. Tap to open the project on GitHub.</Text>
        </Pressable>
      </ScrollView>
    </View>
  </Modal>
);

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.background, paddingTop: 48 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingBottom: 8 },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 22, color: colors.primary },
  card: { padding: 16, borderRadius: 16, backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant, gap: 6 },
  q: { fontFamily: 'Inter_700Bold', fontSize: 14, color: colors.onSurface },
  a: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 19, color: colors.onSurfaceVariant },
});
