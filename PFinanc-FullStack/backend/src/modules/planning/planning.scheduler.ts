import cron, { ScheduledTask } from 'node-cron';
import { QueryHelper } from '../../database/queryHelper.js';
import { CalendarService } from './calendar.service.js';

/** Every morning at 09:10 IST, files due reminders (insurance premiums, EMIs, rent, card bills, FD maturities) for every member. */
export class PlanningScheduler {
  private static tasks: ScheduledTask[] = [];
  static start() {
    if (this.tasks.length || process.env.PLANNING_SCHEDULER === 'false') return;
    this.tasks.push(cron.schedule('10 9 * * *', () => this.runAll(), { timezone: 'Asia/Kolkata' }));
    console.log('[planning] Due-date reminder job started (daily 09:10 IST).');
  }
  static stop() { this.tasks.forEach((t) => t.stop()); this.tasks = []; }
  static async runAll() {
    const members = await QueryHelper.query<{ household_id: string; user_id: string; role: string }>(`SELECT household_id, user_id, role FROM household_members WHERE status = 'ACTIVE'`);
    for (const m of members) {
      try { await CalendarService.fileReminders(m.household_id, m.user_id, m.role); }
      catch (e) { console.warn('[planning] reminder check failed:', (e as Error).message); }
    }
  }
}
