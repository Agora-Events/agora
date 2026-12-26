import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  canScheduleNotification,
  filterNotificationsByPreferences,
  sanitizeNotificationPreferences,
} from '../notificationPreferences';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));

describe('notification preferences (#1909)', () => {
  it('defaults every category on and sanitizes bad stored data', () => {
    expect(sanitizeNotificationPreferences(null)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(
      sanitizeNotificationPreferences({
        eventReminders: false,
        ticketUpdates: 'nope',
      }),
    ).toEqual({
      eventReminders: false,
      ticketUpdates: true,
      organizerAnnouncements: true,
    });
  });

  it('filters out disabled categories before display', () => {
    const prefs = sanitizeNotificationPreferences({
      eventReminders: true,
      ticketUpdates: false,
      organizerAnnouncements: false,
    });
    const inbox = [
      { id: '1', category: 'event_reminders' as const },
      { id: '2', category: 'ticket_updates' as const },
      { id: '3', category: 'organizer_announcements' as const },
    ];
    expect(filterNotificationsByPreferences(inbox, prefs).map((n) => n.id)).toEqual(['1']);
  });

  it('requires both category enablement and granted permission to schedule', () => {
    const prefs = sanitizeNotificationPreferences({
      eventReminders: false,
      ticketUpdates: true,
      organizerAnnouncements: true,
    });
    expect(canScheduleNotification(prefs, 'event_reminders', 'granted')).toBe(false);
    expect(canScheduleNotification(prefs, 'ticket_updates', 'granted')).toBe(true);
    expect(canScheduleNotification(prefs, 'ticket_updates', 'denied')).toBe(false);
    expect(canScheduleNotification(prefs, 'ticket_updates', 'undetermined')).toBe(false);
  });
});
