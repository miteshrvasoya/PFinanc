import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { ensureChannels, notificationsAllowed } from './notify';
import { SUB_ID_PREFIX, PlanSub, subscriptionReminderPlan } from './subscriptionPlan';

/**
 * Local notifications for upcoming renewals. They are set for future dates, so they work even if the server is
 * unreachable on the day. The list is rebuilt whenever the subscriptions change or the app opens.
 */
export const CHANNEL_SUBSCRIPTIONS = 'subscriptions';

export async function syncSubscriptionReminders(subs: PlanSub[] | null | undefined, now = Date.now()) {
  if (Platform.OS === 'web') return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const n of scheduled) if (n.identifier.startsWith(SUB_ID_PREFIX)) await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => undefined);
    const plan = subscriptionReminderPlan(subs, now);
    if (!plan.length || !(await notificationsAllowed())) return;
    await ensureChannels();
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_SUBSCRIPTIONS, { name: 'Subscription renewals', description: 'A heads-up a few days before an autopay or subscription is charged.', importance: Notifications.AndroidImportance.HIGH });
    }
    for (const r of plan) {
      await Notifications.scheduleNotificationAsync({
        identifier: r.id,
        content: { title: r.title, body: r.body, data: { screen: 'subscriptions' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: CHANNEL_SUBSCRIPTIONS },
      });
    }
  } catch { /* reminders are best effort */ }
}
