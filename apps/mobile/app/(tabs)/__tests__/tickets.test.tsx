import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import TicketsScreen from '../tickets';
import { fetchAttendeeTickets } from '@/services/ticketService';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
}));

jest.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    theme: {
      background: '#000',
      cardBackground: '#111',
      border: '#222',
      text: '#fff',
      icon: '#aaa',
      successBadgeBackground: '#030',
      successBadgeText: '#0f0',
    },
    palette: { primaryYellow: '#ff0' },
  }),
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: jest.fn(() => jest.fn()),
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/services/ticketService', () => ({
  ...jest.requireActual('@/services/ticketService'),
  fetchAttendeeTickets: jest.fn(),
  getCachedAttendeeTickets: jest.fn().mockResolvedValue(null),
}));

const mockFetchTickets = fetchAttendeeTickets as jest.MockedFunction<typeof fetchAttendeeTickets>;

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchTickets.mockResolvedValue([
    {
      id: 'ticket-2',
      eventId: 'event-1',
      eventTitle: 'Stellar Summit',
      date: 'Oct 15, 2026',
      seat: 'VIP',
      txHash: 'hash-2',
    },
    {
      id: 'ticket-1',
      eventId: 'event-1',
      eventTitle: 'Stellar Summit',
      date: 'Oct 15, 2026',
      seat: 'General Admission',
      txHash: 'hash-1',
      quantity: 2,
    },
  ]);
});

describe('TicketsScreen', () => {
  it('groups tickets accessibly, shows their date and total count, and opens ticket details', async () => {
    const { getByLabelText, getByTestId, getAllByTestId, queryAllByTestId } = render(
      <TicketsScreen />
    );
    const eventGroup = await waitFor(() =>
      getByLabelText('Stellar Summit, Oct 15, 2026, 3 tickets')
    );

    expect(eventGroup.props.accessibilityState.expanded).toBe(true);
    expect(queryAllByTestId('ticket-card')).toHaveLength(2);
    expect(getAllByTestId('ticket-card')[0].props.accessibilityLabel).toContain('ticket-1');

    fireEvent.press(getByTestId('tickets-view-toggle'));
    expect(queryAllByTestId('ticket-card')).toHaveLength(2);

    fireEvent.press(getAllByTestId('ticket-card')[0]);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ticket/[id]',
      params: { id: 'ticket-1' },
    });
  });

  it('allows event groups to be collapsed and reopened', async () => {
    const { getByLabelText, queryAllByTestId } = render(<TicketsScreen />);
    const eventGroup = await waitFor(() =>
      getByLabelText('Stellar Summit, Oct 15, 2026, 3 tickets')
    );

    fireEvent.press(eventGroup);
    expect(queryAllByTestId('ticket-card')).toHaveLength(0);
    expect(
      getByLabelText('Stellar Summit, Oct 15, 2026, 3 tickets').props.accessibilityState.expanded
    ).toBe(false);

    fireEvent.press(getByLabelText('Stellar Summit, Oct 15, 2026, 3 tickets'));
    expect(queryAllByTestId('ticket-card')).toHaveLength(2);
  });

  it('keeps the empty state when no tickets are returned', async () => {
    mockFetchTickets.mockResolvedValueOnce([]);

    const { findByText } = render(<TicketsScreen />);

    expect(await findByText("You don't have any tickets yet.")).toBeTruthy();
  });

  it('keeps cached tickets visible with a retry banner when refresh fails offline', async () => {
    mockFetchTickets.mockRejectedValueOnce(new Error('You are currently offline.'));

    const { findByTestId, findByLabelText } = render(<TicketsScreen />);

    expect(await findByTestId('network-error-banner')).toBeTruthy();
    expect(await findByLabelText('Stellar Meridian 2026, Oct 15, 2026, 1 ticket')).toBeTruthy();
  });
});
