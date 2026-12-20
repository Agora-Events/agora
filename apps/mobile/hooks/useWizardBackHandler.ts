import { useCallback, useRef } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect } from 'expo-router';

/**
 * Maps a 1-based wizard step number to its expo-router route path.
 */
export const WIZARD_STEP_ROUTES = {
  1: '/create-event/step-1-basics',
  2: '/create-event/step-2-location',
  3: '/create-event/step-3-tickets',
  4: '/create-event/step-4-review',
} as const;

export type WizardStepNumber = keyof typeof WIZARD_STEP_ROUTES;

export function getWizardStepRoute(step: number): (typeof WIZARD_STEP_ROUTES)[WizardStepNumber] {
  if (step === 2) return WIZARD_STEP_ROUTES[2];
  if (step === 3) return WIZARD_STEP_ROUTES[3];
  if (step === 4) return WIZARD_STEP_ROUTES[4];
  return WIZARD_STEP_ROUTES[1];
}

/**
 * Intercepts Android hardware back presses while the wizard screen is focused
 * and delegates to `onBack`. Returns `true` to prevent default stack pop so
 * the caller can persist draft state, navigate to the previous wizard step,
 * or confirm exit from Step 1.
 */
export function useWizardBackHandler(onBack: () => boolean | void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        const handled = onBackRef.current();
        return handled !== false;
      });
      return () => subscription.remove();
    }, [])
  );
}
