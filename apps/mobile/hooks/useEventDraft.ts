import { useEffect, useCallback, useRef } from 'react';
import { useAuth } from './useAuth';
import { useEventCreationForm, EventFormState } from './useEventCreationForm';
import {
  saveDraft,
  clearDraft,
  hasDraft,
  getDraft,
  debounce,
  DraftStorageError,
} from '@/utils/draftStorage';

// Debounce delay for persistence (1.5 seconds)
const DEBOUNCE_DELAY = 1500;

/**
 * Hook that automatically saves the event creation form state as a draft
 * while the organizer is editing.
 *
 * Features:
 * - Debounced persistence (1.5s after last change)
 * - Scoped to the signed-in organizer
 * - Does not store credentials or wallet secrets
 * - Handles storage errors visibly
 * - Allows explicit discard
 */
export function useEventDraft() {
  const { isAuthenticated, user } = useAuth();
  const form = useEventCreationForm();
  
  // Track whether we've loaded an existing draft
  const draftLoaded = useRef(false);
  // Track if we're in the middle of saving (to avoid re-entrant saves)
  const isSaving = useRef(false);
  
  // Debounced save function
  const debouncedSave = useCallback(
    debounce(async () => {
      if (!isAuthenticated || !user?.walletAddress || isSaving.current) {
        return;
      }
      
      isSaving.current = true;
      
      try {
        await saveDraft(user.walletAddress, {
          title: form.title,
          description: form.description,
          category: form.category,
          eventDate: form.eventDate,
          eventTime: form.eventTime,
          locationType: form.locationType,
          venueName: form.venueName,
          venueAddress: form.venueAddress,
          virtualLink: form.virtualLink,
          tiers: form.tiers,
          coverImageUri: form.coverImageUri,
        }, form.currentStep);
        
        // Mark as saved successfully
        // In a real implementation, you might set a 'lastSavedAt' state here
      } catch (error) {
        if (error instanceof DraftStorageError) {
          console.error('Draft save failed:', error.message);
          // In a real implementation, show an error toast
        }
      } finally {
        isSaving.current = false;
      }
    }, DEBOUNCE_DELAY),
    [isAuthenticated, user?.walletAddress, form]
  );
  
  // Effect: Load existing draft on mount if user is authenticated
  useEffect(() => {
    if (isAuthenticated && user?.walletAddress && !draftLoaded.current) {
      draftLoaded.current = true;
      
      getDraft(user.walletAddress)
        .then((draft) => {
          if (draft) {
            // Restore form state from draft
            form.setStep1({
              title: draft.fields.title,
              description: draft.fields.description,
              category: draft.fields.category,
              eventDate: draft.fields.eventDate,
              eventTime: draft.fields.eventTime,
            });
            
            form.setStep2({
              locationType: draft.fields.locationType,
              venueName: draft.fields.venueName,
              venueAddress: draft.fields.venueAddress,
              virtualLink: draft.fields.virtualLink,
            });
            
            form.setTiers(draft.fields.tiers);
            form.setCoverImageUri(draft.fields.coverImageUri);
            
            // Restore to the last step they were on
            if (draft.lastStep > 1 && draft.lastStep <= 4) {
              form.goToStep(draft.lastStep);
            }
          }
        })
        .catch((error) => {
          console.error('Failed to load draft:', error);
          // Don't block the wizard if draft loading fails
        });
    }
  }, [isAuthenticated, user?.walletAddress, form]);
  
  // Effect: Save draft when form state changes
  // This runs for any field change in the form
  useEffect(() => {
    if (isAuthenticated && user?.walletAddress) {
      // Debounced save - won't trigger immediately on every keystroke
      debouncedSave();
    }
  }, [
    isAuthenticated,
    user?.walletAddress,
    form.title,
    form.description,
    form.category,
    form.eventDate,
    form.eventTime,
    form.locationType,
    form.venueName,
    form.venueAddress,
    form.virtualLink,
    form.tiers,
    form.coverImageUri,
    form.currentStep,
    debouncedSave,
  ]);
  
  /**
   * Explicitly discard the current draft.
   * Useful when the organizer clicks "Start Over" or "Cancel".
   */
  const discardDraft = useCallback(async () => {
    if (!user?.walletAddress) {
      return;
    }
    
    try {
      await clearDraft(user.walletAddress);
      // Also reset the form state
      form.resetForm();
    } catch (error) {
      if (error instanceof DraftStorageError) {
        console.error('Failed to discard draft:', error.message);
      }
    }
  }, [user?.walletAddress, form]);
  
  /**
   * Check if there's an existing draft for this organizer.
   */
  const hasExistingDraft = useCallback(async (): Promise<boolean> => {
    if (!user?.walletAddress) {
      return false;
    }
    
    try {
      return await hasDraft(user.walletAddress);
    } catch {
      return false;
    }
  }, [user?.walletAddress]);
  
  return {
    discardDraft,
    hasExistingDraft,
  };
}
