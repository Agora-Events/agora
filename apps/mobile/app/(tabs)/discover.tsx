/**
 * discover.tsx — Event discovery tab.
 *
 * Issue #1004: list and map render from the same filtered array.
 * Issue #1921: non-sensitive filter and sort selections are persisted locally
 *   via usePersistedDiscoverFilters and restored on return/restart. Search
 *   terms are never persisted. A "Reset filters" action clears stored prefs.
 */

import React, { useState } from 'react';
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

  const { events, isLoading, isOffline, error, refetch } = useDiscoverEvents({
    query,
    category: persisted.filters.category ?? undefined,
    dateFrom: persisted.filters.dateFrom,
    dateTo: persisted.filters.dateTo,
  });

  const hasActiveFilters =
    !!persisted.filters.category ||
    !!persisted.filters.dateFrom ||
    !!persisted.filters.dateTo;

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

      {/* Reset filters action — only shown when something is active */}
      {hasActiveFilters && (
        <Pressable
          onPress={resetFilters}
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
