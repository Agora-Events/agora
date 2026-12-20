/**
 * eventCalendar.ts — Issue #2033
 *
 * Adds an Agora event to the attendee's device calendar using canonical
 * start/end timestamps, time zone, venue, and a public link back to the event.
 *
 * - Requests calendar permission lazily only when the attendee taps the action.
 * - Prevents duplicate entries across repeated taps via an in-flight lock,
 *   persisted event-to-calendar mapping, and existing native event lookup.
 * - Falls back gracefully when calendar permissions are denied or native
 *   calendar access is unavailable.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

const DEFAULT_PUBLIC_WEB_ORIGIN = 'https://agora.events';
const DEFAULT_EVENT_DURATION_MS = 2 * 60 * 60 * 1000; // 2 hours
const CALENDAR_STORAGE_PREFIX = 'agora.event.calendar.';

export interface CalendarEventInput {
  eventId: string;
  title: string;
  startTime: string;
  endTime?: string | null;
  timeZone?: string | null;
  venue?: string | null;
  eventUrl?: string | null;
}

export interface NormalizedCalendarEntry {
  eventId: string;
  title: string;
  startDate: Date;
  endDate: Date;
  timeZone: string;
  location: string;
  url: string;
  notes: string;
}

export interface NativeCalendarAdapter {
  requestCalendarPermissionsAsync(): Promise<{ status: string }>;
  getCalendarsAsync?(entityType?: string): Promise<
    Array<{ id: string; allowsModifications?: boolean; isPrimary?: boolean }>
  >;
  getDefaultCalendarAsync?(): Promise<{ id: string }>;
  getEventAsync?(eventId: string): Promise<{ id: string } | null>;
  getEventsAsync?(
    calendarIds: string[],
    startDate: Date,
    endDate: Date
  ): Promise<Array<{ id: string; title?: string; notes?: string; location?: string }>>;
  createEventAsync(
    calendarId: string,
    details: {
      title: string;
      startDate: Date;
      endDate: Date;
      timeZone: string;
      endTimeZone?: string;
      location?: string;
      notes?: string;
      url?: string;
    }
  ): Promise<string>;
  EntityTypes?: { EVENT?: string };
}

export type AddToCalendarStatus =
  | 'added'
  | 'already_added'
  | 'permission_denied'
  | 'fallback_opened'
  | 'unavailable'
  | 'error';

export interface AddToCalendarResult {
  status: AddToCalendarStatus;
  calendarEventId?: string;
  fallbackUrl?: string;
  message: string;
}

const inFlightEventIds = new Set<string>();

export function calendarStorageKey(eventId: string): string {
  return `${CALENDAR_STORAGE_PREFIX}${eventId}`;
}

function getDefaultTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim() ? tz : 'UTC';
  } catch {
    return 'UTC';
  }
}

export function buildCanonicalEventLink(
  eventId: string,
  webBaseUrl: string = process.env.EXPO_PUBLIC_WEB_URL || DEFAULT_PUBLIC_WEB_ORIGIN
): string {
  try {
    const parsed = new URL(webBaseUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return `${parsed.origin}/events/${encodeURIComponent(eventId)}`;
    }
  } catch {
    // Fall through to default origin
  }
  return `${DEFAULT_PUBLIC_WEB_ORIGIN}/events/${encodeURIComponent(eventId)}`;
}

/**
 * Validates and normalizes an event into a canonical calendar entry with valid
 * start/end times, time zone, venue, and back-link.
 */
export function normalizeCalendarEntry(input: CalendarEventInput): NormalizedCalendarEntry | null {
  const title = input.title.trim();
  if (!input.eventId.trim() || !title) {
    return null;
  }

  const startDate = new Date(input.startTime);
  if (Number.isNaN(startDate.getTime())) {
    return null;
  }

  let endDate = input.endTime ? new Date(input.endTime) : null;
  if (!endDate || Number.isNaN(endDate.getTime()) || endDate.getTime() <= startDate.getTime()) {
    endDate = new Date(startDate.getTime() + DEFAULT_EVENT_DURATION_MS);
  }

  const timeZone = input.timeZone?.trim() || getDefaultTimeZone();
  const location = input.venue?.trim() || '';
  const url = input.eventUrl?.trim() || buildCanonicalEventLink(input.eventId);

  const noteLines = [
    location ? `Venue: ${location}` : null,
    `Event details: ${url}`,
    `Agora Event ID: ${input.eventId}`,
  ].filter(Boolean);

  return {
    eventId: input.eventId.trim(),
    title,
    startDate,
    endDate,
    timeZone,
    location,
    url,
    notes: noteLines.join('\n'),
  };
}

function formatGoogleCalendarUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Builds a web calendar fallback URL (pre-populated with title, canonical
 * start/end timestamps, timezone, venue, and event link) for devices where
 * native calendar access is unavailable or permission was denied.
 */
export function buildCalendarFallbackUrl(entry: NormalizedCalendarEntry): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: entry.title,
    dates: `${formatGoogleCalendarUtc(entry.startDate)}/${formatGoogleCalendarUtc(entry.endDate)}`,
    ctz: entry.timeZone,
    details: entry.notes,
  });
  if (entry.location) {
    params.set('location', entry.location);
  }
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function loadNativeCalendarModule(): NativeCalendarAdapter | null {
  try {
    // Dynamic resolution keeps the module optional when expo-calendar is not
    // linked in a build environment and ensures it is never touched on mount.
    const moduleName = 'expo-calendar';
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(moduleName) as NativeCalendarAdapter;
    if (mod && typeof mod.requestCalendarPermissionsAsync === 'function' && typeof mod.createEventAsync === 'function') {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveWritableCalendarId(calendar: NativeCalendarAdapter): Promise<string | null> {
  if (Platform.OS === 'ios' && typeof calendar.getDefaultCalendarAsync === 'function') {
    try {
      const defaultCal = await calendar.getDefaultCalendarAsync();
      if (defaultCal?.id) return defaultCal.id;
    } catch {
      // Fall back to enumerating calendars below
    }
  }

  if (typeof calendar.getCalendarsAsync === 'function') {
    const calendars = await calendar.getCalendarsAsync(calendar.EntityTypes?.EVENT);
    const writable = calendars.filter((c) => c.allowsModifications !== false);
    const primary = writable.find((c) => c.isPrimary);
    return primary?.id ?? writable[0]?.id ?? null;
  }

  return null;
}

async function findExistingCalendarEvent(
  calendar: NativeCalendarAdapter,
  calendarId: string,
  entry: NormalizedCalendarEntry
): Promise<string | null> {
  try {
    const storedId = await AsyncStorage.getItem(calendarStorageKey(entry.eventId));
    if (storedId) {
      if (typeof calendar.getEventAsync === 'function') {
        try {
          const existing = await calendar.getEventAsync(storedId);
          if (existing?.id) return existing.id;
        } catch {
          // Stored event may have been deleted by user; continue to time-window check
        }
      } else {
        return storedId;
      }
    }
  } catch {
    // Ignore storage read errors
  }

  if (typeof calendar.getEventsAsync === 'function') {
    try {
      const windowStart = new Date(entry.startDate.getTime() - 60_000);
      const windowEnd = new Date(entry.endDate.getTime() + 60_000);
      const existingEvents = await calendar.getEventsAsync([calendarId], windowStart, windowEnd);
      const match = existingEvents.find(
        (ev) =>
          (ev.notes && ev.notes.includes(entry.url)) ||
          (ev.title === entry.title && ev.location === entry.location)
      );
      if (match?.id) {
        await AsyncStorage.setItem(calendarStorageKey(entry.eventId), match.id).catch(() => {});
        return match.id;
      }
    } catch {
      // Ignore query failures and proceed to create
    }
  }

  return null;
}

export interface AddEventToCalendarOptions {
  /** Optional adapter override for testing or custom platforms. */
  calendarAdapter?: NativeCalendarAdapter | null;
}

/**
 * Adds an event to the device calendar on explicit user action.
 */
export async function addEventToCalendar(
  input: CalendarEventInput,
  options: AddEventToCalendarOptions = {}
): Promise<AddToCalendarResult> {
  const entry = normalizeCalendarEntry(input);
  if (!entry) {
    return {
      status: 'error',
      message: 'Event schedule information is incomplete and cannot be added to your calendar.',
    };
  }

  if (inFlightEventIds.has(entry.eventId)) {
    return {
      status: 'already_added',
      message: 'Adding this event to your calendar is already in progress.',
    };
  }

  inFlightEventIds.add(entry.eventId);

  try {
    const calendar =
      options.calendarAdapter !== undefined
        ? options.calendarAdapter
        : loadNativeCalendarModule();
    const fallbackUrl = buildCalendarFallbackUrl(entry);

    if (!calendar) {
      // Graceful fallback when native calendar module is unavailable on this build/platform
      try {
        const storedMarker = await AsyncStorage.getItem(calendarStorageKey(entry.eventId));
        if (storedMarker) {
          return {
            status: 'already_added',
            calendarEventId: storedMarker,
            fallbackUrl,
            message: 'This event has already been saved to your calendar.',
          };
        }
        const canOpen = await Linking.canOpenURL(fallbackUrl);
        if (canOpen) {
          await Linking.openURL(fallbackUrl);
          await AsyncStorage.setItem(calendarStorageKey(entry.eventId), 'web-fallback').catch(() => {});
          return {
            status: 'fallback_opened',
            fallbackUrl,
            message: 'Opened calendar link with the event details.',
          };
        }
      } catch {
        // Fall through to unavailable status
      }

      return {
        status: 'unavailable',
        fallbackUrl,
        message: 'Device calendar is unavailable here. You can still save the event via your calendar app.',
      };
    }

    // Request permission lazily only after explicit user tap
    const perm = await calendar.requestCalendarPermissionsAsync();
    if (perm.status !== 'granted') {
      return {
        status: 'permission_denied',
        fallbackUrl,
        message:
          'Calendar permission was not granted. Enable calendar access in settings or open the web calendar link instead.',
      };
    }

    const calendarId = await resolveWritableCalendarId(calendar);
    if (!calendarId) {
      return {
        status: 'unavailable',
        fallbackUrl,
        message: 'No writable calendar was found on this device.',
      };
    }

    // Prevent duplicate entries on repeated taps
    const existingId = await findExistingCalendarEvent(calendar, calendarId, entry);
    if (existingId) {
      return {
        status: 'already_added',
        calendarEventId: existingId,
        message: 'This event is already in your calendar.',
      };
    }

    const createdId = await calendar.createEventAsync(calendarId, {
      title: entry.title,
      startDate: entry.startDate,
      endDate: entry.endDate,
      timeZone: entry.timeZone,
      endTimeZone: entry.timeZone,
      location: entry.location || undefined,
      notes: entry.notes,
      url: entry.url,
    });

    await AsyncStorage.setItem(calendarStorageKey(entry.eventId), createdId).catch(() => {});

    return {
      status: 'added',
      calendarEventId: createdId,
      message: 'Event added to your calendar.',
    };
  } catch {
    return {
      status: 'error',
      message: 'Could not add this event to your calendar. Please try again.',
    };
  } finally {
    inFlightEventIds.delete(entry.eventId);
  }
}
