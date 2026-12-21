import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Saved-event state, offline queue and reconciliation (issue #1902).
 *
 * Saves are always written locally first so signed-out and offline users keep
 * working. Every change is also recorded in a compact pending queue (latest
 * intent per event); when an authenticated session is available the queue is
 * pushed to the API and the server's saved set is pulled back, which is what
 * makes saves follow a user across devices.
 */

export const SAVED_EVENTS_STORAGE_KEY = '@agora/saved_events.v1';
export const legacyLikedStorageKey = (eventId: string) => `agora.event.liked.${eventId}`;

export interface SavedEventChange {
  eventId: string;
  saved: boolean;
  updatedAt: string;
}

export interface SavedEventsState {
  ids: string[];
  pending: SavedEventChange[];
  lastSyncedAt: string | null;
}

export const DEFAULT_SAVED_EVENTS_STATE: SavedEventsState = {
  ids: [],
  pending: [],
  lastSyncedAt: null,
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function sanitizeSavedEventsState(raw: unknown): SavedEventsState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SAVED_EVENTS_STATE };
  const obj = raw as Record<string, unknown>;

  const ids = Array.isArray(obj.ids)
    ? Array.from(new Set(obj.ids.filter(isNonEmptyString)))
    : [];

  const pendingByEvent = new Map<string, SavedEventChange>();
  if (Array.isArray(obj.pending)) {
    for (const item of obj.pending) {
      if (!item || typeof item !== 'object') continue;
      const change = item as Record<string, unknown>;
      if (!isNonEmptyString(change.eventId) || typeof change.saved !== 'boolean') continue;
      const updatedAt = isNonEmptyString(change.updatedAt)
        ? change.updatedAt
        : new Date(0).toISOString();
      const existing = pendingByEvent.get(change.eventId);
      if (!existing || existing.updatedAt <= updatedAt) {
        pendingByEvent.set(change.eventId, {
          eventId: change.eventId,
          saved: change.saved,
          updatedAt,
        });
      }
    }
  }

  return {
    ids,
    pending: Array.from(pendingByEvent.values()).sort((a, b) =>
      a.updatedAt.localeCompare(b.updatedAt),
    ),
    lastSyncedAt: isNonEmptyString(obj.lastSyncedAt) ? obj.lastSyncedAt : null,
  };
}

export async function loadSavedEventsState(): Promise<SavedEventsState> {
  try {
    const raw = await AsyncStorage.getItem(SAVED_EVENTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SAVED_EVENTS_STATE };
    return sanitizeSavedEventsState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SAVED_EVENTS_STATE };
  }
}

export async function persistSavedEventsState(state: SavedEventsState): Promise<void> {
  await AsyncStorage.setItem(SAVED_EVENTS_STORAGE_KEY, JSON.stringify(state));
}

/** Applies one user intent locally and compresses any older pending intent. */
export function applyLocalSavedChange(
  state: SavedEventsState,
  eventId: string,
  saved: boolean,
  updatedAt: string = new Date().toISOString(),
): SavedEventsState {
  const idSet = new Set(state.ids);
  if (saved) idSet.add(eventId);
  else idSet.delete(eventId);

  const pending = state.pending.filter((change) => change.eventId !== eventId);
  pending.push({ eventId, saved, updatedAt });

  return {
    ...state,
    ids: Array.from(idSet).sort(),
    pending,
  };
}

/**
 * Reconciles the remote saved set with changes that failed to push.
 *
 * Successful pending changes are already reflected in `remoteIds` by the
 * caller. Failed changes are re-applied on top so the user's local choice is
 * never lost when the network drops mid-sync.
 */
export function reconcileSavedEvents(
  remoteIds: string[],
  failedChanges: SavedEventChange[],
  syncedAt: string = new Date().toISOString(),
): SavedEventsState {
  const idSet = new Set(remoteIds);
  for (const change of failedChanges) {
    if (change.saved) idSet.add(change.eventId);
    else idSet.delete(change.eventId);
  }
  return {
    ids: Array.from(idSet).sort(),
    pending: [...failedChanges].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)),
    lastSyncedAt: syncedAt,
  };
}

/** Applies a successful change to a remote id set before the next reconcile. */
export function applyChangeToIdSet(ids: Iterable<string>, change: SavedEventChange): Set<string> {
  const next = new Set(ids);
  if (change.saved) next.add(change.eventId);
  else next.delete(change.eventId);
  return next;
}
