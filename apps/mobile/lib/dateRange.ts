/**
 * Date-only parsing and validation for discovery filters (issue #1903).
 *
 * A `YYYY-MM-DD` value is a calendar date in the user's local timezone, not a
 * UTC instant. Parsing it with `new Date('2026-08-14')` would interpret it as
 * UTC midnight and shift the whole day for anyone west of Greenwich, so date
 * bounds are constructed from local components here instead.
 */

export interface DateRangeValidation {
  valid: boolean;
  error: string | null;
  from: Date | null;
  to: Date | null;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDateBoundary(
  value: string | null | undefined,
  boundary: 'start' | 'end',
): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const dateOnly = DATE_ONLY.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const date = new Date(
      year,
      month - 1,
      day,
      boundary === 'start' ? 0 : 23,
      boundary === 'start' ? 0 : 59,
      boundary === 'start' ? 0 : 59,
      boundary === 'start' ? 0 : 999,
    );
    // Reject impossible calendar dates such as 2026-02-31 instead of letting
    // Date roll them forward into another day.
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

export function validateDateRange(
  dateFrom?: string | null,
  dateTo?: string | null,
): DateRangeValidation {
  const from = parseDateBoundary(dateFrom, 'start');
  const to = parseDateBoundary(dateTo, 'end');

  if (dateFrom?.trim() && !from) {
    return { valid: false, error: 'Start date must be a valid date (YYYY-MM-DD).', from: null, to };
  }
  if (dateTo?.trim() && !to) {
    return { valid: false, error: 'End date must be a valid date (YYYY-MM-DD).', from, to: null };
  }
  if (from && to && from.getTime() > to.getTime()) {
    return { valid: false, error: 'End date must be on or after the start date.', from: null, to: null };
  }

  return { valid: true, error: null, from, to };
}
