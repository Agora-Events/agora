import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import EventDetailsScreen from '../[id]';
import {
  addEventToCalendar,
  buildCalendarFallbackUrl,
  calendarStorageKey,
  normalizeCalendarEntry,
  type NativeCalendarAdapter,
} from '@/services/eventCalendar';

const VALID_EVENT_ID = '33333333-3333-4333-8333-333333333333';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: VALID_EVENT_ID }),
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    const ReactLib = require('react');
    ReactLib.useEffect(() => effect(), [effect]);
  },
  Redirect: () => null,
}));

const mockStorageMap = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((key: string) => Promise.resolve(mockStorageMap.get(key) ?? null)),
  setItem: jest.fn((key: string, val: string) => {
    mockStorageMap.set(key, val);
    return Promise.resolve();
  }),
  removeItem: jest.fn((key: string) => {
    mockStorageMap.delete(key);
    return Promise.resolve();
  }),
}));

jest.mock('expo-linking', () => ({
  canOpenURL: jest.fn().mockResolvedValue(true),
  openURL: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ token: null }),
}));

jest.mock('@/hooks/useLiveTicketInventory', () => ({
  useLiveTicketInventory: ({ tiers }: { tiers: unknown[] }) => ({
    tiers,
    isLive: false,
  }),
}));

jest.mock('@/services/marketplaceApi', () => ({
  fetchWaitlistEntry: jest.fn().mockResolvedValue(null),
  joinWaitlist: jest.fn(),
  leaveWaitlist: jest.fn(),
  MarketplaceApiError: class extends Error {
    status = 409;
  },
}));

jest.mock('@/components/LikeableBanner', () => {
  const { View } = require('react-native');
  return function MockBanner({ children }: { children: React.ReactNode }) {
    return <View>{children}</View>;
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  mockStorageMap.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('eventCalendar service (#2033)', () => {
  it('normalizes canonical start/end times, time zone, venue, and link back to the event', () => {
    const entry = normalizeCalendarEntry({
      eventId: VALID_EVENT_ID,
      title: 'Stellar Meridian 2026',
      startTime: '2026-10-15T09:00:00.000Z',
      endTime: '2026-10-15T17:00:00.000Z',
      timeZone: 'Europe/London',
      venue: 'London Science Center, London, UK',
    });

    expect(entry).not.toBeNull();
    expect(entry?.title).toBe('Stellar Meridian 2026');
    expect(entry?.startDate.toISOString()).toBe('2026-10-15T09:00:00.000Z');
    expect(entry?.endDate.toISOString()).toBe('2026-10-15T17:00:00.000Z');
    expect(entry?.timeZone).toBe('Europe/London');
    expect(entry?.location).toBe('London Science Center, London, UK');
    expect(entry?.url).toBe(`https://agora.events/events/${VALID_EVENT_ID}`);
    expect(entry?.notes).toContain(`https://agora.events/events/${VALID_EVENT_ID}`);

    const fallback = buildCalendarFallbackUrl(entry!);
    expect(fallback).toContain('https://calendar.google.com/calendar/render?');
    expect(fallback).toContain('ctz=Europe%2FLondon');
    expect(fallback).toContain('20261015T090000Z%2F20261015T170000Z');
  });

  it('requests permission on action, creates the calendar entry, and prevents duplicates on repeated taps', async () => {
    const adapter: NativeCalendarAdapter = {
      requestCalendarPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      getDefaultCalendarAsync: jest.fn().mockResolvedValue({ id: 'cal-primary' }),
      getCalendarsAsync: jest.fn().mockResolvedValue([{ id: 'cal-primary', isPrimary: true }]),
      getEventAsync: jest.fn().mockResolvedValue({ id: 'native-ev-1' }),
      getEventsAsync: jest.fn().mockResolvedValue([]),
      createEventAsync: jest.fn().mockResolvedValue('native-ev-1'),
    };

    const input = {
      eventId: VALID_EVENT_ID,
      title: 'Stellar Meridian 2026',
      startTime: '2026-10-15T09:00:00.000Z',
      endTime: '2026-10-15T17:00:00.000Z',
      timeZone: 'Europe/London',
      venue: 'London Science Center, London, UK',
    };

    const first = await addEventToCalendar(input, { calendarAdapter: adapter });
    expect(first.status).toBe('added');
    expect(first.calendarEventId).toBe('native-ev-1');
    expect(adapter.requestCalendarPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(adapter.createEventAsync).toHaveBeenCalledWith(
      'cal-primary',
      expect.objectContaining({
        title: 'Stellar Meridian 2026',
        timeZone: 'Europe/London',
        location: 'London Science Center, London, UK',
        url: `https://agora.events/events/${VALID_EVENT_ID}`,
      })
    );
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      calendarStorageKey(VALID_EVENT_ID),
      'native-ev-1'
    );

    // Second tap must NOT create a duplicate calendar entry
    const second = await addEventToCalendar(input, { calendarAdapter: adapter });
    expect(second.status).toBe('already_added');
    expect(adapter.createEventAsync).toHaveBeenCalledTimes(1);
  });

  it('returns a graceful permission_denied fallback when the user denies calendar access', async () => {
    const adapter: NativeCalendarAdapter = {
      requestCalendarPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
      createEventAsync: jest.fn(),
    };

    const result = await addEventToCalendar(
      {
        eventId: VALID_EVENT_ID,
        title: 'Agora Summit',
        startTime: '2026-10-15T09:00:00.000Z',
        timeZone: 'UTC',
        venue: 'Main Hall',
      },
      { calendarAdapter: adapter }
    );

    expect(result.status).toBe('permission_denied');
    expect(result.fallbackUrl).toContain('calendar.google.com');
    expect(adapter.createEventAsync).not.toHaveBeenCalled();
  });

  it('falls back cleanly to web calendar link when native calendar module is unavailable', async () => {
    const result = await addEventToCalendar(
      {
        eventId: VALID_EVENT_ID,
        title: 'Agora Summit',
        startTime: '2026-10-15T09:00:00.000Z',
        timeZone: 'UTC',
        venue: 'Main Hall',
      },
      { calendarAdapter: null }
    );

    expect(result.status).toBe('fallback_opened');
    expect(Linking.openURL).toHaveBeenCalledWith(expect.stringContaining('calendar.google.com'));

    // Repeated tap does not reopen / duplicate
    const second = await addEventToCalendar(
      {
        eventId: VALID_EVENT_ID,
        title: 'Agora Summit',
        startTime: '2026-10-15T09:00:00.000Z',
        timeZone: 'UTC',
        venue: 'Main Hall',
      },
      { calendarAdapter: null }
    );
    expect(second.status).toBe('already_added');
    expect(Linking.openURL).toHaveBeenCalledTimes(1);
  });
});

describe('EventDetailsScreen add-to-calendar action (#2033)', () => {
  it('does not request calendar permission on mount and saves when tapped', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, findByTestId, findByText } = render(<EventDetailsScreen />);

    expect(Linking.openURL).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('event-add-calendar-button'));

    expect(await findByTestId('event-calendar-feedback')).toBeTruthy();
    expect(await findByText('Saved to Calendar')).toBeTruthy();
    await waitFor(() => {
      expect(Linking.openURL).toHaveBeenCalledTimes(1);
    });
  });
});
