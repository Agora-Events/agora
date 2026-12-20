import React from 'react';
import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import DynamicQrView, { classifyQrGenerationError } from '../DynamicQrView';
import { generateRotatingPayload } from '@/lib/crypto';

jest.mock('react-native-qrcode-svg', () => {
  const { Text } = require('react-native');
  return function MockQRCode({ value }: { value: string }) {
    return <Text testID="mock-qr-svg">{value}</Text>;
  };
});

jest.mock('@/lib/crypto', () => ({
  PAYLOAD_WINDOW_S: 15,
  generateRotatingPayload: jest.fn(),
}));

const mockGenerate = generateRotatingPayload as jest.MockedFunction<typeof generateRotatingPayload>;
const dummyKey = new Uint8Array(64);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('DynamicQrView QR generation error recovery (#2031)', () => {
  it('classifies retry, reconnect, and contact_support failure guidance', () => {
    expect(classifyQrGenerationError(new Error('Invalid secret key length (expected 64 bytes)')).category).toBe(
      'contact_support'
    );
    expect(classifyQrGenerationError(new Error('Device clock sync unavailable')).category).toBe(
      'reconnect'
    );
    expect(classifyQrGenerationError(new Error('Transient encoder error')).category).toBe('retry');
  });

  it('clears any previously active QR payload immediately if a subsequent rotation fails', () => {
    mockGenerate
      .mockReturnValueOnce('payload-window-1')
      .mockImplementationOnce(() => {
        throw new Error('Clock sync failed while rotating');
      });

    const { getByTestId, queryByTestId, getByText } = render(
      <DynamicQrView ticketId="ticket-1" secretKey={dummyKey} />
    );

    expect(getByTestId('mock-qr-svg').props.children).toBe('payload-window-1');

    act(() => {
      jest.advanceTimersByTime(7500);
    });

    // Old payload MUST NOT remain presented as current
    expect(queryByTestId('mock-qr-svg')).toBeNull();
    expect(getByTestId('qr-error-state')).toBeTruthy();
    expect(getByTestId('qr-not-scannable-badge')).toBeTruthy();
    expect(getByTestId('qr-error-category')).toHaveTextContent(/Reconnect and retry/i);
  });

  it('shows contact support action for credential/key failures', () => {
    const onContactSupport = jest.fn();
    mockGenerate.mockImplementationOnce(() => {
      throw new Error('Secret key must be 64 bytes');
    });

    const { getByTestId } = render(
      <DynamicQrView
        ticketId="ticket-1"
        secretKey={dummyKey}
        onContactSupport={onContactSupport}
      />
    );

    expect(getByTestId('qr-not-scannable-badge')).toBeTruthy();
    fireEvent.press(getByTestId('qr-contact-support-button'));
    expect(onContactSupport).toHaveBeenCalledTimes(1);
  });

  it('recovers on retry, resumes rotation, and announces the active QR state to accessibility services', () => {
    const announceSpy = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});

    mockGenerate
      .mockImplementationOnce(() => {
        throw new Error('Temporary QR encoding error');
      })
      .mockReturnValueOnce('payload-recovered-1')
      .mockReturnValueOnce('payload-recovered-2');

    const onPayloadChange = jest.fn();
    const { getByTestId, queryByTestId, getByText } = render(
      <DynamicQrView
        ticketId="ticket-1"
        secretKey={dummyKey}
        onPayloadChange={onPayloadChange}
      />
    );

    expect(getByTestId('qr-error-state')).toBeTruthy();
    expect(queryByTestId('mock-qr-svg')).toBeNull();

    // Retry recovers and announces active QR
    fireEvent.press(getByTestId('qr-retry-button'));

    expect(queryByTestId('qr-error-state')).toBeNull();
    expect(getByTestId('mock-qr-svg').props.children).toBe('payload-recovered-1');
    expect(getByTestId('qr-active-container').props.accessibilityLabel).toContain(
      'Active ticket QR code'
    );
    expect(getByText(/QR Restored/i)).toBeTruthy();
    expect(announceSpy).toHaveBeenCalledWith(
      'Ticket QR code is active and ready to scan.'
    );

    // Rotation continues automatically after recovery
    act(() => {
      jest.advanceTimersByTime(7500);
    });

    expect(getByTestId('mock-qr-svg').props.children).toBe('payload-recovered-2');
    expect(onPayloadChange).toHaveBeenLastCalledWith('payload-recovered-2');
  });
});
