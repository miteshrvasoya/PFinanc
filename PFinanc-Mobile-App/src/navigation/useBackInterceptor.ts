import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

/**
 * Lets a screen with its own sub-view (a detail page, a form, a settings pane) take the Android back button while that
 * sub-view is open, so back steps out of it instead of leaving the whole screen. React Native asks the most recently
 * registered listener first, and the app's own handler is registered once at start, so this one always runs first.
 */
export function useBackInterceptor(enabled: boolean, onBack: () => void): void {
  const handler = useRef(onBack);
  handler.current = onBack;
  useEffect(() => {
    if (!enabled) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { handler.current(); return true; });
    return () => sub.remove();
  }, [enabled]);
}
