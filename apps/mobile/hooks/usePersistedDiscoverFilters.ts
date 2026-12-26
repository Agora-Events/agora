/**
 * usePersistedDiscoverFilters — Issue #1921
 *
 * Persists non-sensitive discovery filter and sort selections to AsyncStorage
 * so they survive navigating away and app restarts.
 *
 * Rules enforced here:
 *   - Search terms (query) are never persisted — they are session-only.
 *   - Only values whose keys belong to PERSISTABLE_KEYS are written.
 *   - On load, any stored value that does not match the allowed-value sets is
 *     silently discarded rather than propagated, so stale or unknown values
 *     never reach the filter logic.
 *   - A reset() action restores defaults and removes the stored entry.
 *   - Nothing here talks to a server account; it is strictly local.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DiscoverFilters } from '../lib/discoverFilters';

const STORAGE_KEY = 'agora.discover.filters.v1';

export const SORT_OPTIONS = ['date_asc', 'date_desc', 'price_asc', 'price_desc'] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

export interface PersistedDiscoverState {
  /** Subset of DiscoverFilters that is safe to persist (no query). */
  filters: Omit<DiscoverFilters, 'query'>;
  sort: SortOption;
}

const DEFAULT_STATE: PersistedDiscoverState = {
  filters: {},
  sort: 'date_asc',
};

/** Keys from PersistedDiscoverState.filters that may be written to storage. */
const PERSISTABLE_FILTER_KEYS: Array<keyof PersistedDiscoverState['filters']> = [
  'category',
  'dateFrom',
  'dateTo',
  'freeOnly',
  'minPrice',
  'maxPrice',
];

function sanitize(raw: unknown): PersistedDiscoverState {
  if (!raw || typeof raw !== 'object') return DEFAULT_STATE;
  const obj = raw as Record<string, unknown>;
  const rawFilters =
    obj.filters && typeof obj.filters === 'object'
      ? (obj.filters as Record<string, unknown>)
      : {};

  const filters: PersistedDiscoverState['filters'] = {};
  for (const key of PERSISTABLE_FILTER_KEYS) {
    const val = rawFilters[key];
    if (key === 'freeOnly') {
      if (typeof val === 'boolean') filters.freeOnly = val;
    } else if (key === 'minPrice' || key === 'maxPrice') {
      if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
        filters[key] = val;
      }
    } else if (typeof val === 'string' && val.length > 0) {
      filters[key] = val;
    }
  }

  const sort = SORT_OPTIONS.includes(obj.sort as SortOption)
    ? (obj.sort as SortOption)
    : DEFAULT_STATE.sort;

  return { filters, sort };
}

export interface UsePersistedDiscoverFiltersResult {
  /** Persisted filter state merged with any live session-only fields. */
  state: PersistedDiscoverState;
  /** Update one or more filter fields. Query is stripped before persisting. */
  setFilters: (patch: Partial<PersistedDiscoverState['filters']>) => void;
  setSort: (sort: SortOption) => void;
  /** Clears all persisted filter and sort preferences and resets to defaults. */
  reset: () => void;
  /** True while the initial load from storage is in-flight. */
  isRestoring: boolean;
}

export function usePersistedDiscoverFilters(): UsePersistedDiscoverFiltersResult {
  const [state, setState] = useState<PersistedDiscoverState>(DEFAULT_STATE);
  const [isRestoring, setRestoring] = useState(true);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Restore on mount
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw: string | null) => {
        if (!mounted.current) return;
        if (raw) {
          try {
            setState(sanitize(JSON.parse(raw)));
          } catch {
            // Corrupt stored data — start fresh
          }
        }
      })
      .catch(() => { /* storage unavailable — start fresh */ })
      .finally(() => {
        if (mounted.current) setRestoring(false);
      });
  }, []);

  const persist = useCallback((next: PersistedDiscoverState) => {
    // Strip query from filters before writing (query is never persisted)
    const { query: _q, ...safeFilters } = next.filters as typeof next.filters & { query?: string };
    const toStore: PersistedDiscoverState = { ...next, filters: safeFilters };
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(toStore)).catch(() => {
      // Best-effort; in-memory state is still correct
    });
  }, []);

  const setFilters = useCallback(
    (patch: Partial<PersistedDiscoverState['filters']>) => {
      setState((prev) => {
        const next: PersistedDiscoverState = {
          ...prev,
          filters: { ...prev.filters, ...patch },
        };
        persist(next);
        return next;
      });
    },
    [persist]
  );

  const setSort = useCallback(
    (sort: SortOption) => {
      setState((prev) => {
        const next = { ...prev, sort };
        persist(next);
        return next;
      });
    },
    [persist]
  );

  const reset = useCallback(() => {
    setState(DEFAULT_STATE);
    AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
  }, []);

  return { state, setFilters, setSort, reset, isRestoring };
}
