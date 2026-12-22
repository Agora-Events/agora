import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Notification preference storage and gating helpers (issue #1909).
 *
 * Preferences are local-first: settings must remain usable offline, so reads
 * and writes go through AsyncStorage and never wait on the network. The same
 * helpers gate both scheduling and in-app notification display so a disabled
 * category cannot leak through a push or an inbox row.
 */

export const NOTIFICATION_PREFERENCES_STORAGE_KEY = '@agora/notification_preferences';

export type NotificationCategory =
  | 'event_reminders'
  | 'ticket_updates'
  | 'organizer_announcements';

export interface NotificationPreferences {
  eventReminders: boolean;
  ticketUpdates: boolean;
  organizerAnnouncements: boolean;
}

export type NotificationPreferenceKey = keyof NotificationPreferences;

export interface NotificationPreferenceDefinition {
  key: NotificationPreferenceKey;
  category: NotificationCategory;
  title: string;
  description: string;
}

export const NOTIFICATION_PREFERENCE_DEFINITIONS: NotificationPreferenceDefinition[] = [
  {
    key: 'eventReminders',
    category: 'event_reminders',
    title: 'Event reminders',
    description: 'Reminders before events you saved or bought tickets for.',
  },
  {
    key: 'ticketUpdates',
    category: 'ticket_updates',
    title: 'Ticket & order updates',
    description: 'Order confirmations, transfers, resale updates and waitlist offers.',
  },
  {
    key: 'organizerAnnouncements',
    category: 'organizer_announcements',
    title: 'Organizer announcements',
    description: 'Updates and announcements from organizers you follow.',
  },
];

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  eventReminders: true,
  ticketUpdates: true,
  organizerAnnouncements: true,
};

export const CATEGORY_TO_PREFERENCE_KEY: Record<NotificationCategory, NotificationPreferenceKey> = {
  event_reminders: 'eventReminders',
  ticket_updates: 'ticketUpdates',
  organizer_announcements: 'organizerAnnouncements',
};

export function sanitizeNotificationPreferences(raw: unknown): NotificationPreferences {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  const obj = raw as Record<string, unknown>;
  return {
    eventReminders:
      typeof obj.eventReminders === 'boolean'
        ? obj.eventReminders
        : DEFAULT_NOTIFICATION_PREFERENCES.eventReminders,
    ticketUpdates:
      typeof obj.ticketUpdates === 'boolean'
        ? obj.ticketUpdates
        : DEFAULT_NOTIFICATION_PREFERENCES.ticketUpdates,
    organizerAnnouncements:
      typeof obj.organizerAnnouncements === 'boolean'
        ? obj.organizerAnnouncements
        : DEFAULT_NOTIFICATION_PREFERENCES.organizerAnnouncements,
  };
}

export async function loadNotificationPreferences(): Promise<NotificationPreferences> {
  try {
    const stored = await AsyncStorage.getItem(NOTIFICATION_PREFERENCES_STORAGE_KEY);
    if (!stored) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    return sanitizeNotificationPreferences(JSON.parse(stored));
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
}

export async function saveNotificationPreferences(
  preferences: NotificationPreferences,
): Promise<void> {
  await AsyncStorage.setItem(
    NOTIFICATION_PREFERENCES_STORAGE_KEY,
    JSON.stringify(sanitizeNotificationPreferences(preferences)),
  );
}

export function isNotificationCategoryEnabled(
  preferences: NotificationPreferences,
  category: NotificationCategory,
): boolean {
  return preferences[CATEGORY_TO_PREFERENCE_KEY[category]] === true;
}

/** Keeps only notifications whose category is enabled for display. */
export function filterNotificationsByPreferences<T extends { category: NotificationCategory }>(
  notifications: T[],
  preferences: NotificationPreferences,
): T[] {
  return notifications.filter((notification) =>
    isNotificationCategoryEnabled(preferences, notification.category),
  );
}

export type NotificationPermissionStatus =
  | 'granted'
  | 'denied'
  | 'undetermined'
  | 'unavailable';

/**
 * A notification may be scheduled only when its category is enabled AND the OS
 * permission is granted. Keeping these separate means the settings UI can show
 * "permission denied" without turning the user's category toggles off.
 */
export function canScheduleNotification(
  preferences: NotificationPreferences,
  category: NotificationCategory,
  permission: NotificationPermissionStatus,
): boolean {
  return permission === 'granted' && isNotificationCategoryEnabled(preferences, category);
}
