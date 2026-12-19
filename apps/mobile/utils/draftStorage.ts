import AsyncStorage from '@react-native-async-storage/async-storage';

// ─── Constants ────────────────────────────────────────────────────────────────

const DRAFT_PREFIX = 'event_draft:';
const DEBOUNCE_DELAY_MS = 1500; // 1.5 seconds

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Serializable representation of an event draft.
 * Contains only non-sensitive wizard fields.
 */
export interface EventDraft {
  organizerId: string;
  lastSavedAt: string; // ISO timestamp
  lastStep: number; // 1-4
  fields: {
    title: string;
    description: string;
    category: string;
    eventDate: string;
    eventTime: string;
    locationType: 'physical' | 'virtual';
    venueName: string;
    venueAddress: string;
    virtualLink: string;
    tiers: Array<{
      id: string;
      name: string;
      priceUsdc: string;
      quantity: string;
      saleStart: string;
      saleEnd: string;
    }>;
    coverImageUri: string | null;
  };
}

// ─── Storage Keys ─────────────────────────────────────────────────────────────

/**
 * Generate storage key for an event draft.
 * Scoped to the organizer ID to ensure drafts are user-specific.
 */
function getDraftKey(organizerId: string): string {
  return `${DRAFT_PREFIX}${organizerId}`;
}

// ─── Functions ────────────────────────────────────────────────────────────────

/**
 * Check if a draft exists for the given organizer.
 */
export async function hasDraft(organizerId: string): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(getDraftKey(organizerId));
    return value !== null;
  } catch {
    // Storage error - assume no draft to avoid blocking the user
    return false;
  }
}

/**
 * Retrieve the draft for the given organizer.
 * Returns null if no draft exists or if parsing fails.
 */
export async function getDraft(organizerId: string): Promise<EventDraft | null> {
  try {
    const value = await AsyncStorage.getItem(getDraftKey(organizerId));
    if (value === null) return null;
    
    const draft: EventDraft = JSON.parse(value);
    
    // Validate required fields exist
    if (!draft.organizerId || !draft.lastSavedAt || !draft.lastStep) {
      return null;
    }
    
    return draft;
  } catch {
    // Parse error - clear corrupted draft and return null
    await clearDraft(organizerId).catch(() => {});
    return null;
  }
}

/**
 * Save a draft for the given organizer.
 * Call this with debounced input changes.
 */
export async function saveDraft(organizerId: string, data: Partial<EventDraft['fields']>, lastStep: number): Promise<void> {
  try {
    const existing = await getDraft(organizerId);
    
    const draft: EventDraft = {
      organizerId,
      lastSavedAt: new Date().toISOString(),
      lastStep,
      fields: {
        // Merge with existing values for fields not provided
        title: data.title ?? existing?.fields.title ?? '',
        description: data.description ?? existing?.fields.description ?? '',
        category: data.category ?? existing?.fields.category ?? '',
        eventDate: data.eventDate ?? existing?.fields.eventDate ?? '',
        eventTime: data.eventTime ?? existing?.fields.eventTime ?? '',
        locationType: data.locationType ?? existing?.fields.locationType ?? 'physical',
        venueName: data.venueName ?? existing?.fields.venueName ?? '',
        venueAddress: data.venueAddress ?? existing?.fields.venueAddress ?? '',
        virtualLink: data.virtualLink ?? existing?.fields.virtualLink ?? '',
        tiers: data.tiers ?? existing?.fields.tiers ?? [],
        coverImageUri: data.coverImageUri ?? existing?.fields.coverImageUri ?? null,
      },
    };
    
    await AsyncStorage.setItem(getDraftKey(organizerId), JSON.stringify(draft));
  } catch (error) {
    // Log error but don't throw - saving should not break the wizard
    console.error('Failed to save draft:', error);
    throw new DraftStorageError('Failed to save draft. Please try again.');
  }
}

/**
 * Clear the draft for the given organizer.
 */
export async function clearDraft(organizerId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(getDraftKey(organizerId));
  } catch (error) {
    console.error('Failed to clear draft:', error);
    throw new DraftStorageError('Failed to clear draft. Please try again.');
  }
}

/**
 * Error class for draft storage operations.
 */
export class DraftStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DraftStorageError';
  }
}

/**
 * Debounce helper that returns a function that will only call the callback
 * after waitingTime milliseconds have passed since the last call.
 */
export function debounce<T extends (...args: any[]) => any>(
  callback: T,
  waitingTime: number
): (..args: Parameters<T>) => void {
  let timeoutId: NodeJS.Timeout | null = null;
  
  return (...args: Parameters<T>) => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    
    timeoutId = setTimeout(() => {
      callback(...args);
    }, waitingTime);
  };
}
