// Family-safety reminder dates (see src/background/legacyPlan.ts). Run: npm run test:legacy
import { reminderPlan } from '../src/background/legacyPlan';
let pass = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : (fail++, console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want))); };
const D = (s: string) => Date.parse(s);
const sw = { enabled: true, checkInDueAt: '2026-03-31T00:00:00Z', releaseAt: '2026-04-14T00:00:00Z' };
const ids = (now: string, x: any = sw) => reminderPlan(x, D(now)).map((r) => r.id.slice(-1) + '@' + r.at.toISOString().slice(0, 10));

eq('all three ahead', ids('2026-03-01T00:00:00Z'), ['1@2026-03-28', '2@2026-03-31', '3@2026-04-12']);
eq('first one passed', ids('2026-03-29T00:00:00Z'), ['2@2026-03-31', '3@2026-04-12']);
eq('only the last one left', ids('2026-04-01T00:00:00Z'), ['3@2026-04-12']);
eq('all passed (released)', ids('2026-04-13T00:00:00Z'), []);
eq('off', ids('2026-03-01T00:00:00Z', { ...sw, enabled: false }), []);
eq('missing', reminderPlan(null, 0), []);
eq('garbage dates', reminderPlan({ enabled: true, checkInDueAt: 'x', releaseAt: 'y' }, 0), []);
eq('message names the wait', reminderPlan(sw, D('2026-03-01T00:00:00Z'))[1].body.includes('14 days'), true);
eq('never schedules in the past or the next minute', reminderPlan(sw, D('2026-03-31T00:00:30Z')).map((r) => r.id.slice(-1)), ['3']);

console.log(fail ? `${fail} FAILED, ${pass} passed` : `all ${pass} passed`);
process.exit(fail ? 1 : 0);
