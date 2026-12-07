/**
 * Navigation history for the app's state-based router (a bottom tab plus an optional full-screen page).
 * Pure functions, so every back-button rule can be tested without a device.
 *
 * Rules:
 *  - Opening a full-screen page, or following an in-app link to a tab, remembers where you were.
 *  - Tapping a bottom-nav tab starts that tab fresh (history cleared).
 *  - Back returns to the previous place. With nowhere to return to: a page goes to its tab, any other tab goes to
 *    Home, and Home is the root, where the caller asks "press back again to exit".
 */

export type Tab = 'home' | 'history' | 'portfolio' | 'more';
export const TABS: Tab[] = ['home', 'history', 'portfolio', 'more'];
export const isTab = (v: string): v is Tab => (TABS as string[]).includes(v);

export interface Loc { tab: Tab; screen: string }   // screen 'none' means the tab's own page
export interface NavState { current: Loc; stack: Loc[] }

export const ROOT: Loc = { tab: 'home', screen: 'none' };
export const initialNav: NavState = { current: ROOT, stack: [] };
const MAX_STACK = 40;

const same = (a: Loc, b: Loc) => a.tab === b.tab && a.screen === b.screen;
const remember = (state: NavState): Loc[] => {
  const last = state.stack[state.stack.length - 1];
  if (last && same(last, state.current)) return state.stack;
  const next = [...state.stack, state.current];
  return next.length > MAX_STACK ? next.slice(next.length - MAX_STACK) : next;
};

/** Open a full-screen page. `replace` swaps the current page instead of stacking it (for steps of a flow). */
export function openScreen(state: NavState, screen: string, opts: { replace?: boolean } = {}): NavState {
  const target: Loc = { tab: state.current.tab, screen };
  if (same(target, state.current)) return state;
  return { current: target, stack: opts.replace ? state.stack : remember(state) };
}

/** An in-app link to a tab (for example "See all" on Home): back returns to where the link was. */
export function linkToTab(state: NavState, tab: Tab): NavState {
  const target: Loc = { tab, screen: 'none' };
  if (same(target, state.current)) return state;
  return { current: target, stack: remember(state) };
}

/** Bottom-nav tap: a fresh start on that tab. */
export function selectTab(_state: NavState, tab: Tab): NavState {
  return { current: { tab, screen: 'none' }, stack: [] };
}

export type BackResult = { state: NavState; atRoot: false } | { state: NavState; atRoot: true };

export function goBack(state: NavState): BackResult {
  const stack = state.stack;
  if (stack.length > 0) return { state: { current: stack[stack.length - 1], stack: stack.slice(0, -1) }, atRoot: false };
  if (state.current.screen !== 'none') return { state: { current: { tab: state.current.tab, screen: 'none' }, stack: [] }, atRoot: false };
  if (state.current.tab !== 'home') return { state: initialNav, atRoot: false };
  return { state, atRoot: true };
}

/** Leave a multi-step flow (such as vault setup) for good: forget its earlier steps so back skips them. */
export function dropFlow(state: NavState, prefix: string): NavState {
  return { current: state.current, stack: state.stack.filter((l) => !l.screen.startsWith(prefix)) };
}
