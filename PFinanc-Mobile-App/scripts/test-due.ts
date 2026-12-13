// Due-date reminder plan (see src/background/duePlan.ts). Run: npm run test:due
import { dueReminderPlan } from '../src/background/duePlan';
let pass = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : (fail++, console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want))); };
const item = (o: any = {}) => ({ id: 'p1', kind: 'INSURANCE', title: 'LIC premium', amount: 5000, direction: 'OUT', date: '2026-12-20', remindDays: 7, ...o });
const now = new Date(2026, 11, 10, 12, 0, 0).getTime();
const at = (o?: any) => dueReminderPlan([item(o)], now).map((r) => `${r.at.getFullYear()}-${r.at.getMonth() + 1}-${r.at.getDate()} ${r.at.getHours()}:00`);

eq('7 days before at 9 AM', at(), ['2026-12-13 9:00']);
eq('past is left out', at({ date: '2026-12-14' }), []);
eq('off', at({ remindDays: 0 }), []);
eq('subscriptions are skipped', at({ kind: 'SUBSCRIPTION' }), []);
eq('bad date', at({ date: 'soon' }), []);
eq('crosses a year end', at({ date: '2027-01-03', remindDays: 5 }), ['2026-12-29 9:00']);
eq('sorted', dueReminderPlan([item({ id: 'b', date: '2026-12-30' }), item({ id: 'a', date: '2026-12-22' })], now).map((r) => r.id), ['due-INSURANCE-a-2026-12-22', 'due-INSURANCE-b-2026-12-30']);
eq('limit', dueReminderPlan(Array.from({ length: 70 }, (_, i) => item({ id: `x${i}`, date: '2027-03-01' })), now).length, 40);
const r = dueReminderPlan([item({ kind: 'FD', title: 'SBI FD matures', direction: 'IN', amount: 105000, remindDays: 3, date: '2026-12-20' })], now)[0];
eq('incoming message', [r.title, r.body], ['SBI FD matures arrives in 3 days', '₹1,05,000 expected.']);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
