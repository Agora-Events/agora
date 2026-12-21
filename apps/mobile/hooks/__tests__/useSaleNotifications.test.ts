import { renderHook, waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { useSaleNotifications } from '../useSaleNotifications';
import { registerPushToken } from '@/services/marketplaceApi';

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

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
}));

jest.mock('@/services/marketplaceApi', () => ({
  registerPushToken: jest.fn(),
}));

const mockNotifications = Notifications as jest.Mocked<typeof Notifications>;
const mockRegisterPushToken = registerPushToken as jest.MockedFunction<typeof registerPushToken>;

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockNotifications.getPermissionsAsync.mockResolvedValue({
    status: 'granted',
    canAskAgain: true,
  } as any);
  mockNotifications.getExpoPushTokenAsync.mockResolvedValue({ data: 'ExponentPushToken[abc]' } as any);
  mockRegisterPushToken.mockResolvedValue(undefined as any);
});

describe('useSaleNotifications (#1909)', () => {
  it('registers for resale push when ticket/order updates are enabled', async () => {
    const { result } = renderHook(() => useSaleNotifications(true));
    await waitFor(() => expect(result.current.token).toBe('ExponentPushToken[abc]'));
    expect(mockRegisterPushToken).toHaveBeenCalledWith('ExponentPushToken[abc]', expect.any(String));
  });

  it('does not prompt or register when ticket/order updates are disabled', async () => {
    mockStorage.set(
      '@agora/notification_preferences',
      JSON.stringify({ eventReminders: true, ticketUpdates: false, organizerAnnouncements: true }),
    );
    const { result } = renderHook(() => useSaleNotifications(true));

    await waitFor(() => expect(mockStorage.get('@agora/notification_preferences')).toBeTruthy());
    // Give the preferences load and any effect a chance to run.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mockNotifications.getPermissionsAsync).not.toHaveBeenCalled();
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockRegisterPushToken).not.toHaveBeenCalled();
    expect(result.current.token).toBeNull();
  });
});
