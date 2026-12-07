import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { notificationAt } from './schedule';

export const CHANNEL_DRAFTS = 'drafts';
export const CHANNEL_REPORTS = 'reports';

/** Show notifications that arrive while the app is open too. Safe to call more than once. */
export function configureNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

export async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_DRAFTS, { name: 'Transactions to review', description: 'Reminders about transactions found in your SMS that wait for your approval.', importance: Notifications.AndroidImportance.DEFAULT });
  await Notifications.setNotificationChannelAsync(CHANNEL_REPORTS, { name: 'Spending reports', description: 'Your weekly and monthly spending reports.', importance: Notifications.AndroidImportance.DEFAULT });
}

export async function notificationsAllowed(): Promise<boolean> {
  try { return (await Notifications.getPermissionsAsync()).granted; } catch { return false; }
}

/** Asks only if Android still allows asking. Resolves whether notifications can be shown. */
export async function requestNotificationPermission(): Promise<boolean> {
  try {
    await ensureChannels();
    const cur = await Notifications.getPermissionsAsync();
    if (cur.granted) return true;
    if (!cur.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  } catch { return false; }
}

async function post(channelId: string, title: string, body: string, data: Record<string, unknown>, now: number, respectQuietHours = true) {
  if (!(await notificationsAllowed())) return false;
  await ensureChannels();
  const at = respectQuietHours ? notificationAt(now) : null; // held until 8 AM if it would arrive in the night
  await Notifications.scheduleNotificationAsync({
    content: { title, body, data },
    trigger: at === null ? { channelId } : { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId },
  });
  return true;
}

export const notifyDrafts = (count: number, now = Date.now()) =>
  post(CHANNEL_DRAFTS, count === 1 ? '1 transaction needs your approval' : `${count} transactions need your approval`, 'Found in your SMS. Tap to review and add them.', { screen: 'smsReview' }, now);

export const notifyReport = (kind: 'weekly' | 'monthly', headline: string, now = Date.now()) =>
  post(CHANNEL_REPORTS, kind === 'weekly' ? 'Your weekly spending report is ready' : 'Your monthly spending report is ready', headline, { screen: 'reports', kind }, now);

/** So the person can check that notifications reach them (permission, channel, battery settings). */
export const sendTestNotification = () =>
  post(CHANNEL_DRAFTS, 'PFinanc notifications are working', 'You will see reminders like this when transactions need your approval.', { screen: 'smsReview' }, Date.now(), false);
