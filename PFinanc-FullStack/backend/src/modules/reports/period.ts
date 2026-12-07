/** Report periods in India time: weeks run Monday to Sunday, months are calendar months. Pure, so it is unit tested. */

export type ReportKind = 'WEEKLY' | 'MONTHLY';

export interface Period {
  kind: ReportKind;
  start: string;            // YYYY-MM-DD inclusive
  end: string;              // YYYY-MM-DD inclusive
  days: number;
  label: string;            // "1 to 7 Dec 2026" / "November 2026"
  prevStart: string;
  prevEnd: string;
  /** True while the period has not finished yet (the report is then live and not stored). */
  inProgress: boolean;
  /** Days of the period that have passed (equals `days` once complete). */
  elapsedDays: number;
}

export const istToday = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const ms = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => ymd(ms(s) + n * 86_400_000);
const daysIn = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86_400_000) + 1;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = (m: number) => MONTHS[m].slice(0, 3);

/** offset 0 = the current week/month (in progress), 1 = the last complete one, 2 = the one before, and so on. */
export function periodFor(kind: ReportKind, offset: number, today: string = istToday()): Period {
  const off = Math.max(0, Math.min(60, Math.floor(offset)));
  let start: string, end: string, prevStart: string, prevEnd: string, label: string;
  if (kind === 'WEEKLY') {
    const dow = new Date(ms(today)).getUTCDay();                  // 0 = Sunday
    const monday = addDays(today, -((dow + 6) % 7));
    start = addDays(monday, -7 * off);
    end = addDays(start, 6);
    prevStart = addDays(start, -7);
    prevEnd = addDays(start, -1);
    const s = new Date(ms(start)), e = new Date(ms(end));
    label = s.getUTCMonth() === e.getUTCMonth()
      ? `${s.getUTCDate()} to ${e.getUTCDate()} ${short(e.getUTCMonth())} ${e.getUTCFullYear()}`
      : `${s.getUTCDate()} ${short(s.getUTCMonth())} to ${e.getUTCDate()} ${short(e.getUTCMonth())} ${e.getUTCFullYear()}`;
  } else {
    const t = new Date(ms(today));
    const first = Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - off, 1);
    const f = new Date(first);
    start = ymd(first);
    end = ymd(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0));
    prevStart = ymd(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() - 1, 1));
    prevEnd = ymd(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 0));
    label = `${MONTHS[f.getUTCMonth()]} ${f.getUTCFullYear()}`;
  }
  const inProgress = today <= end;
  const days = daysIn(start, end);
  return { kind, start, end, days, label, prevStart, prevEnd, inProgress, elapsedDays: inProgress ? Math.max(1, daysIn(start, today)) : days };
}
