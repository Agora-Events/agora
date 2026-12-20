import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import QrScannerScreen from '../qrScanner';

let mockIsFocused = true;
let mockPermission: { granted: boolean; canAskAgain?: boolean } | null = {
  granted: true,
  canAskAgain: true,
};
const mockRequestPermission = jest.fn();
const mockReplace = jest.fn();
let latestCameraProps: {
  onCameraReady?: () => void;
  onError?: (err: unknown) => void;
  enableTorch?: boolean;
} | null = null;
let appStateListener: ((state: AppStateStatus) => void) | null = null;

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockIsFocused,
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace }),
}));

jest.mock('expo-camera', () => {
  const { View } = require('react-native');
  return {
    useCameraPermissions: () => [mockPermission, mockRequestPermission],
    CameraView: (props: Record<string, unknown>) => {
      latestCameraProps = props as typeof latestCameraProps;
      return <View testID={props.testID as string} />;
    },
  };
});

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Error: 'error', Warning: 'warning' },
}));

jest.mock('@/services/organizerApi', () => ({
  organizerApi: {
    scanTicket: jest.fn(),
    lookupTicket: jest.fn(),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockIsFocused = true;
  mockPermission = { granted: true, canAskAgain: true };
  latestCameraProps = null;
  appStateListener = null;

  Object.defineProperty(AppState, 'currentState', {
    value: 'active',
    configurable: true,
  });

  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateListener = handler;
    return { remove: jest.fn() };
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('QrScannerScreen camera lifecycle (#2027)', () => {
  it('pauses camera capture when the screen loses focus and resumes cleanly when refocused', () => {
    const { getByTestId, queryByTestId, rerender, getByText } = render(<QrScannerScreen />);

    expect(getByTestId('scanner-camera-view')).toBeTruthy();
    act(() => {
      latestCameraProps?.onCameraReady?.();
    });
    expect(queryByTestId('scanner-camera-resuming')).toBeNull();

    // Navigate away -> loses focus -> camera unmounts and paused UI appears
    mockIsFocused = false;
    rerender(<QrScannerScreen />);
    expect(queryByTestId('scanner-camera-view')).toBeNull();
    expect(getByTestId('scanner-camera-paused')).toBeTruthy();
    expect(getByText(/screen is inactive/i)).toBeTruthy();

    // Return to focused scanner -> camera remounts with clear resuming overlay until ready
    mockIsFocused = true;
    rerender(<QrScannerScreen />);
    expect(getByTestId('scanner-camera-view')).toBeTruthy();
    expect(getByTestId('scanner-camera-resuming')).toBeTruthy();
    expect(getByText('Resuming camera…')).toBeTruthy();

    act(() => {
      latestCameraProps?.onCameraReady?.();
    });
    expect(queryByTestId('scanner-camera-resuming')).toBeNull();
  });

  it('pauses camera capture and turns off torch when the app backgrounds', () => {
    const { getByTestId, queryByTestId, getByLabelText, getByText } = render(<QrScannerScreen />);

    act(() => {
      latestCameraProps?.onCameraReady?.();
    });

    // Turn torch on while active
    fireEvent.press(getByLabelText('Turn torch on'));
    expect(latestCameraProps?.enableTorch).toBe(true);

    // App goes to background
    act(() => {
      appStateListener?.('background');
    });

    expect(queryByTestId('scanner-camera-view')).toBeNull();
    expect(getByTestId('scanner-camera-paused')).toBeTruthy();
    expect(getByText(/in the background/i)).toBeTruthy();

    // Returning to foreground resumes camera with torch safely off
    act(() => {
      appStateListener?.('active');
    });
    expect(getByTestId('scanner-camera-view')).toBeTruthy();
    expect(latestCameraProps?.enableTorch).toBe(false);
  });

  it('keeps permission denial clearly visible without rendering a blank scanner', () => {
    mockPermission = { granted: false, canAskAgain: true };

    const { getByTestId, queryByTestId, getByText } = render(<QrScannerScreen />);

    expect(queryByTestId('scanner-camera-view')).toBeNull();
    expect(getByTestId('scanner-permission-denied')).toBeTruthy();
    expect(getByText('Camera Permission Required')).toBeTruthy();
    expect(getByText('Grant Camera Access')).toBeTruthy();
  });

  it('surfaces resume errors visibly with retry and dashboard recovery instead of a blank screen', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { getByTestId, queryByTestId, getByText } = render(<QrScannerScreen />);

    act(() => {
      latestCameraProps?.onCameraReady?.();
    });

    // Background and return to foreground, then camera fails to resume
    act(() => {
      appStateListener?.('background');
    });
    act(() => {
      appStateListener?.('active');
    });
    act(() => {
      latestCameraProps?.onError?.(new Error('Camera hardware busy'));
    });

    expect(queryByTestId('scanner-camera-view')).toBeNull();
    expect(getByTestId('scanner-camera-error')).toBeTruthy();
    expect(getByText('Camera Unavailable')).toBeTruthy();
    expect(getByText('Retry Camera')).toBeTruthy();
    expect(getByText('Go to Dashboard')).toBeTruthy();

    // Retry re-mounts the camera
    fireEvent.press(getByText('Retry Camera'));
    expect(getByTestId('scanner-camera-view')).toBeTruthy();
    warnSpy.mockRestore();
  });
});
