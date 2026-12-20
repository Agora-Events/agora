import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

export const EVENT_DRAFT_STORAGE_KEY = 'agora.event.creation.draft';

// ─── Ticket Tier ─────────────────────────────────────────────────────────────

export interface TicketTier {
  id: string; // local uuid
  name: string;
  priceUsdc: string; // stored as decimal string, e.g. "10.00"
  quantity: string; // positive integer string
  saleStart: string; // ISO date string "YYYY-MM-DD"
  saleEnd: string; // ISO date string "YYYY-MM-DD"
}

// ─── Form State ───────────────────────────────────────────────────────────────

export interface EventFormState {
  // Step 1 – Basic Details
  title: string;
  description: string;
  category: string;
  eventDate: string; // ISO date "YYYY-MM-DD"
  eventTime: string; // "HH:MM"

  // Step 2 – Location
  locationType: 'physical' | 'virtual';
  venueName: string;
  venueAddress: string;
  virtualLink: string;

  // Step 3 – Ticket Tiers
  tiers: TicketTier[];

  // Step 4 – Cover image
  coverImageUri: string | null; // local file URI chosen from library
  coverImageUrl: string | null; // public URL returned by the backend after upload

  // Wizard navigation
  currentStep: number; // 1-4

  // Whether AsyncStorage draft state has been loaded
  hydrated: boolean;
}

// ─── Actions ──────────────────────────────────────────────────────────────────

interface EventFormActions {
  setStep1(fields: Pick<EventFormState, 'title' | 'description' | 'category' | 'eventDate' | 'eventTime'>): void;
  setStep2(fields: Pick<EventFormState, 'locationType' | 'venueName' | 'venueAddress' | 'virtualLink'>): void;
  setTiers(tiers: TicketTier[]): void;
  addTier(): void;
  removeTier(id: string): void;
  updateTier(id: string, patch: Partial<TicketTier>): void;
  setCoverImageUri(uri: string | null): void;
  setCoverImageUrl(url: string | null): void;
  goToStep(step: number): void;
  hydrateDraft(): Promise<void>;
  resetForm(): void;
}

// ─── Default Values ───────────────────────────────────────────────────────────

const defaultTier = (): TicketTier => ({
  id: Math.random().toString(36).slice(2),
  name: '',
  priceUsdc: '',
  quantity: '',
  saleStart: '',
  saleEnd: '',
});

const initialState: EventFormState = {
  title: '',
  description: '',
  category: '',
  eventDate: '',
  eventTime: '',
  locationType: 'physical',
  venueName: '',
  venueAddress: '',
  virtualLink: '',
  tiers: [defaultTier()],
  coverImageUri: null,
  coverImageUrl: null,
  currentStep: 1,
  hydrated: false,
};

type PersistedDraft = Omit<EventFormState, 'hydrated'>;

function extractPersistedDraft(state: EventFormState): PersistedDraft {
  return {
    title: state.title,
    description: state.description,
    category: state.category,
    eventDate: state.eventDate,
    eventTime: state.eventTime,
    locationType: state.locationType,
    venueName: state.venueName,
    venueAddress: state.venueAddress,
    virtualLink: state.virtualLink,
    tiers: state.tiers,
    coverImageUri: state.coverImageUri,
    coverImageUrl: state.coverImageUrl,
    currentStep: state.currentStep,
  };
}

function saveDraftToStorage(state: EventFormState): void {
  AsyncStorage.setItem(EVENT_DRAFT_STORAGE_KEY, JSON.stringify(extractPersistedDraft(state))).catch(
    () => {}
  );
}

export function hasDraftContent(
  state: Pick<
    EventFormState,
    | 'title'
    | 'description'
    | 'category'
    | 'eventDate'
    | 'eventTime'
    | 'venueName'
    | 'venueAddress'
    | 'virtualLink'
    | 'tiers'
    | 'coverImageUri'
  >
): boolean {
  if (
    state.title.trim() ||
    state.description.trim() ||
    state.category.trim() ||
    state.eventDate.trim() ||
    state.eventTime.trim() ||
    state.venueName.trim() ||
    state.venueAddress.trim() ||
    state.virtualLink.trim() ||
    state.coverImageUri
  ) {
    return true;
  }
  return state.tiers.some(
    (t) =>
      t.name.trim() ||
      t.priceUsdc.trim() ||
      t.quantity.trim() ||
      t.saleStart.trim() ||
      t.saleEnd.trim()
  );
}

// ─── Store ────────────────────────────────────────────────────────────────────

export const useEventCreationForm = create<EventFormState & EventFormActions>((set, get) => ({
  ...initialState,

  setStep1: (fields) =>
    set((s) => {
      const next = { ...s, ...fields, hydrated: true };
      saveDraftToStorage(next);
      return next;
    }),
  setStep2: (fields) =>
    set((s) => {
      const next = { ...s, ...fields, hydrated: true };
      saveDraftToStorage(next);
      return next;
    }),

  setTiers: (tiers) =>
    set((s) => {
      const next = { ...s, tiers, hydrated: true };
      saveDraftToStorage(next);
      return next;
    }),

  addTier: () =>
    set((s) => {
      const next = { ...s, tiers: [...s.tiers, defaultTier()], hydrated: true };
      saveDraftToStorage(next);
      return next;
    }),

  removeTier: (id) =>
    set((s) => {
      const next = { ...s, tiers: s.tiers.filter((t) => t.id !== id), hydrated: true };
      saveDraftToStorage(next);
      return next;
    }),

  updateTier: (id, patch) =>
    set((s) => {
      const next = {
        ...s,
        tiers: s.tiers.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        hydrated: true,
      };
      saveDraftToStorage(next);
      return next;
    }),

  setCoverImageUri: (uri) =>
    set((s) => {
      const next = { ...s, coverImageUri: uri, hydrated: true };
      saveDraftToStorage(next);
      return next;
    }),
  setCoverImageUrl: (url) =>
    set((s) => {
      const next = { ...s, coverImageUrl: url, hydrated: true };
      saveDraftToStorage(next);
      return next;
    }),

  goToStep: (step) => {
    const clamped = Math.min(4, Math.max(1, Math.trunc(step)));
    set((s) => {
      const next = { ...s, currentStep: clamped, hydrated: true };
      saveDraftToStorage(next);
      return next;
    });
  },

  hydrateDraft: async () => {
    if (get().hydrated) return;
    try {
      const raw = await AsyncStorage.getItem(EVENT_DRAFT_STORAGE_KEY);
      if (!raw) {
        set({ hydrated: true });
        return;
      }
      const parsed = JSON.parse(raw) as Partial<PersistedDraft>;
      const step =
        typeof parsed.currentStep === 'number' &&
        parsed.currentStep >= 1 &&
        parsed.currentStep <= 4
          ? Math.trunc(parsed.currentStep)
          : 1;
      set((s) => ({
        ...s,
        title: typeof parsed.title === 'string' ? parsed.title : s.title,
        description: typeof parsed.description === 'string' ? parsed.description : s.description,
        category: typeof parsed.category === 'string' ? parsed.category : s.category,
        eventDate: typeof parsed.eventDate === 'string' ? parsed.eventDate : s.eventDate,
        eventTime: typeof parsed.eventTime === 'string' ? parsed.eventTime : s.eventTime,
        locationType:
          parsed.locationType === 'physical' || parsed.locationType === 'virtual'
            ? parsed.locationType
            : s.locationType,
        venueName: typeof parsed.venueName === 'string' ? parsed.venueName : s.venueName,
        venueAddress: typeof parsed.venueAddress === 'string' ? parsed.venueAddress : s.venueAddress,
        virtualLink: typeof parsed.virtualLink === 'string' ? parsed.virtualLink : s.virtualLink,
        tiers:
          Array.isArray(parsed.tiers) && parsed.tiers.length > 0 ? parsed.tiers : s.tiers,
        coverImageUri:
          typeof parsed.coverImageUri === 'string' ? parsed.coverImageUri : null,
        coverImageUrl:
          typeof parsed.coverImageUrl === 'string' ? parsed.coverImageUrl : null,
        currentStep: step,
        hydrated: true,
      }));
    } catch {
      set({ hydrated: true });
    }
  },

  resetForm: () => {
    AsyncStorage.removeItem(EVENT_DRAFT_STORAGE_KEY).catch(() => {});
    set({ ...initialState, tiers: [defaultTier()], hydrated: true });
  },
}));
