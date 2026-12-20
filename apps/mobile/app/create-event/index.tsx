/**
 * Entry point for the Event Creation Wizard.
 *
 * Restores the organizer's in-progress draft and resumes at the saved wizard
 * step when re-entering the flow (defaults to Step 1 for a fresh draft).
 */
import React, { useEffect, useState } from 'react';
import { Redirect } from 'expo-router';
import { useEventCreationForm } from '@/hooks/useEventCreationForm';
import { getWizardStepRoute } from '@/hooks/useWizardBackHandler';

export default function CreateEventIndex() {
  const currentStep = useEventCreationForm((s) => s.currentStep);
  const hydrateDraft = useEventCreationForm((s) => s.hydrateDraft);
  const hydrated = useEventCreationForm((s) => s.hydrated);
  const [ready, setReady] = useState(hydrated);

  useEffect(() => {
    if (hydrated) {
      setReady(true);
      return;
    }
    let active = true;
    hydrateDraft()
      .catch(() => {})
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, [hydrated, hydrateDraft]);

  if (!ready) {
    return null;
  }

  return <Redirect href={getWizardStepRoute(currentStep)} />;
}
