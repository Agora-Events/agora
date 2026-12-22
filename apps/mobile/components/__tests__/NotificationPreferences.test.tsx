import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import NotificationPreferencesPanel from '../NotificationPreferences';
import * as Notifications from 'expo-notifications';

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
}));

const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStorage.set(key, value);
    }),
  },
}));

const mockNotifications = Notifications as jest.Mocked<typeof Notifications>;

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockNotifications.getPermissionsAsync.mockResolvedValue({
    status: 'undetermined',
    canAskAgain: true,
  } as any);
  mockNotifications.requestPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
});

describe('NotificationPreferencesPanel (#1909)', () => {
  it('renders all categories and persists a toggle offline', async () => {
    const { getByTestId } = render(<NotificationPreferencesPanel />);

    await waitFor(() =>
      expect(getByTestId('notification-toggle-eventReminders')).toBeTruthy(),
    );
    const toggle = getByTestId('notification-toggle-eventReminders');
    expect(toggle.props.accessibilityState.checked).toBe(true);

    fireEvent.press(toggle);

    await waitFor(() =>
      expect(getByTestId('notification-toggle-eventReminders').props.accessibilityState.checked).toBe(
        false,
      ),
    );
    const stored = mockStorage.get('@agora/notification_preferences');
    expect(stored).toBeTruthy();
    expect(JSON.parse(stored!).eventReminders).toBe(false);
  });

  it('shows permission status separately and can request permission', async () => {
    const { getByTestId, findByTestId } = render(<NotificationPreferencesPanel />);

    await waitFor(() =>
      expect(getByTestId('notification-permission-status')).toHaveTextContent(
        /not been allowed/i,
      ),
    );
    fireEvent.press(getByTestId('request-notification-permission'));

    await waitFor(() =>
      expect(mockNotifications.requestPermissionsAsync).toHaveBeenCalledTimes(1),
    );
    expect(await findByTestId('notification-permission-status')).toHaveTextContent(
      /are allowed/i,
    );
  });
});
