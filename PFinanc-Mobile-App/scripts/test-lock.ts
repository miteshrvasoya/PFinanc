// App-lock rules (see src/utils/lockSettings.ts). Run: npm run test:lock
import { DEFAULT_LOCK, parseLockSettings, shouldRelock } from '../src/utils/lockSettings';
let pass = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : (fail++, console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want))); };

const T = 1_000_000;
eq('locks at once with grace 0', shouldRelock({ enabled: true, graceSeconds: 0 }, T, T), true);
eq('stays open inside the grace time', shouldRelock({ enabled: true, graceSeconds: 60 }, T, T + 59_000), false);
eq('locks when the grace time is over', shouldRelock({ enabled: true, graceSeconds: 60 }, T, T + 60_000), true);
eq('never locks when the lock is off', shouldRelock({ enabled: false, graceSeconds: 0 }, T, T + 999_000), false);
eq('nothing to do if the app was never backgrounded', shouldRelock(DEFAULT_LOCK, null, T), false);

eq('default when nothing is saved', parseLockSettings(null), DEFAULT_LOCK);
eq('reads saved settings', parseLockSettings('{"enabled":false,"graceSeconds":300}'), { enabled: false, graceSeconds: 300 });
eq('ignores an odd grace value', parseLockSettings('{"enabled":true,"graceSeconds":7}'), DEFAULT_LOCK);
eq('survives garbage', parseLockSettings('not json'), DEFAULT_LOCK);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
