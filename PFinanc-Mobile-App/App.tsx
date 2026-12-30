import React, { useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { View, StyleSheet, Text, ActivityIndicator, Alert, BackHandler, Platform, ToastAndroid, AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as NativeSplash from 'expo-splash-screen';
import { 
  useFonts,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold
} from '@expo-google-fonts/inter';
import {
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold
} from '@expo-google-fonts/plus-jakarta-sans';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { PrivacyProvider } from './src/context/PrivacyContext';
import { LoginScreen } from './src/screens/LoginScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { TransactionsScreen } from './src/screens/TransactionsScreen';
import { PortfolioScreen } from './src/screens/PortfolioScreen';
import { MoreScreen } from './src/screens/MoreScreen';
import { InsightsScreen } from './src/screens/InsightsScreen';
import { BudgetsScreen } from './src/screens/BudgetsScreen';
import { AIAdvisorScreen } from './src/screens/AIAdvisorScreen';
import { McpSetupScreen } from './src/screens/McpSetupScreen';
import { AngelOneScreen } from './src/screens/AngelOneScreen';
import { SignalsScreen } from './src/screens/SignalsScreen';
import { MetalsScreen } from './src/screens/MetalsScreen';
import { ReportsScreen } from './src/screens/ReportsScreen';
import { SubscriptionsScreen } from './src/screens/SubscriptionsScreen';
import { GoalsScreen, InsuranceScreen, CalendarScreen } from './src/screens/PlanningScreens';
import { syncDueReminders } from './src/background/dueReminders';
import { TaxScreen } from './src/screens/TaxScreen';
import { LegacyScreen } from './src/screens/LegacyScreen';
import { apiClient } from './src/api/client';
import { syncLegacyReminders } from './src/background/legacyReminders';
import { syncSubscriptionReminders } from './src/background/subscriptionReminders';
import * as Notifications from 'expo-notifications';
import { loadSettings } from './src/background/autoScanSettings';
import { syncBackgroundRegistration } from './src/background/smsTask';
import { StatementImportScreen } from './src/screens/StatementImportScreen';
import { BrokerImportScreen } from './src/screens/BrokerImportScreen';
import { SecurityScreen } from './src/screens/SecurityScreen';
import { FamilyMemberScreen } from './src/screens/FamilyMemberScreen';
import { AuditLogScreen } from './src/screens/AuditLogScreen';
import { NotificationsScreen } from './src/screens/NotificationsScreen';
import { LockScreen } from './src/screens/LockScreen';
import { SMSReviewScreen } from './src/screens/SMSReviewScreen';
import { AccountsScreen } from './src/screens/AccountsScreen';
import { BottomNav } from './src/components/BottomNav';
import { QuickAddModal } from './src/components/QuickAddModal';
import { QuickActionMenu, QuickActionType } from './src/components/QuickActionMenu';
import { loadLockSettings, shouldRelock, LockSettings, DEFAULT_LOCK } from './src/utils/lockSettings';
import { VoiceAIModal } from './src/components/VoiceAIModal';
import * as ImagePicker from 'expo-image-picker';
import { SplashScreen } from './src/screens/SplashScreen';
import { Tab, NavState, initialNav, isTab, openScreen, linkToTab, selectTab, goBack as navBack, dropFlow } from './src/navigation/navHistory';

// Hold the native splash until the animated one has drawn its first frame (it hides the native one itself).
NativeSplash.preventAutoHideAsync().catch(() => undefined);
import { VaultIntroductionScreen } from './src/screens/VaultIntroductionScreen';
import { VaultSecuritySetupScreen } from './src/screens/VaultSecuritySetupScreen';
import { VaultReadyScreen } from './src/screens/VaultReadyScreen';
import { VaultOverviewScreen } from './src/screens/VaultOverviewScreen';
import { AddPasswordScreen } from './src/screens/AddPasswordScreen';
import { PasswordDetailsScreen } from './src/screens/PasswordDetailsScreen';
import { colors } from './src/theme/colors';


const MainNavigator = () => {
  const { user, isLoading } = useAuth();
  
  const [modalVisible, setModalVisible] = useState(false);
  const [quickActionVisible, setQuickActionVisible] = useState(false);
  const [voiceAIVisible, setVoiceAIVisible] = useState(false);
  const [receipt, setReceipt] = useState<{ base64: string; mime: string } | null>(null);
  const [quickAddInitialTab, setQuickAddInitialTab] = useState<string>('Expense');
  
  // Where we are, and where "back" returns to (see src/navigation/navHistory.ts)
  const [nav, setNav] = useState<NavState>(initialNav);
  const navRef = useRef<NavState>(initialNav);
  const update = (next: NavState) => { navRef.current = next; setNav(next); };
  const activeTab: Tab = nav.current.tab;
  const activeScreen = nav.current.screen;
  const [isUnlocked, setIsUnlocked] = useState(false);
  // The lock the person chose in Security: off means no prompt, otherwise the app asks again after being away for the chosen time.
  const lockRef = useRef<LockSettings>(DEFAULT_LOCK);
  const [lockReady, setLockReady] = useState(false);
  const awayAt = useRef<number | null>(null);
  useEffect(() => {
    loadLockSettings().then((s) => { lockRef.current = s; if (!s.enabled) setIsUnlocked(true); }).finally(() => setLockReady(true));
    const sub = AppState.addEventListener('change', async (st) => {
      if (st === 'background') { awayAt.current = Date.now(); return; }
      if (st !== 'active') return;
      const s = await loadLockSettings();
      lockRef.current = s;
      if (shouldRelock(s, awayAt.current, Date.now())) setIsUnlocked(false);
      awayAt.current = null;
    });
    return () => sub.remove();
  }, []);

  const [refreshKey, setRefreshKey] = useState(0);
  const [reportsKind, setReportsKind] = useState<'weekly' | 'monthly'>('weekly');

  const openAdd = (type: 'expense' | 'income' | 'transfer') => {
    setQuickAddInitialTab(type === 'income' ? 'Income' : type === 'transfer' ? 'Transfer' : 'Expense');
    setModalVisible(true);
  };

  const [txnFilter, setTxnFilter] = useState<{ value: string; nonce: number }>({ value: 'All', nonce: 0 });

  // Bottom-nav tap: a fresh start on that tab.
  const handleTabChange = (tab: Tab) => {
    update(selectTab(navRef.current, tab));
    if (tab === 'history') setTxnFilter({ value: 'All', nonce: Date.now() });
  };

  // Central navigation: tab names switch tabs (optionally with a Transactions filter),
  // anything else opens a full-screen page. Both remember where we came from so Back can return there.
  const navigate = (target: string, params?: { filter?: string }) => {
    if (isTab(target)) {
      update(linkToTab(navRef.current, target));
      if (target === 'history') setTxnFilter({ value: params?.filter ?? 'All', nonce: Date.now() });
      return;
    }
    if (target === 'reports') setReportsKind(params?.filter === 'monthly' ? 'monthly' : 'weekly');
    const cur = navRef.current.current.screen;
    // Steps of the vault set-up flow replace each other, and finishing it forgets the steps so Back leaves the flow.
    const replace = (cur === 'vaultSecuritySetup' && target === 'vaultReady') || (cur === 'vaultReady' && target === 'vaultOverview');
    let next = openScreen(navRef.current, target, { replace });
    if (target === 'vaultOverview') next = dropFlow(next, 'vault');
    update(next);
  };

  // Back: return to the previous screen. At the very top (Home) a second press within 2 seconds leaves the app.
  const goBack = () => {
    const r = navBack(navRef.current);
    if (!r.atRoot) update(r.state);
    return r.atRoot;
  };
  const signedIn = !!user && isUnlocked;

  // Background scanning: keep Android's task in step with the setting, and open the right screen when a notification is tapped.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => {
    if (Platform.OS !== 'android' || !signedIn) return;
    let sub: { remove: () => void } | null = null;
    const open = (data: any) => {
      if (data?.screen === 'smsReview') navigateRef.current('smsReview');
      else if (data?.screen === 'reports') navigateRef.current('reports', { filter: data?.kind });
      else if (data?.screen === 'legacy') navigateRef.current('legacy');
      else if (data?.screen === 'subscriptions') navigateRef.current('subscriptions');
      else if (data?.screen === 'calendar') navigateRef.current('calendar');
    };
    (async () => {
      try {
        syncBackgroundRegistration((await loadSettings()).enabled);
        const last = await Notifications.getLastNotificationResponseAsync(); // the app was opened by tapping one
        if (last) { open(last.notification.request.content.data); Notifications.clearLastNotificationResponseAsync().catch(() => undefined); }
        sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data));
      } catch { /* notifications are optional */ }
    })();
    return () => { sub?.remove(); };
  }, [signedIn]);

  // Opening the app counts as "I am fine" for the family safety switch (a no-op when it is off), and the reminders move forward.
  useEffect(() => {
    if (!signedIn) return;
    apiClient.post('/api/legacy/switch/check-in', {}).then((r: any) => syncLegacyReminders(r?.data)).catch(() => undefined);
  }, [signedIn]);

  // Keep the renewal reminders for subscriptions and autopays current whenever the app opens.
  useEffect(() => {
    if (!signedIn) return;
    apiClient.get('/api/subscriptions').then((r: any) => syncSubscriptionReminders(r?.data?.subscriptions)).catch(() => undefined);
    apiClient.get('/api/calendar?days=45').then((r: any) => syncDueReminders(r?.data?.items)).catch(() => undefined);
  }, [signedIn]);

  const lastBackAt = useRef(0);
  const closeOverlays = useRef<() => boolean>(() => false);
  closeOverlays.current = () => {
    if (quickActionVisible) { setQuickActionVisible(false); return true; }
    if (modalVisible) { setModalVisible(false); return true; }
    if (voiceAIVisible) { setVoiceAIVisible(false); setReceipt(null); return true; }
    return false;
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useEffect(() => {
    if (Platform.OS !== 'android' || !signedIn) return; // the sign-in and lock screens keep the system default
    // Registered once, so screens that register their own handler later (detail pages, forms) are asked first.
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (closeOverlays.current()) return true;
      const atRoot = goBackRef.current();
      if (!atRoot) return true;
      const now = Date.now();
      if (now - lastBackAt.current < 2000) return false; // second press: let the system close the app
      lastBackAt.current = now;
      ToastAndroid.show('Press back again to exit', ToastAndroid.SHORT);
      return true;
    });
    return () => sub.remove();
  }, [signedIn]);

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  if (!isUnlocked) {
    if (!lockReady) return null;
    return <LockScreen onUnlock={() => setIsUnlocked(true)} />;
  }

  return (
    <View style={styles.container}>
      {activeScreen === 'none' && activeTab === 'home' && <HomeScreen onNavigate={navigate} onAddEntry={openAdd} refreshKey={refreshKey} />}
      {activeScreen === 'none' && activeTab === 'history' && <TransactionsScreen onNavigate={navigate} initialFilter={txnFilter} onAddEntry={openAdd} refreshKey={refreshKey} />}
      {activeScreen === 'none' && activeTab === 'portfolio' && <PortfolioScreen onNavigate={navigate} />}
      {activeScreen === 'none' && activeTab === 'more' && <MoreScreen onNavigate={navigate} />}

      {activeScreen === 'insights' && <InsightsScreen onBack={goBack} />}
      {activeScreen === 'budgets' && <BudgetsScreen onBack={goBack} />}
      {activeScreen === 'advisor' && <AIAdvisorScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'reports' && <ReportsScreen onBack={goBack} onNavigate={navigate} initialKind={reportsKind} />}
      {activeScreen === 'legacy' && <LegacyScreen onBack={goBack} />}
      {activeScreen === 'subscriptions' && <SubscriptionsScreen onBack={goBack} />}
      {activeScreen === 'tax' && <TaxScreen onBack={goBack} />}
      {activeScreen === 'goals' && <GoalsScreen onBack={goBack} />}
      {activeScreen === 'insurance' && <InsuranceScreen onBack={goBack} />}
      {activeScreen === 'calendar' && <CalendarScreen onBack={goBack} />}
      {activeScreen === 'metals' && <MetalsScreen onBack={goBack} />}
      {activeScreen === 'signals' && <SignalsScreen onBack={goBack} />}
      {activeScreen === 'angelone' && <AngelOneScreen onBack={goBack} />}
      {activeScreen === 'mcp' && <McpSetupScreen onBack={goBack} />}
      {activeScreen === 'imports' && <StatementImportScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'broker-import' && <BrokerImportScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'security' && <SecurityScreen onBack={goBack} />}
      {activeScreen === 'familyMember' && <FamilyMemberScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'audit' && <AuditLogScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'notifications' && <NotificationsScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'smsReview' && <SMSReviewScreen onBack={goBack} />}
      {activeScreen === 'accounts' && <AccountsScreen onBack={goBack} />}
      {activeScreen === 'vaultIntro' && <VaultIntroductionScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'vaultSecuritySetup' && <VaultSecuritySetupScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'vaultReady' && <VaultReadyScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'vaultOverview' && <VaultOverviewScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'addPassword' && <AddPasswordScreen onBack={goBack} onNavigate={navigate} />}
      {activeScreen === 'passwordDetails' && <PasswordDetailsScreen onBack={goBack} onNavigate={navigate} />}

      {/* The tab bar belongs to the four main pages. Full-screen pages (forms, details, the vault) have their own back button and
          bottom buttons, which the floating bar would otherwise cover. */}
      {activeScreen === 'none' && (
        <BottomNav
          activeTab={activeTab}
          onTabChange={handleTabChange}
          onQuickAddPress={() => setQuickActionVisible(true)}
        />
      )}
      <QuickActionMenu
        visible={quickActionVisible}
        onClose={() => setQuickActionVisible(false)}
        onActionSelect={(action) => {
          if (action === 'voice_ai') {
            setVoiceAIVisible(true);
          } else if (action === 'expense') {
            setQuickAddInitialTab('Expense');
            setModalVisible(true);
          } else if (action === 'income') {
            setQuickAddInitialTab('Income');
            setModalVisible(true);
          } else if (action === 'transfer') {
            setQuickAddInitialTab('Transfer');
            setModalVisible(true);
          } else if (action === 'scan') {
            const pick = async (camera: boolean) => {
              try {
                const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
                if (!perm.granted) return Alert.alert('Permission needed', `Allow ${camera ? 'camera' : 'photo'} access in your phone settings to scan a receipt.`);
                const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, base64: true, allowsEditing: false };
                const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
                const a = !res.canceled ? res.assets?.[0] : null;
                if (!a?.base64) return;
                setReceipt({ base64: a.base64, mime: a.mimeType || 'image/jpeg' });
                setVoiceAIVisible(true);
              } catch (e: any) { Alert.alert('Could not open the photo', e?.message || 'Try again.'); }
            };
            Alert.alert('Scan receipt', 'Take a photo of the bill or pick one from your gallery. PFinanc reads the total, shop and date for you to check.', [
              { text: 'Take photo', onPress: () => pick(true) },
              { text: 'Choose from gallery', onPress: () => pick(false) },
              { text: 'Cancel', style: 'cancel' },
            ]);
          }
        }}
      />
      <QuickAddModal 
        visible={modalVisible} 
        onClose={() => setModalVisible(false)} 
        initialTab={quickAddInitialTab}
        onSaved={() => setRefreshKey(k => k + 1)}
      />
      <VoiceAIModal
        visible={voiceAIVisible}
        receipt={receipt}
        onClose={() => { setVoiceAIVisible(false); setReceipt(null); }}
        onSaved={() => setRefreshKey(k => k + 1)}
      />
    </View>
  );
};

export default function App() {
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  const [splashDone, setSplashDone] = useState(false);

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.primaryContainer }} />
    );
  }

  if (!splashDone) {
    return (
      <SplashScreen onAnimationFinish={() => setSplashDone(true)} />
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <AuthProvider>
        <PrivacyProvider>
          <MainNavigator />
        </PrivacyProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
});
