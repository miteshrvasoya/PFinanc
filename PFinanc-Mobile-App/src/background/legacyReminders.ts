import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { ensureChannels, notificationsAllowed } from './notify';
import { ID_PREFIX, SwitchTimes, reminderPlan } from './legacyPlan';

/**
 * Reminders for the "if something happens to me" switch. They are local notifications set for future dates, so they work
 * with no server, and every check-in (including just opening the app) moves them forward. If the person stops using the
 * app, the reminders fire before the family is given access.
 */
export const CHANNEL_SAFETY = 'safety';

/** Replaces the scheduled reminders with the current plan. Safe to call whenever the switch changes or the app opens. */
export async function syncLegacyReminders(sw: SwitchTimes | null | undefined, now = Date.now()) {
  if (Platform.OS === 'web') return;
  try {
    for (const n of [1, 2, 3]) await Notifications.cancelScheduledNotificationAsync(`${ID_PREFIX}${n}`).catch(() => undefined);
    const plan = reminderPlan(sw, now);
    if (!plan.length || !(await notificationsAllowed())) return;
    await ensureChannels();
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_SAFETY, { name: 'Family safety check-in', description: 'Reminders to confirm you are fine, so your family asset map stays private.', importance: Notifications.AndroidImportance.HIGH });
    }
    for (const r of plan) {
      await Notifications.scheduleNotificationAsync({
        identifier: r.id,
        content: { title: r.title, body: r.body, data: { screen: 'legacy' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: CHANNEL_SAFETY },
      });
    }
  } catch { /* reminders are best effort */ }
}
