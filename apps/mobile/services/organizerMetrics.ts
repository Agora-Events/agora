import type { OrganizerEvent, OrganizerMetrics } from '../lib/organizerApi';

export type TimeWindowKey = '1h' | '6h' | '24h' | '7d' | 'all';

export interface TimeWindowOption {
  key: TimeWindowKey;
  label: string;
  /** Duration in milliseconds; null means no lower bound. */
  durationMs: number | null;
}

export const TIME_WINDOW_OPTIONS: TimeWindowOption[] = [
  { key: '1h', label: 'Last hour', durationMs: 60 * 60 * 1000 },
  { key: '6h', label: 'Last 6 hours', durationMs: 6 * 60 * 60 * 1000 },
  { key: '24h', label: 'Last 24 hours', durationMs: 24 * 60 * 60 * 1000 },
  { key: '7d', label: 'Last 7 days', durationMs: 7 * 24 * 60 * 60 * 1000 },
  { key: 'all', label: 'All time', durationMs: null },
];

export const DEFAULT_TIME_WINDOW: TimeWindowKey = '24h';

export function getTimeWindowOption(key: TimeWindowKey): TimeWindowOption {
  return TIME_WINDOW_OPTIONS.find((option) => option.key === key) ?? TIME_WINDOW_OPTIONS[0];
}

export interface TimeWindowRange {
  /** Inclusive lower bound, or null when unbounded. */
  start: Date | null;
  /** Exclusive upper bound. */
  end: Date;
  label: string;
}

/**
 * Resolves a selectable window into concrete bounds relative to `now`.
 * Filtering is performed client-side over the metrics returned by the
 * organizer API; no backend query parameter is required.
 */
export function resolveTimeWindow(key: TimeWindowKey, now: Date = new Date()): TimeWindowRange {
  const option = getTimeWindowOption(key);
  const end = new Date(now.getTime());
  const start =
    option.durationMs === null ? null : new Date(now.getTime() - option.durationMs);
  return { start, end, label: option.label };
}

export interface ScanVelocityPoint {
  timestamp: string;
  scans: number;
}

export interface GateMetric {
  gateId: string;
  gateName: string;
  scans: number;
  timestamp?: string;
}

export interface FilteredMetrics {
  range: TimeWindowRange;
  velocity: ScanVelocityPoint[];
  gates: GateMetric[];
  totalScans: number;
  isEmpty: boolean;
}

function isWithinRange(timestamp: string | undefined, range: TimeWindowRange): boolean {
  if (!timestamp) return true;
  const time = new Date(timestamp).getTime();
  if (Number.isNaN(time)) return false;
  if (time >= range.end.getTime()) return false;
  if (range.start !== null && time < range.start.getTime()) return false;
  return true;
}

/**
 * Filters organizer metrics to the active time window. Data is scoped to the
 * provided event so metrics from a previously selected event never leak in.
 */
export function filterMetricsByTimeWindow(
  metrics: OrganizerMetrics | null | undefined,
  event: Pick<OrganizerEvent, 'id'> | null | undefined,
  key: TimeWindowKey,
  now: Date = new Date(),
): FilteredMetrics {
  const range = resolveTimeWindow(key, now);

  if (!metrics || !event || metrics.eventId !== event.id) {
    return { range, velocity: [], gates: [], totalScans: 0, isEmpty: true };
  }

  const velocity = (metrics.scanVelocity ?? []).filter((point) =>
    isWithinRange(point.timestamp, range),
  );

  const gates = (metrics.gates ?? []).filter((gate) => isWithinRange(gate.timestamp, range));

  const totalScans = velocity.reduce((sum, point) => sum + point.scans, 0);

  return {
    range,
    velocity,
    gates,
    totalScans,
    isEmpty: velocity.length === 0 && gates.length === 0,
  };
}
