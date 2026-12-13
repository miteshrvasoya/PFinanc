import cron, { ScheduledTask } from 'node-cron';
import { QueryHelper } from '../../database/queryHelper.js';
import { SubscriptionsService } from './subscriptions.service.js';

/**
 * Every morning at 09:00 IST, looks at each member's subscriptions and files the renewal reminders that have come due
 * (3 or 5 days before, as each person chose). Opening the Subscriptions list does the same, so on hosting without a
 * long-running server the reminders still appear as soon as the app is opened.
 */
export class SubscriptionsScheduler {
  private static tasks: ScheduledTask[] = [];

  static start() {
    if (this.tasks.length || process.env.SUBSCRIPTIONS_SCHEDULER === 'false') return;
    this.tasks.push(cron.schedule('0 9 * * *', () => this.runAll(), { timezone: 'Asia/Kolkata' }));
    console.log('[subscriptions] Reminder job started (daily 09:00 IST).');
  }

  static stop() { this.tasks.forEach((t) => t.stop()); this.tasks = []; }

  static async runAll() {
    const people = await QueryHelper.query<{ household_id: string; user_id: string }>(
      `SELECT DISTINCT household_id, user_id FROM subscriptions WHERE status = 'ACTIVE' AND remind_days > 0`);
    for (const p of people) {
      try { await SubscriptionsService.overview(p.household_id, p.user_id); }
      catch (e) { console.warn('[subscriptions] reminder check failed:', (e as Error).message); }
    }
  }
}
