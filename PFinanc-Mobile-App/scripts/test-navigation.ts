// Back-button rules (see src/navigation/navHistory.ts). Run: npm run test:nav
import { initialNav, openScreen, linkToTab, selectTab, goBack, dropFlow, NavState } from '../src/navigation/navHistory';
let pass = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : (fail++, console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want))); };
const at = (s: NavState) => `${s.current.tab}/${s.current.screen}`;
const back = (s: NavState) => goBack(s);

// 1. page chain returns step by step, then root
let s = initialNav;
s = openScreen(s, 'notifications'); s = openScreen(s, 'advisor'); s = openScreen(s, 'mcp');
eq('chain top', at(s), 'home/mcp');
let r = back(s); eq('back to advisor', at(r.state), 'home/advisor'); eq('not root', r.atRoot, false);
r = back(r.state); eq('back to notifications', at(r.state), 'home/notifications');
r = back(r.state); eq('back to home page', at(r.state), 'home/none');
r = back(r.state); eq('root', r.atRoot, true); eq('root stays', at(r.state), 'home/none');

// 2. a tab tap starts fresh; back from another tab goes to Home, never straight out
s = openScreen(initialNav, 'insights'); s = selectTab(s, 'portfolio');
eq('tab tap clears history', s.stack.length, 0);
r = back(s); eq('portfolio -> home', at(r.state), 'home/none'); eq('not an exit', r.atRoot, false);
r = back(r.state); eq('home is root', r.atRoot, true);

// 3. page opened from a non-home tab returns to that tab (not Home)
s = selectTab(initialNav, 'more'); s = openScreen(s, 'metals');
eq('page keeps its tab', at(s), 'more/metals');
r = back(s); eq('metals -> more', at(r.state), 'more/none');
r = back(r.state); eq('more -> home', at(r.state), 'home/none');

// 4. in-app link to a tab returns to the link's source
s = linkToTab(initialNav, 'history'); eq('link goes', at(s), 'history/none');
r = back(s); eq('link back', at(r.state), 'home/none');

// 5. page -> link to tab -> back returns to the page
s = openScreen(initialNav, 'notifications'); s = linkToTab(s, 'history');
r = back(s); eq('back to the page that linked', at(r.state), 'home/notifications');

// 6. opening the same screen twice does not double the history
s = openScreen(initialNav, 'budgets'); s = openScreen(s, 'budgets');
eq('no duplicate', s.stack.length, 1);

// 7. a page with no history (e.g. deep link) goes to its tab
const deep: NavState = { current: { tab: 'more', screen: 'security' }, stack: [] };
eq('deep page -> tab', at(back(deep).state), 'more/none');

// 8. replace swaps a step of a flow instead of stacking it
s = openScreen(initialNav, 'vaultIntro'); s = openScreen(s, 'vaultSecuritySetup'); s = openScreen(s, 'vaultReady', { replace: true });
eq('replace keeps stack', s.stack.map((l) => l.screen), ['none', 'vaultIntro']);
s = dropFlow(openScreen(s, 'vaultOverview', { replace: true }), 'vault');
eq('flow forgotten', s.stack.map((l) => l.screen), ['none']);
r = back(s); eq('overview back leaves the flow', at(r.state), 'home/none');

// 9. history is capped
s = initialNav; for (let i = 0; i < 200; i++) s = openScreen(s, `p${i}`);
eq('capped', s.stack.length, 40);
let n = 0; r = back(s); while (!r.atRoot && n++ < 500) r = back(r.state);
eq('always reaches root', r.atRoot, true);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
