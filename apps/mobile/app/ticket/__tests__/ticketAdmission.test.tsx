import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import TicketDetailsScreen from '../[id]';
import { getTicket } from '@/services/paymentsApi';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: VALID_UUID }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    const ReactLib = require('react');
    ReactLib.useEffect(() => effect(), [effect]);
  },
}));

jest.mock('@/services/paymentsApi', () => ({
  getTicket: jest.fn(),
}));

jest.mock('@/services/ticketService', () => ({
  fetchTransferHistory: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/services/ticketVault', () => ({
  getTicketSecret: jest.fn().mockResolvedValue(null),
}));

jest.mock('@/services/ticketPasses', () => ({
  createTicketPass: jest.fn(),
}));

jest.mock('@/services/stellar', () => ({
  StellarWalletManager: { getSecretKey: jest.fn().mockResolvedValue(null) },
}));

jest.mock('@/hooks/useBiometricAuth', () => ({
  useBiometricAuth: () => ({
    state: 'idle',
    errorMessage: null,
    authenticate: jest.fn(),
    reset: jest.fn(),
  }),
}));

jest.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    theme: {
      background: '#0F0F10',
      cardBackground: '#1E1E20',
      border: '#2C2C2E',
      text: '#FFFFFF',
      icon: '#8E8E93',
      inputBackground: '#1E1E20',
      inputBorder: '#2C2C2E',
      placeholder: '#8E8E93',
    },
    palette: { primaryYellow: '#FFD60A', accentRed: '#FF3B30' },
  }),
}));

const mockGetTicket = getTicket as jest.MockedFunction<typeof getTicket>;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('TicketDetailsScreen tier and admission details (#2034)', () => {
  it('renders actual tier, seat, and admission notes with accessible labeling', async () => {
    mockGetTicket.mockResolvedValueOnce({
      id: VALID_UUID,
      paymentId: 'pay-1',
      status: 'active',
      eventTitle: 'Stellar Meridian 2026',
      ticketTierName: 'VIP All-Access',
      eventStartTime: '2026-10-15T18:00:00.000Z',
      seat: 'Section B, Seat 4',
      entryGate: 'Gate C',
      admissionWindow: 'Doors open 5:30 PM',
      admissionNotes: 'Bring government-issued ID for VIP wristband pickup.',
    });

    const { findByTestId, getByText } = render(<TicketDetailsScreen />);

    expect(await findByTestId('ticket-detail-tier')).toBeTruthy();
    expect(getByText('VIP All-Access')).toBeTruthy();
    expect(getByText('Section B, Seat 4')).toBeTruthy();

    const admission = await findByTestId('ticket-detail-admission');
    expect(admission.props.accessibilityLabel).toContain('Gate Gate C');
    expect(admission.props.accessibilityLabel).toContain('Doors open 5:30 PM');
    expect(getByText('Bring government-issued ID for VIP wristband pickup.')).toBeTruthy();
  });

  it('omits missing optional tier, seat, and admission fields cleanly without placeholder text', async () => {
    mockGetTicket.mockResolvedValueOnce({
      id: VALID_UUID,
      paymentId: 'pay-2',
      status: 'active',
      eventTitle: 'Community Meetup',
      ticketTierName: null,
      eventStartTime: '2026-10-15T18:00:00.000Z',
      seat: null,
      entryGate: null,
      admissionWindow: null,
      admissionNotes: null,
    });

    const { findByText, queryByTestId, queryByText } = render(<TicketDetailsScreen />);

    expect(await findByText('Community Meetup')).toBeTruthy();
    await waitFor(() => {
      expect(queryByTestId('ticket-detail-tier')).toBeNull();
      expect(queryByTestId('ticket-detail-seat')).toBeNull();
      expect(queryByTestId('ticket-detail-admission')).toBeNull();
      expect(queryByText('Ticket tier unavailable')).toBeNull();
    });
  });
});
