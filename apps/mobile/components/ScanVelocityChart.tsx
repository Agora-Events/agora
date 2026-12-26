import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export interface ScanVelocityPoint {
  /** ISO timestamp or epoch ms for the bucket start. */
  timestamp: string | number;
  /** Number of scans recorded in this bucket. */
  count: number;
}

export interface ScanVelocityChartProps {
  /** Raw scan velocity buckets for the currently selected event. */
  data: ScanVelocityPoint[];
  /** Identifier of the event the data belongs to; used to reset the window. */
  eventId?: string;
  /** Optional gate metrics rendered alongside the velocity chart. */
  gateMetrics?: { label: string; value: number | string }[];
}

type WindowKey = '1h' | '6h' | '24h' | 'all';

const WINDOWS: { key: WindowKey; label: string; ms: number | null }[] = [
  { key: '1h', label: 'Last 1h', ms: 60 * 60 * 1000 },
  { key: '6h', label: 'Last 6h', ms: 6 * 60 * 60 * 1000 },
  { key: '24h', label: 'Last 24h', ms: 24 * 60 * 60 * 1000 },
  { key: 'all', label: 'All time', ms: null },
];

function toMillis(ts: string | number): number {
  return typeof ts === 'number' ? ts : Date.parse(ts);
}

/**
 * Scan velocity + gate metrics display with a selectable time window.
 *
 * Filtering is performed client-side over the buckets already returned for the
 * selected event. No backend query parameter is required; the window is applied
 * relative to the most recent bucket in the dataset.
 */
export default function ScanVelocityChart({
  data,
  eventId,
  gateMetrics,
}: ScanVelocityChartProps) {
  const [windowKey, setWindowKey] = useState<WindowKey>('24h');
  const [lastEventId, setLastEventId] = useState<string | undefined>(eventId);

  // Reset the selected window when the organizer switches events so data from a
  // previously selected event never mixes into the current metrics.
  if (eventId !== lastEventId) {
    setLastEventId(eventId);
    setWindowKey('24h');
  }

  const activeWindow = WINDOWS.find((w) => w.key === windowKey) ?? WINDOWS[2];

  const { points, total, rangeLabel } = useMemo(() => {
    const valid = (data ?? [])
      .map((p) => ({ ...p, ms: toMillis(p.timestamp) }))
      .filter((p) => Number.isFinite(p.ms))
      .sort((a, b) => a.ms - b.ms);

    if (valid.length === 0) {
      return { points: [] as typeof valid, total: 0, rangeLabel: activeWindow.label };
    }

    const latest = valid[valid.length - 1].ms;
    const filtered =
      activeWindow.ms === null
        ? valid
        : valid.filter((p) => p.ms >= latest - activeWindow.ms);

    const sum = filtered.reduce((acc, p) => acc + (Number(p.count) || 0), 0);
    return { points: filtered, total: sum, rangeLabel: activeWindow.label };
  }, [data, activeWindow]);

  const maxCount = points.reduce((m, p) => Math.max(m, Number(p.count) || 0), 0);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Scan Velocity</Text>
        <Text style={styles.rangeLabel}>Showing: {rangeLabel}</Text>
      </View>

      <View style={styles.windowRow}>
        {WINDOWS.map((w) => {
          const selected = w.key === windowKey;
          return (
            <TouchableOpacity
              key={w.key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setWindowKey(w.key)}
              style={[styles.windowButton, selected && styles.windowButtonActive]}
            >
              <Text style={[styles.windowText, selected && styles.windowTextActive]}>
                {w.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {points.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>No scan data in this time range.</Text>
        </View>
      ) : (
        <View style={styles.chart}>
          {points.map((p, idx) => {
            const height = maxCount > 0 ? Math.max(4, (Number(p.count) / maxCount) * 80) : 4;
            return (
              <View key={`${p.ms}-${idx}`} style={styles.barWrapper}>
                <View style={[styles.bar, { height }]} />
              </View>
            );
          })}
        </View>
      )}

      <Text style={styles.total}>Total scans: {total}</Text>

      {gateMetrics && gateMetrics.length > 0 ? (
        <View style={styles.gateMetrics}>
          {gateMetrics.map((m) => (
            <View key={m.label} style={styles.gateMetric}>
              <Text style={styles.gateValue}>{m.value}</Text>
              <Text style={styles.gateLabel}>{m.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 16, fontWeight: '600' },
  rangeLabel: { fontSize: 12, color: '#666' },
  windowRow: { flexDirection: 'row', marginTop: 12, marginBottom: 12 },
  windowButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#ccc',
    marginRight: 8,
  },
  windowButtonActive: { backgroundColor: '#111', borderColor: '#111' },
  windowText: { fontSize: 12, color: '#333' },
  windowTextActive: { color: '#fff' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 96 },
  barWrapper: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '70%', backgroundColor: '#3b82f6', borderRadius: 2 },
  emptyState: { paddingVertical: 24, alignItems: 'center' },
  emptyText: { fontSize: 13, color: '#888' },
  total: { marginTop: 8, fontSize: 13, fontWeight: '500' },
  gateMetrics: { flexDirection: 'row', marginTop: 16 },
  gateMetric: { marginRight: 24 },
  gateValue: { fontSize: 18, fontWeight: '700' },
  gateLabel: { fontSize: 12, color: '#666' },
});
