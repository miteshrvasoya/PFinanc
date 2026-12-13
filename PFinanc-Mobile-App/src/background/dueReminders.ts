import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { ensureChannels, notificationsAllowed } from './notify';
import { DUE_ID_PREFIX, DueItem, dueReminderPlan } from './duePlan';

export const CHANNEL_DUES = 'dues';

/** Local reminders for insurance premiums, card bills, EMIs, rent and FD maturities. Rebuilt whenever the calendar loads or the app opens. */
export async function syncDueReminders(items: DueItem[] | null | undefined, now = Date.now()) {
  if (Platform.OS === 'web') return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const n of scheduled) if (n.identifier.startsWith(DUE_ID_PREFIX)) await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => undefined);
    const plan = dueReminderPlan(items, now);
    if (!plan.length || !(await notificationsAllowed())) return;
    await ensureChannels();
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_DUES, { name: 'Payment due dates', description: 'A heads-up before a premium, card bill, EMI or rent is due.', importance: Notifications.AndroidImportance.HIGH });
    }
    for (const r of plan) {
      await Notifications.scheduleNotificationAsync({
        identifier: r.id,
        content: { title: r.title, body: r.body, data: { screen: 'calendar' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: CHANNEL_DUES },
      });
    }
  } catch { /* reminders are best effort */ }
}
