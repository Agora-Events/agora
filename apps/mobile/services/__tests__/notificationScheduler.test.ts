import * as Notifications from 'expo-notifications';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));
import { scheduleEventReminder } from '../notificationScheduler';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
} from '@/lib/notificationPreferences';

jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn().mockResolvedValue('notif-1'),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));

const mockNotifications = Notifications as jest.Mocked<typeof Notifications>;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('notification scheduling (#1909)', () => {
  const event = {
    eventId: 'evt-1',
    title: 'Stellar Meridian',
    startsAt: '2026-12-22T18:00:00.000Z',
  };

  it('does not schedule a disabled category even when permission is granted', async () => {
    const prefs = sanitizeNotificationPreferences({ eventReminders: false });
    const result = await scheduleEventReminder(
      event,
      prefs,
      'granted',
      new Date('2026-12-21T00:00:00.000Z'),
    );
    expect(result).toEqual({ scheduled: false, reason: 'category_disabled' });
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('does not schedule when OS permission is not granted', async () => {
    const result = await scheduleEventReminder(
      event,
      DEFAULT_NOTIFICATION_PREFERENCES,
      'denied',
      new Date('2026-12-21T00:00:00.000Z'),
    );
    expect(result).toEqual({ scheduled: false, reason: 'permission_not_granted' });
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('schedules an enabled reminder 30 minutes before the event', async () => {
    const result = await scheduleEventReminder(
      event,
      DEFAULT_NOTIFICATION_PREFERENCES,
      'granted',
      new Date('2026-12-21T00:00:00.000Z'),
    );
    expect(result).toEqual({
      scheduled: true,
      triggerDate: '2026-12-22T17:30:00.000Z',
    });
    expect(mockNotifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          data: { eventId: 'evt-1', category: 'event_reminders' },
        }),
      }),
    );
  });

  it('does not schedule reminders in the past', async () => {
    const result = await scheduleEventReminder(
      event,
      DEFAULT_NOTIFICATION_PREFERENCES,
      'granted',
      new Date('2026-12-22T18:00:00.000Z'),
    );
    expect(result).toEqual({ scheduled: false, reason: 'in_past' });
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});
