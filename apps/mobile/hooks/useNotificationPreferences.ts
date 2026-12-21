import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  loadNotificationPreferences,
  saveNotificationPreferences,
  type NotificationPreferenceKey,
  type NotificationPreferences,
} from '@/lib/notificationPreferences';

/** Keeps every mounted hook instance in sync when settings change. */
const listeners = new Set<(preferences: NotificationPreferences) => void>();

export interface UseNotificationPreferencesResult {
  preferences: NotificationPreferences;
  setPreference: (key: NotificationPreferenceKey, enabled: boolean) => Promise<void>;
  loading: boolean;
  error: string | null;
}

export function useNotificationPreferences(): UseNotificationPreferencesResult {
  const [preferences, setPreferencesState] = useState<NotificationPreferences>({
    ...DEFAULT_NOTIFICATION_PREFERENCES,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let changedBeforeLoad = false;

    const listener = (next: NotificationPreferences) => {
      changedBeforeLoad = true;
      setPreferencesState(next);
    };
    listeners.add(listener);

    loadNotificationPreferences()
      .then((stored) => {
        if (!active) return;
        if (!changedBeforeLoad) setPreferencesState(stored);
      })
      .catch(() => {
        if (active) setError('Could not load notification preferences.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      listeners.delete(listener);
    };
  }, []);

  const setPreference = useCallback(
    async (key: NotificationPreferenceKey, enabled: boolean) => {
      const next = { ...preferences, [key]: enabled };
      setPreferencesState(next);
      setError(null);
      listeners.forEach((listener) => listener(next));
      try {
        await saveNotificationPreferences(next);
      } catch {
        // Keep the optimistic in-memory choice; surface the persistence
        // failure instead of silently reverting a toggle.
        setError('Could not save notification preferences on this device.');
      }
    },
    [preferences],
  );

  return { preferences, setPreference, loading, error };
}
