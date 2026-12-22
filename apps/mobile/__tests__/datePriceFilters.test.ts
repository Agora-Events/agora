import {
  filterEvents,
  type DiscoverEvent,
} from '../lib/discoverFilters';
import { parseDateBoundary, validateDateRange } from '../lib/dateRange';
import {
  getEventPriceRange,
  matchesPriceFilter,
  validatePriceRange,
} from '../lib/priceFilter';

/**
 * Issues #1903 (accessible date range) and #1904 (ticket price filtering).
 */

const events: DiscoverEvent[] = [
  {
    id: 'free',
    title: 'Community Meetup',
    category: 'Tech',
    startsAt: new Date(2026, 7, 14, 9, 0, 0).toISOString(),
    venue: 'Library',
    ticketTiers: [{ priceUsdc: 0 }],
  },
  {
    id: 'mid',
    title: 'Afrobeats Live',
    category: 'Music',
    startsAt: new Date(2026, 7, 16, 19, 30, 0).toISOString(),
    venue: 'Eko Hotel',
    ticketTiers: [{ priceUsdc: 45 }, { priceUsdc: 150 }],
  },
  {
    id: 'expensive',
    title: 'Tech Summit',
    category: 'Tech',
    startsAt: new Date(2026, 7, 20, 9, 0, 0).toISOString(),
    venue: 'Landmark Centre',
    minPriceUsdc: 200,
    maxPriceUsdc: 450,
  },
  {
    id: 'mixed',
    title: 'Festival',
    category: 'Music',
    startsAt: new Date(2026, 7, 22, 12, 0, 0).toISOString(),
    ticketTiers: [{ priceUsdc: 0 }, { priceUsdc: 80 }],
  },
  {
    id: 'unknown',
    title: 'Price TBA',
    category: 'Arts',
    startsAt: new Date(2026, 7, 25, 12, 0, 0).toISOString(),
  },
];

describe('date range validation (#1903)', () => {
  it('parses date-only bounds as local start and end of day', () => {
    const from = parseDateBoundary('2026-08-14', 'start')!;
    const to = parseDateBoundary('2026-08-14', 'end')!;
    expect([from.getFullYear(), from.getMonth(), from.getDate(), from.getHours()]).toEqual([
      2026, 7, 14, 0,
    ]);
    expect([to.getFullYear(), to.getMonth(), to.getDate(), to.getHours(), to.getMinutes()]).toEqual([
      2026, 7, 14, 23, 59,
    ]);
  });

  it('rejects impossible dates, invalid strings and reversed ranges', () => {
    expect(validateDateRange('2026-02-31').valid).toBe(false);
    expect(validateDateRange('tomorrow-ish').valid).toBe(false);
    expect(validateDateRange('2026-08-20', '2026-08-14')).toEqual(
      expect.objectContaining({ valid: false, error: expect.stringMatching(/on or after/) }),
    );
  });

  it('filters inclusively by local calendar days', () => {
    const out = filterEvents(events, { dateFrom: '2026-08-16', dateTo: '2026-08-20' });
    expect(out.map((e) => e.id)).toEqual(['mid', 'expensive']);
  });

  it('restores all events when the date range is cleared', () => {
    const filtered = filterEvents(events, { dateFrom: '2026-08-16', dateTo: '2026-08-16' });
    expect(filtered.map((e) => e.id)).toEqual(['mid']);
    expect(filterEvents(events, { dateFrom: undefined, dateTo: undefined })).toHaveLength(5);
  });

  it('still accepts full ISO instants', () => {
    const instant = events[1].startsAt;
    const out = filterEvents(events, { dateFrom: instant, dateTo: instant });
    expect(out.map((e) => e.id)).toEqual(['mid']);
  });
});

describe('price filtering (#1904)', () => {
  it('derives ranges from ticket tiers, min/max fields or a single price', () => {
    expect(getEventPriceRange(events[0])).toEqual({ min: 0, max: 0 });
    expect(getEventPriceRange(events[1])).toEqual({ min: 45, max: 150 });
    expect(getEventPriceRange(events[2])).toEqual({ min: 200, max: 450 });
    expect(getEventPriceRange({ priceUsdc: 25 })).toEqual({ min: 25, max: 25 });
    expect(getEventPriceRange(events[4])).toBeNull();
  });

  it('free-only keeps free events and excludes mixed free/paid events', () => {
    expect(filterEvents(events, { freeOnly: true }).map((e) => e.id)).toEqual(['free']);
  });

  it('matches events with any ticket inside the min/max range', () => {
    expect(filterEvents(events, { minPrice: 100, maxPrice: 250 }).map((e) => e.id)).toEqual([
      'mid',
      'expensive',
    ]);
  });

  it('excludes events with missing price data while a price filter is active', () => {
    expect(filterEvents(events, { minPrice: 0, maxPrice: 1000 }).map((e) => e.id)).not.toContain(
      'unknown',
    );
    expect(matchesPriceFilter({}, { freeOnly: true })).toBe(false);
  });

  it('composes price with category and search filters', () => {
    expect(
      filterEvents(events, { category: 'Music', minPrice: 100, maxPrice: 200 }).map((e) => e.id),
    ).toEqual(['mid']);
    expect(filterEvents(events, { query: 'summit', maxPrice: 300 }).map((e) => e.id)).toEqual([
      'expensive',
    ]);
  });

  it('validates negative and reversed price bounds', () => {
    expect(validatePriceRange(-1, 10).valid).toBe(false);
    expect(validatePriceRange(100, 50)).toEqual(
      expect.objectContaining({ valid: false, error: expect.stringMatching(/greater than or equal/) }),
    );
    expect(validatePriceRange(0, 50).valid).toBe(true);
  });

  it('restores all events when price filters are cleared', () => {
    const filtered = filterEvents(events, { freeOnly: true });
    expect(filtered).toHaveLength(1);
    expect(
      filterEvents(events, { freeOnly: false, minPrice: undefined, maxPrice: undefined }),
    ).toHaveLength(5);
  });
});
