import type { TicketTierOption } from '@/types/checkout';

/**
 * Ticket price filtering for discovery (issue #1904).
 *
 * Events can expose a min/max range or a list of ticket tiers. A price filter
 * matches when the event has at least one ticket inside the requested range.
 * Events with no price data are excluded while a price filter is active — an
 * unknown price is not the same thing as a free ticket.
 */

export interface PricedTier {
  priceUsdc: number;
}

export interface PriceBearingEvent {
  priceUsdc?: number | null;
  minPriceUsdc?: number | null;
  maxPriceUsdc?: number | null;
  ticketTiers?: ReadonlyArray<PricedTier | TicketTierOption> | null;
}

export interface EventPriceRange {
  min: number;
  max: number;
}

export interface PriceFilterInput {
  freeOnly?: boolean;
  minPrice?: number | null;
  maxPrice?: number | null;
}

export interface PriceRangeValidation {
  valid: boolean;
  error: string | null;
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function getEventPriceRange(event: PriceBearingEvent): EventPriceRange | null {
  const tierPrices = (event.ticketTiers ?? [])
    .map((tier) => tier.priceUsdc)
    .filter(isNonNegativeFinite);
  if (tierPrices.length > 0) {
    return { min: Math.min(...tierPrices), max: Math.max(...tierPrices) };
  }

  const min = isNonNegativeFinite(event.minPriceUsdc) ? event.minPriceUsdc : null;
  const max = isNonNegativeFinite(event.maxPriceUsdc) ? event.maxPriceUsdc : null;

  if (min !== null || max !== null) {
    const low = min ?? max!;
    const high = max ?? min!;
    return { min: Math.min(low, high), max: Math.max(low, high) };
  }

  if (isNonNegativeFinite(event.priceUsdc)) {
    return { min: event.priceUsdc, max: event.priceUsdc };
  }

  return null;
}

export function validatePriceRange(minPrice?: number | null, maxPrice?: number | null): PriceRangeValidation {
  if (minPrice != null && (!Number.isFinite(minPrice) || minPrice < 0)) {
    return { valid: false, error: 'Minimum price must be zero or greater.' };
  }
  if (maxPrice != null && (!Number.isFinite(maxPrice) || maxPrice < 0)) {
    return { valid: false, error: 'Maximum price must be zero or greater.' };
  }
  if (minPrice != null && maxPrice != null && minPrice > maxPrice) {
    return { valid: false, error: 'Maximum price must be greater than or equal to the minimum.' };
  }
  return { valid: true, error: null };
}

export function hasPriceFilter(filter: PriceFilterInput): boolean {
  return (
    filter.freeOnly === true ||
    (filter.minPrice != null && Number.isFinite(filter.minPrice)) ||
    (filter.maxPrice != null && Number.isFinite(filter.maxPrice))
  );
}

export function matchesPriceFilter(event: PriceBearingEvent, filter: PriceFilterInput): boolean {
  if (!hasPriceFilter(filter)) return true;

  const range = getEventPriceRange(event);
  if (!range) return false;

  if (filter.freeOnly && range.max > 0) return false;

  if (filter.minPrice != null && Number.isFinite(filter.minPrice)) {
    if (range.max < filter.minPrice) return false;
  }
  if (filter.maxPrice != null && Number.isFinite(filter.maxPrice)) {
    if (range.min > filter.maxPrice) return false;
  }

  return true;
}
