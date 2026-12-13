// Renewal reminder dates (see src/background/subscriptionPlan.ts). Run: npm run test:subs
import { subscriptionReminderPlan } from '../src/background/subscriptionPlan';
let pass = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : (fail++, console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want))); };
const sub = (o: any = {}) => ({ id: 'a', name: 'Netflix', amount: 649, status: 'ACTIVE', nextDue: '2026-12-20', remindDays: 3, paymentMethod: 'UPI', ...o });
const now = new Date(2026, 11, 10, 12, 0, 0).getTime();
const at = (o?: any) => subscriptionReminderPlan([sub(o)], now).map((r) => `${r.at.getFullYear()}-${r.at.getMonth() + 1}-${r.at.getDate()} ${r.at.getHours()}:00`);

eq('3 days before at 9 AM', at(), ['2026-12-17 9:00']);
eq('5 days before', at({ remindDays: 5 }), ['2026-12-15 9:00']);
eq('crosses a month end', at({ nextDue: '2027-01-02', remindDays: 5 }), ['2026-12-28 9:00']);
eq('already past is left out', at({ nextDue: '2026-12-12' }), []);
eq('off', at({ remindDays: 0 }), []);
eq('paused and cancelled', [...at({ status: 'PAUSED' }), ...at({ status: 'CANCELLED' })], []);
eq('no date', at({ nextDue: null }), []);
eq('bad date', at({ nextDue: 'soon' }), []);
eq('sorted soonest first', subscriptionReminderPlan([sub({ id: 'b', nextDue: '2026-12-30' }), sub({ id: 'c', nextDue: '2026-12-18' })], now).map((r) => r.id), ['sub-renew-c', 'sub-renew-b']);
eq('stays under the OS limit', subscriptionReminderPlan(Array.from({ length: 80 }, (_, i) => sub({ id: `s${i}`, nextDue: '2027-03-01' })), now).length, 50);
const r = subscriptionReminderPlan([sub()], now)[0];
eq('message', [r.title, r.body], ['Netflix renews in 3 days', '₹649 will be charged in 3 days (UPI autopay). Keep the balance ready, or cancel it now if you no longer need it.']);

console.log(fail ? `${fail} FAILED, ${pass} passed` : `all ${pass} passed`);
process.exit(fail ? 1 : 0);
