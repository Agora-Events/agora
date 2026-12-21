/**
 * useEditEventForm
 *
 * Issue #2029 — edit-published-event.
 *
 * A lightweight Zustand store that mirrors the shape of `useEventCreationForm`
 * but is seeded with an existing event's current values and tracks which
 * fields the organizer has actually changed so the success screen can
 * highlight them.
 *
 * The store is intentionally separate from the creation form so that editing
 * one event never clobbers a create-event draft the organizer may have in
 * progress in another tab.
 */
import { create } from 'zustand';
import type { TicketTier } from './useEventCreationForm';

// ─── Types ────────────────────────────────────────────────────────────────────

export type { TicketTier };

export interface EditEventFormState {
  eventId: string | null;

  // Step 1 – Basic Details
  title: string;
  description: string;
  category: string;
  eventDate: string; // "YYYY-MM-DD"
  eventTime: string; // "HH:MM"

  // Step 2 – Location
  locationType: 'physical' | 'virtual';
  venueName: string;
  venueAddress: string;
  virtualLink: string;

  // Cover image
  coverImageUri: string | null;
  coverImageUrl: string | null;

  // Wizard step (1 = basics, 2 = location, 3 = review-and-save)
  currentStep: number;

  // Fields changed relative to the values loaded on mount
  changedFields: Set<string>;

  // Saving state
  saveStatus: 'idle' | 'uploading' | 'saving' | 'done' | 'error';
  saveError: string | null;
}

interface EditEventFormActions {
  /** Seed the store with current event data fetched from the backend. */
  loadEvent(fields: Omit<EditEventFormState,
    'currentStep' | 'changedFields' | 'saveStatus' | 'saveError'
  >): void;

  setStep1(fields: Pick<EditEventFormState,
    'title' | 'description' | 'category' | 'eventDate' | 'eventTime'
  >): void;

  setStep2(fields: Pick<EditEventFormState,
    'locationType' | 'venueName' | 'venueAddress' | 'virtualLink'
  >): void;

  setCoverImageUri(uri: string | null): void;
  setCoverImageUrl(url: string | null): void;
  goToStep(step: number): void;

  setSaveStatus(status: EditEventFormState['saveStatus'], error?: string): void;
  resetEdit(): void;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

type EditableField = keyof Omit<EditEventFormState,
  'eventId' | 'currentStep' | 'changedFields' | 'saveStatus' | 'saveError'
>;

/** Fields whose original value is kept for change-tracking. */
const TRACKED_FIELDS: EditableField[] = [
  'title', 'description', 'category', 'eventDate', 'eventTime',
  'locationType', 'venueName', 'venueAddress', 'virtualLink',
  'coverImageUrl',
];

function computeChanged(
  original: Partial<EditEventFormState>,
  next: Partial<EditEventFormState>,
): Set<string> {
  const changed = new Set<string>();
  for (const key of TRACKED_FIELDS) {
    if (original[key] !== next[key]) changed.add(key);
  }
  return changed;
}

// ─── Initial State ────────────────────────────────────────────────────────────

const blank: EditEventFormState = {
  eventId: null,
  title: '',
  description: '',
  category: '',
  eventDate: '',
  eventTime: '',
  locationType: 'physical',
  venueName: '',
  venueAddress: '',
  virtualLink: '',
  coverImageUri: null,
  coverImageUrl: null,
  currentStep: 1,
  changedFields: new Set(),
  saveStatus: 'idle',
  saveError: null,
};

// ─── Store ────────────────────────────────────────────────────────────────────

export const useEditEventForm = create<EditEventFormState & EditEventFormActions>((set, get) => ({
  ...blank,

  loadEvent: (fields) => {
    set({
      ...fields,
      currentStep: 1,
      changedFields: new Set(),
      saveStatus: 'idle',
      saveError: null,
    });
  },

  setStep1: (fields) => {
    set((s) => {
      const next = { ...s, ...fields };
      return { ...next, changedFields: computeChanged(s, next) };
    });
  },

  setStep2: (fields) => {
    set((s) => {
      const next = { ...s, ...fields };
      return { ...next, changedFields: computeChanged(s, next) };
    });
  },

  setCoverImageUri: (uri) => set({ coverImageUri: uri }),

  setCoverImageUrl: (url) => {
    set((s) => {
      const next = { ...s, coverImageUrl: url };
      return { ...next, changedFields: computeChanged(s, next) };
    });
  },

  goToStep: (step) => set({ currentStep: step }),

  setSaveStatus: (status, error) =>
    set({ saveStatus: status, saveError: error ?? null }),

  resetEdit: () =>
    set({ ...blank, changedFields: new Set() }),
}));
