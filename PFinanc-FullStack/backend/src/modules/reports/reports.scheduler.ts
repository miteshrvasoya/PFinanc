import cron, { ScheduledTask } from 'node-cron';
import { QueryHelper } from '../../database/queryHelper.js';
import { ReportsService } from './reports.service.js';

/**
 * Weekly report on Monday 08:00 IST and monthly report on the 1st at 08:30 IST (both just call ensureLatest, which only
 * ever creates what is missing). Needs a long-running backend; on serverless hosting the phone's background check or
 * opening the Reports screen creates the report instead.
 */
export class ReportsScheduler {
  private static tasks: ScheduledTask[] = [];

  static start() {
    if (this.tasks.length || process.env.REPORTS_SCHEDULER === 'false') return;
    const tz = { timezone: 'Asia/Kolkata' };
    this.tasks.push(cron.schedule('0 8 * * 1', () => this.runAll(), tz));
    this.tasks.push(cron.schedule('30 8 1 * *', () => this.runAll(), tz));
    console.log('[reports] Scheduler started (weekly Monday 08:00 IST, monthly on the 1st at 08:30 IST).');
  }

  static stop() { this.tasks.forEach((t) => t.stop()); this.tasks = []; }

  static async runAll() {
    const members = await QueryHelper.query<{ household_id: string; user_id: string }>(`SELECT household_id, user_id FROM household_members WHERE status = 'ACTIVE'`);
    for (const m of members) {
      try { await ReportsService.ensureLatest(m.household_id, m.user_id); }
      catch (e) { console.warn('[reports] could not create a report:', (e as Error).message); }
    }
  }
}
