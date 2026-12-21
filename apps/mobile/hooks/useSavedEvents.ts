import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth, useAuthStore } from '@/hooks/useAuth';
import {
  applyLocalSavedChange,
  DEFAULT_SAVED_EVENTS_STATE,
  legacyLikedStorageKey,
  loadSavedEventsState,
  persistSavedEventsState,
  reconcileSavedEvents,
  type SavedEventChange,
  type SavedEventsState,
} from '@/lib/savedEvents';
import {
  fetchSavedEventIds,
  saveSavedEvent,
  unsaveSavedEvent,
} from '@/services/savedEventsApi';

/**
 * Shared saved-events store (issue #1902). A module-level snapshot keeps the
 * event detail screen, the sync-on-login component and the offline queue in
 * agreement without introducing a second state library.
 */

let snapshot: SavedEventsState = { ...DEFAULT_SAVED_EVENTS_STATE };
let loadPromise: Promise<void> | null = null;
let syncing = false;
let syncQueued = false;
let syncError: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function setSnapshot(next: SavedEventsState, persist = true) {
  snapshot = next;
  emit();
  if (persist) {
    persistSavedEventsState(next).catch(() => {
      // Local in-memory state stays usable even when storage is unavailable.
    });
  }
}

export function ensureSavedEventsLoaded(): Promise<void> {
  if (!loadPromise) {
    loadPromise = loadSavedEventsState().then((loaded) => {
      snapshot = loaded;
      emit();
    });
  }
  return loadPromise;
}

export function getSavedEventsSnapshot(): SavedEventsState {
  return snapshot;
}

export function getSavedEventsSyncError(): string | null {
  return syncError;
}

export function subscribeSavedEvents(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Pushes pending local changes, then pulls the server's saved set. A failed
 * request leaves the local selection and pending entry intact and exposes the
 * error for the UI.
 */
export async function syncSavedEventsNow(token: string): Promise<void> {
  if (!token) return;
  if (syncing) {
    syncQueued = true;
    return;
  }
  await ensureSavedEventsLoaded();
  if (syncing) {
    syncQueued = true;
    return;
  }

  syncing = true;
  syncError = null;
  emit();

  try {
    const remoteIds = new Set(await fetchSavedEventIds(token));
    const failed: SavedEventChange[] = [];
    const pendingAtStart = [...snapshot.pending];
    let firstError: string | null = null;

    for (const change of pendingAtStart) {
      try {
        if (change.saved) await saveSavedEvent(token, change.eventId);
        else await unsaveSavedEvent(token, change.eventId);
        if (change.saved) remoteIds.add(change.eventId);
        else remoteIds.delete(change.eventId);
      } catch (error) {
        failed.push(change);
        if (!firstError) {
          firstError = error instanceof Error ? error.message : 'Could not sync saved events.';
        }
      }
    }

    const startedAt = new Map(pendingAtStart.map((change) => [change.eventId, change.updatedAt]));
    const remainingByEvent = new Map(failed.map((change) => [change.eventId, change]));
    for (const change of snapshot.pending) {
      if (startedAt.get(change.eventId) !== change.updatedAt) {
        remainingByEvent.set(change.eventId, change);
      }
    }
    const reconciled = reconcileSavedEvents(
      Array.from(remoteIds),
      Array.from(remainingByEvent.values()),
    );
    syncing = false;
    syncError = firstError;
    setSnapshot(reconciled);
  } catch (error) {
    syncing = false;
    syncError = error instanceof Error ? error.message : 'Could not sync saved events.';
    // Keep local ids and pending queue exactly as they were.
    emit();
  } finally {
    if (syncQueued) {
      syncQueued = false;
      void syncSavedEventsNow(token);
    }
  }
}

export async function setSavedEvent(
  eventId: string,
  saved: boolean,
  token?: string | null,
): Promise<void> {
  await ensureSavedEventsLoaded();
  const next = applyLocalSavedChange(snapshot, eventId, saved);
  setSnapshot(next);
  if (token) await syncSavedEventsNow(token);
}

export interface UseSavedEventResult {
  saved: boolean;
  loading: boolean;
  syncing: boolean;
  error: string | null;
  setSaved: (saved: boolean) => Promise<void>;
  toggle: () => Promise<void>;
}

export function useSavedEvent(eventId: string): UseSavedEventResult {
  const { token } = useAuth();
  const [state, setState] = useState<SavedEventsState>(snapshot);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(syncing);
  const [error, setError] = useState<string | null>(syncError);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (!active) return;
      setState(getSavedEventsSnapshot());
      setIsSyncing(syncing);
      setError(syncError);
    };
    const unsubscribe = subscribeSavedEvents(refresh);
    refresh();

    ensureSavedEventsLoaded()
      .then(async () => {
        if (!active) return;
        refresh();
        // Migrate the old per-event key into the synced collection once.
        const current = getSavedEventsSnapshot();
        if (
          !current.ids.includes(eventId) &&
          !current.pending.some((change) => change.eventId === eventId)
        ) {
          const legacy = await AsyncStorage.getItem(legacyLikedStorageKey(eventId)).catch(
            () => null,
          );
          if (legacy === 'true' && active) {
            await setSavedEvent(eventId, true, useAuthStore.getState().token);
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [eventId]);

  useEffect(() => {
    if (token) void syncSavedEventsNow(token);
  }, [token]);

  const setSaved = useCallback(
    async (nextSaved: boolean) => {
      await setSavedEvent(eventId, nextSaved, token);
    },
    [eventId, token],
  );

  const toggle = useCallback(async () => {
    await setSaved(!getSavedEventsSnapshot().ids.includes(eventId));
  }, [eventId, setSaved]);

  return {
    saved: state.ids.includes(eventId),
    loading,
    syncing: isSyncing,
    error,
    setSaved,
    toggle,
  };
}

/** Mounted once at the root so signing in triggers a cross-device sync. */
export function useSavedEventsSync(): void {
  const { token } = useAuth();
  useEffect(() => {
    if (token) void syncSavedEventsNow(token);
  }, [token]);
}
