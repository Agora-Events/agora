import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import {
  canScheduleNotification,
  type NotificationCategory,
  type NotificationPermissionStatus,
  type NotificationPreferences,
} from '@/lib/notificationPreferences';

/**
 * Local notification permission + scheduling helpers (issue #1909).
 *
 * OS permission and per-category preferences are deliberately separate:
 * denying permission does not change the user's saved category choices, and
 * toggling a category off never prompts for permission.
 */

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  if (Platform.OS === 'web') return 'unavailable';
  try {
    const permissions = await Notifications.getPermissionsAsync();
    if (permissions.status === 'granted') return 'granted';
    if (permissions.status === 'denied') return 'denied';
    return 'undetermined';
  } catch {
    return 'unavailable';
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermissionStatus> {
  if (Platform.OS === 'web') return 'unavailable';
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'granted') return 'granted';
    if (!current.canAskAgain) return current.status === 'denied' ? 'denied' : 'undetermined';
    const requested = await Notifications.requestPermissionsAsync();
    if (requested.status === 'granted') return 'granted';
    if (requested.status === 'denied') return 'denied';
    return 'undetermined';
  } catch {
    return 'unavailable';
  }
}

export type ReminderScheduleResult =
  | { scheduled: true; triggerDate: string }
  | {
      scheduled: false;
      reason: 'category_disabled' | 'permission_not_granted' | 'invalid_time' | 'in_past';
    };

export interface EventReminderInput {
  eventId: string;
  title: string;
  startsAt: string;
}

const REMINDER_LEAD_MS = 30 * 60 * 1000;

/**
 * Schedules a local event reminder only when the event-reminders category is
 * enabled and notification permission is granted. Called by event screens when
 * a saved/ticketed event is loaded.
 */
export async function scheduleEventReminder(
  event: EventReminderInput,
  preferences: NotificationPreferences,
  permission: NotificationPermissionStatus,
  now: Date = new Date(),
): Promise<ReminderScheduleResult> {
  if (!canScheduleNotification(preferences, 'event_reminders', permission)) {
    return {
      scheduled: false,
      reason:
        permission !== 'granted' && preferences.eventReminders
          ? 'permission_not_granted'
          : 'category_disabled',
    };
  }

  const startsAt = Date.parse(event.startsAt);
  if (Number.isNaN(startsAt)) return { scheduled: false, reason: 'invalid_time' };

  const triggerDate = new Date(startsAt - REMINDER_LEAD_MS);
  if (triggerDate.getTime() <= now.getTime()) return { scheduled: false, reason: 'in_past' };

  await Notifications.scheduleNotificationAsync({
    content: {
      title: `Coming up: ${event.title}`,
      body: 'Your saved event starts in 30 minutes.',
      data: { eventId: event.eventId, category: 'event_reminders' },
    },
    trigger: { date: triggerDate } as Notifications.NotificationTriggerInput,
  });

  return { scheduled: true, triggerDate: triggerDate.toISOString() };
}

export interface PreferenceAwareNotification {
  category: NotificationCategory;
}

/**
 * Display-side gate for inbox rows and push payloads. Uses the same
 * category-to-preference mapping as scheduling so disabled categories cannot
 * appear through another path.
 */
export function shouldDisplayNotification(
  notification: PreferenceAwareNotification,
  preferences: NotificationPreferences,
): boolean {
  return canScheduleNotification(preferences, notification.category, 'granted');
}
