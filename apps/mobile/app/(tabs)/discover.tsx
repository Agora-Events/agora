/**
 * discover.tsx — Event discovery tab.
 *
 * Issue #1004: list and map render from the same filtered array.
 * Issue #1921: non-sensitive filter and sort selections are persisted locally
 *   via usePersistedDiscoverFilters and restored on return/restart. Search
 *   terms are never persisted. A "Reset filters" action clears stored prefs.
 * Issue #1903: accessible optional start/end date bounds.
 * Issue #1904: free-only and min/max ticket price filters.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput } from 'react-native';
import { useRouter } from 'expo-router';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { useEventCreationForm } from '@/hooks/useEventCreationForm';
import { useDiscoverEvents } from '@/hooks/useDiscoverEvents';
import {
  usePersistedDiscoverFilters,
  SORT_OPTIONS,
  type SortOption,
} from '@/hooks/usePersistedDiscoverFilters';
import type { DiscoverEvent } from '@/lib/discoverFilters';
import { validateDateRange } from '@/lib/dateRange';
import { validatePriceRange } from '@/lib/priceFilter';

// ── Category strip ────────────────────────────────────────────────────────────

const CATEGORIES = ['All', 'Music', 'Tech', 'Sports', 'Arts', 'Food'];

function CategoryStrip({
  selected,
  onSelect,
}: {
  selected: string | null | undefined;
  onSelect: (cat: string | null) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.categoryRow}
    >
      {CATEGORIES.map((cat) => {
        const active = cat === 'All' ? !selected : selected === cat;
        return (
          <Pressable
            key={cat}
            onPress={() => onSelect(cat === 'All' ? null : cat)}
            style={[styles.categoryChip, active && styles.categoryChipActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`Filter by ${cat}`}
          >
            <Text style={[styles.categoryLabel, active && styles.categoryLabelActive]}>
              {cat}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// ── Sort picker ───────────────────────────────────────────────────────────────

const SORT_LABELS: Record<SortOption, string> = {
  date_asc: 'Date ↑',
  date_desc: 'Date ↓',
  price_asc: 'Price ↑',
  price_desc: 'Price ↓',
};

function SortStrip({
  value,
  onChange,
}: {
  value: SortOption;
  onChange: (s: SortOption) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.sortRow}
    >
      {SORT_OPTIONS.map((opt) => (
        <Pressable
          key={opt}
          onPress={() => onChange(opt)}
          style={[styles.sortChip, value === opt && styles.sortChipActive]}
          accessibilityRole="button"
          accessibilityState={{ selected: value === opt }}
          accessibilityLabel={`Sort ${SORT_LABELS[opt]}`}
        >
          <Text style={[styles.sortLabel, value === opt && styles.sortLabelActive]}>
            {SORT_LABELS[opt]}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// ── Filter helpers ───────────────────────────────────────────────────────────

function parsePriceInput(text: string): { value: number | undefined; error: string | null } {
  const trimmed = text.trim();
  if (!trimmed) return { value: undefined, error: null };
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return { value: undefined, error: 'Enter a valid non-negative price.' };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) {
    return { value: undefined, error: 'Enter a valid non-negative price.' };
  }
  return { value, error: null };
}

function FilterField({
  label,
  value,
  onChangeText,
  placeholder,
  testID,
  keyboardType = 'default',
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  testID: string;
  keyboardType?: 'default' | 'numeric' | 'decimal-pad';
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        testID={testID}
        style={styles.fieldInput}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={Colors.secondaryText}
        accessibilityLabel={label}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}

// ── Event row ────────────────────────────────────────────────────────────────

function EventRow({ event }: { event: DiscoverEvent }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {event.title}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {event.category}
          {event.venue ? ` · ${event.venue}` : ''}
        </Text>
        <Text style={styles.rowMeta}>
          {new Date(event.startsAt).toLocaleDateString()}
        </Text>
      </View>
    </View>
  );
}

// ── Screen ────────────────────────────────────────────────────────────────────

export default function DiscoverScreen() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const resetForm = useEventCreationForm((s) => s.resetForm);
  const goToStep = useEventCreationForm((s) => s.goToStep);

  // Session-only search term — not persisted
  const [query, setQuery] = useState('');

  // Persisted filter + sort state (issue #1921)
  const { state: persisted, setFilters, setSort, reset: resetFilters, isRestoring } =
    usePersistedDiscoverFilters();

  // Text inputs are kept locally so invalid intermediate input is visible and
  // editable instead of being silently rewritten by the sanitizer.
  const [dateFromText, setDateFromText] = useState('');
  const [dateToText, setDateToText] = useState('');
  const [minPriceText, setMinPriceText] = useState('');
  const [maxPriceText, setMaxPriceText] = useState('');
  const hydrated = useRef(false);
  const editedFields = useRef(new Set<'dateFrom' | 'dateTo' | 'minPrice' | 'maxPrice'>());

  useEffect(() => {
    if (isRestoring || hydrated.current) return;
    hydrated.current = true;
    if (!editedFields.current.has('dateFrom')) {
      setDateFromText(persisted.filters.dateFrom ?? '');
    }
    if (!editedFields.current.has('dateTo')) {
      setDateToText(persisted.filters.dateTo ?? '');
    }
    if (!editedFields.current.has('minPrice')) {
      setMinPriceText(
        persisted.filters.minPrice != null ? String(persisted.filters.minPrice) : '',
      );
    }
    if (!editedFields.current.has('maxPrice')) {
      setMaxPriceText(
        persisted.filters.maxPrice != null ? String(persisted.filters.maxPrice) : '',
      );
    }
  }, [isRestoring, persisted.filters]);

  const dateValidation = useMemo(
    () => validateDateRange(persisted.filters.dateFrom, persisted.filters.dateTo),
    [persisted.filters.dateFrom, persisted.filters.dateTo],
  );

  const parsedMin = useMemo(() => parsePriceInput(minPriceText), [minPriceText]);
  const parsedMax = useMemo(() => parsePriceInput(maxPriceText), [maxPriceText]);
  const priceValidation = useMemo(() => {
    if (parsedMin.error || parsedMax.error) {
      return { valid: false, error: parsedMin.error ?? parsedMax.error };
    }
    return validatePriceRange(parsedMin.value, parsedMax.value);
  }, [parsedMin, parsedMax]);

  const priceFiltersActive = Boolean(
    persisted.filters.freeOnly ||
      minPriceText.trim() ||
      maxPriceText.trim(),
  );

  const { events, isLoading, isOffline, error, refetch } = useDiscoverEvents({
    query,
    category: persisted.filters.category ?? undefined,
    // Invalid/reversed ranges show feedback and do not apply a half-broken filter.
    dateFrom: dateValidation.valid ? persisted.filters.dateFrom : undefined,
    dateTo: dateValidation.valid ? persisted.filters.dateTo : undefined,
    freeOnly: persisted.filters.freeOnly,
    minPrice: priceValidation.valid ? parsedMin.value : undefined,
    maxPrice: priceValidation.valid ? parsedMax.value : undefined,
  });

  const hasActiveFilters =
    !!persisted.filters.category ||
    !!persisted.filters.dateFrom ||
    !!persisted.filters.dateTo ||
    priceFiltersActive;

  const handleResetFilters = () => {
    setDateFromText('');
    setDateToText('');
    setMinPriceText('');
    setMaxPriceText('');
    resetFilters();
  };

  const clearDateFilters = () => {
    setDateFromText('');
    setDateToText('');
    setFilters({ dateFrom: undefined, dateTo: undefined });
  };

  const clearPriceFilters = () => {
    setMinPriceText('');
    setMaxPriceText('');
    setFilters({ freeOnly: false, minPrice: undefined, maxPrice: undefined });
  };

  const handleCreateEvent = () => {
    if (!isAuthenticated) {
      router.push('/auth/login');
      return;
    }
    resetForm();
    goToStep(1);
    router.push('/create-event/step-1-basics');
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>Discover Events</Text>
        <Button title="Host Event" onPress={handleCreateEvent} style={styles.hostBtn} />
      </View>

      {/* Search — session only, never persisted */}
      <TextInput
        style={styles.searchInput}
        placeholder="Search events…"
        placeholderTextColor={Colors.secondaryText}
        value={query}
        onChangeText={setQuery}
        accessibilityLabel="Search events"
        returnKeyType="search"
      />

      {/* Category filter — persisted */}
      <CategoryStrip
        selected={persisted.filters.category}
        onSelect={(cat) => setFilters({ category: cat ?? undefined })}
      />

      {/* Sort — persisted */}
      <SortStrip value={persisted.sort} onChange={setSort} />

      {/* Date range — issue #1903 */}
      <View style={styles.filterSection} accessibilityLabel="Filter by date range">
        <View style={styles.filterHeaderRow}>
          <Text style={styles.filterHeading}>Date range</Text>
          {(dateFromText || dateToText) && (
            <Pressable
              onPress={clearDateFilters}
              accessibilityRole="button"
              accessibilityLabel="Clear date filters"
              testID="clear-date-filters"
            >
              <Text style={styles.clearText}>Clear dates</Text>
            </Pressable>
          )}
        </View>
        <View style={styles.fieldRow}>
          <FilterField
            label="Start date"
            value={dateFromText}
            onChangeText={(text) => {
              editedFields.current.add('dateFrom');
              setDateFromText(text);
              setFilters({ dateFrom: text.trim() || undefined });
            }}
            placeholder="YYYY-MM-DD"
            testID="date-from-input"
          />
          <FilterField
            label="End date"
            value={dateToText}
            onChangeText={(text) => {
              editedFields.current.add('dateTo');
              setDateToText(text);
              setFilters({ dateTo: text.trim() || undefined });
            }}
            placeholder="YYYY-MM-DD"
            testID="date-to-input"
          />
        </View>
        {dateValidation.error && (
          <Text
            testID="date-range-error"
            style={styles.validationError}
            accessibilityRole="alert"
          >
            {dateValidation.error}
          </Text>
        )}
      </View>

      {/* Ticket price — issue #1904 */}
      <View style={styles.filterSection} accessibilityLabel="Filter by ticket price">
        <View style={styles.filterHeaderRow}>
          <Text style={styles.filterHeading}>Ticket price</Text>
          {priceFiltersActive && (
            <Pressable
              onPress={clearPriceFilters}
              accessibilityRole="button"
              accessibilityLabel="Clear price filters"
              testID="clear-price-filters"
            >
              <Text style={styles.clearText}>Clear price</Text>
            </Pressable>
          )}
        </View>
        <Pressable
          onPress={() => setFilters({ freeOnly: !persisted.filters.freeOnly })}
          style={[
            styles.freeToggle,
            persisted.filters.freeOnly && styles.freeToggleActive,
          ]}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: !!persisted.filters.freeOnly }}
          accessibilityLabel="Free events only"
          testID="free-only-toggle"
        >
          <Text
            style={[
              styles.freeToggleText,
              persisted.filters.freeOnly && styles.freeToggleTextActive,
            ]}
          >
            {persisted.filters.freeOnly ? '☑' : '☐'} Free only
          </Text>
        </Pressable>
        <View style={styles.fieldRow}>
          <FilterField
            label="Minimum price (USD)"
            value={minPriceText}
            onChangeText={(text) => {
              editedFields.current.add('minPrice');
              setMinPriceText(text);
              setFilters({ minPrice: parsePriceInput(text).value });
            }}
            placeholder="0"
            testID="min-price-input"
            keyboardType="decimal-pad"
          />
          <FilterField
            label="Maximum price (USD)"
            value={maxPriceText}
            onChangeText={(text) => {
              editedFields.current.add('maxPrice');
              setMaxPriceText(text);
              setFilters({ maxPrice: parsePriceInput(text).value });
            }}
            placeholder="Any"
            testID="max-price-input"
            keyboardType="decimal-pad"
          />
        </View>
        {priceValidation.error && (
          <Text
            testID="price-range-error"
            style={styles.validationError}
            accessibilityRole="alert"
          >
            {priceValidation.error}
          </Text>
        )}
      </View>

      {/* Reset filters action — only shown when something is active */}
      {hasActiveFilters && (
        <Pressable
          onPress={handleResetFilters}
          style={styles.resetRow}
          accessibilityRole="button"
          accessibilityLabel="Reset all discovery filters"
        >
          <Text style={styles.resetText}>✕ Reset filters</Text>
        </Pressable>
      )}

      {isOffline && (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineText}>Offline — showing cached events</Text>
        </View>
      )}

      {error && !isOffline && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={refetch}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      )}

      {isLoading || isRestoring ? (
        <Text style={styles.loadingText}>Loading…</Text>
      ) : events.length === 0 ? (
        <Text style={styles.emptyText}>No events match your filters.</Text>
      ) : (
        events.map((event) => <EventRow key={event.id} event={event} />)
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.darkBackground },
  content: { padding: 16, paddingBottom: 48 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  header: { fontSize: 24, fontWeight: 'bold', color: Colors.primaryText },
  hostBtn: { paddingHorizontal: 12 },
  searchInput: {
    backgroundColor: '#1E1E20',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: Colors.primaryText,
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    marginBottom: 12,
  },
  categoryRow: { paddingBottom: 12, gap: 8 },
  categoryChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#1E1E20',
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  categoryChipActive: {
    backgroundColor: Colors.primaryYellow,
    borderColor: Colors.primaryYellow,
  },
  categoryLabel: { fontSize: 13, color: Colors.secondaryText },
  categoryLabelActive: { color: '#000', fontWeight: '700' },
  sortRow: { paddingBottom: 12, gap: 8 },
  sortChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#1E1E20',
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  sortChipActive: { borderColor: Colors.primaryYellow },
  sortLabel: { fontSize: 12, color: Colors.secondaryText },
  sortLabelActive: { color: Colors.primaryYellow, fontWeight: '700' },
  filterSection: {
    backgroundColor: '#1E1E20',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    padding: 12,
    marginBottom: 12,
  },
  filterHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  filterHeading: { fontSize: 13, fontWeight: '700', color: Colors.primaryText },
  clearText: { fontSize: 12, color: Colors.primaryYellow },
  fieldRow: { flexDirection: 'row', gap: 10 },
  field: { flex: 1 },
  fieldLabel: { fontSize: 11, color: Colors.secondaryText, marginBottom: 4 },
  fieldInput: {
    backgroundColor: '#151517',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: Colors.primaryText,
    fontSize: 13,
  },
  freeToggle: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    marginBottom: 10,
  },
  freeToggleActive: {
    borderColor: Colors.primaryYellow,
    backgroundColor: '#FFD60A22',
  },
  freeToggleText: { fontSize: 12, color: Colors.secondaryText },
  freeToggleTextActive: { color: Colors.primaryYellow, fontWeight: '700' },
  validationError: { fontSize: 12, color: '#FF3B30', marginTop: 8 },
  resetRow: { alignSelf: 'flex-start', marginBottom: 12 },
  resetText: { fontSize: 12, color: Colors.primaryYellow },
  offlineBanner: {
    backgroundColor: '#FF950022',
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FF950055',
  },
  offlineText: { color: '#FF9500', fontSize: 13 },
  errorBanner: {
    backgroundColor: '#FF3B3022',
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FF3B3055',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  errorText: { color: '#FF3B30', fontSize: 13, flex: 1 },
  retryText: { color: Colors.primaryYellow, fontSize: 13, marginLeft: 8 },
  loadingText: { color: Colors.secondaryText, textAlign: 'center', marginTop: 32 },
  emptyText: { color: Colors.secondaryText, textAlign: 'center', marginTop: 32 },
  row: {
    backgroundColor: '#1E1E20',
    borderRadius: 10,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  rowBody: { flex: 1 },
  rowTitle: { fontSize: 15, fontWeight: '600', color: Colors.primaryText, marginBottom: 4 },
  rowMeta: { fontSize: 12, color: Colors.secondaryText, marginBottom: 2 },
});
