/** Decisions behind the "hide balances" setting, kept free of React Native so they can be tested. */

export type Reveal = 'ok' | 'failed' | 'unavailable';

/** Turn the biometric library's result into a decision. */
export function interpretAuth(result: { success: boolean; error?: string }): Reveal {
  if (result.success) return 'ok';
  const e = String(result.error || '');
  // No fingerprint, face or screen lock exists on this phone: there is nothing to verify against.
  if (['not_enrolled', 'not_available', 'passcode_not_set', 'no_hardware'].includes(e)) return 'unavailable';
  return 'failed'; // cancelled, wrong finger, too many tries, locked out ...
}

export type EyeAction = 'reveal' | 'rehide' | 'enable_hiding';

/**
 * What tapping the eye does.
 *  - hiding is on and balances are hidden: ask for the fingerprint, then show them;
 *  - hiding is on and they are showing: hide them again (the setting stays on);
 *  - hiding is off: turn hiding on (hiding never needs a fingerprint, showing always does).
 */
export function eyeAction(hideSetting: boolean, revealed: boolean): EyeAction {
  if (!hideSetting) return 'enable_hiding';
  return revealed ? 'rehide' : 'reveal';
}

/** Balances stay visible for this long after a successful scan (milliseconds), unless the app goes to the background first. */
export const REVEAL_MS = 2 * 60 * 1000;

export const effectiveHidden = (hideSetting: boolean, revealed: boolean) => hideSetting && !revealed;
