/**
 * Entry point for the Event Creation Wizard.
 *
 * Immediately redirects to Step 1. Placing an index file here lets
 * expo-router expose `/create-event` as a valid route while keeping
 * the actual wizard step files well-organised under the same directory.
 */
import { Redirect } from 'expo-router';
import { useEffect } from 'react';
import { useEventCreationForm } from '@/hooks/useEventCreationForm';
import { useEventDraft } from '@/hooks/useEventDraft';
import { useAuth } from '@/hooks/useAuth';

export default function CreateEventIndex() {
  const form = useEventCreationForm();
  const { isAuthenticated } = useAuth();
  const { discardDraft, hasExistingDraft } = useEventDraft();

  // Check if there's an existing draft when entering the wizard
  useEffect(() => {
    // Don't check for drafts if not authenticated
    if (!isAuthenticated) {
      return;
    }
    
    // If user navigates here directly, check if there's a draft
    // and show a dialog if they want to continue where they left off
    hasExistingDraft().then((hasDraft) => {
      if (hasDraft) {
        // TODO: Show a dialog asking if the user wants to continue with the draft
        // For now, we just let the draft hook load it automatically on the first form field change
      }
    });
  }, [isAuthenticated, hasExistingDraft]);

  // Clear draft when explicitly starting fresh
  const handleStartFresh = () => {
    discardDraft();
  };

  // Always start the wizard at step 1 (state resets on resetForm)
  if (form.currentStep !== 1) {
    form.goToStep(1);
  }
  
  // Don't render anything - just redirect
  return <Redirect href="/create-event/step-1-basics" />;
}
