import React from 'react';
import { act, render, fireEvent } from '@testing-library/react-native';
import CheckoutCompleteScreen from '../complete';
import type { CheckoutReceipt } from '@/types/checkout';

/**
 * Issue #1005 acceptance criterion: "Upon success, the UI navigates to a
 * completion screen displaying the purchase receipt."
 */

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

let mockParams: Record<string, string | undefined> = {};
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ replace: mockReplace }),
}));

const receipt: CheckoutReceipt = {
  ticketId: 'ticket-abc123',
  paymentId: 'pay-evt-1-abc123',
  eventId: 'evt-1',
  eventTitle: 'Stellar Meridian 2026',
  tierName: 'General Admission',
  quantity: 2,
  unitPriceUsdc: 25,
  platformFeeUsdc: 1.25,
  totalPaidUsdc: 50,
  approvalTxHash: 'approval-hash',
  paymentTxHash: 'payment-hash',
  buyerPublicKey: 'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ',
  completedAt: '2026-07-28T12:00:00.000Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { receipt: JSON.stringify(receipt) };
});

describe('CheckoutCompleteScreen', () => {
  it('renders the receipt details and a plural ticket count message', () => {
    const { getByText, getAllByText } = render(<CheckoutCompleteScreen />);

    expect(getByText('Purchase complete')).toBeTruthy();
    expect(getByText('Your 2 tickets have been secured.')).toBeTruthy();
    expect(getAllByText('Stellar Meridian 2026').length).toBeGreaterThanOrEqual(1);
    expect(getByText('ticket-abc123')).toBeTruthy();
  });

  it('uses singular phrasing for a single-ticket purchase', () => {
    mockParams = { receipt: JSON.stringify({ ...receipt, quantity: 1 }) };
    const { getByText, queryByText } = render(<CheckoutCompleteScreen />);

    expect(getByText('Your ticket has been secured.')).toBeTruthy();
    expect(queryByText(/tickets have been secured/)).toBeNull();
  });

  it('navigates to /ticket/[id] with the receipt ticket id when "View My Tickets" is pressed', () => {
    const { getByTestId } = render(<CheckoutCompleteScreen />);
    fireEvent.press(getByTestId('checkout-complete-view-tickets'));

    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/ticket/[id]',
      params: { id: 'ticket-abc123' },
    });
  });

  it('navigates back to Discover when "Back to Events" is pressed', () => {
    const { getByTestId } = render(<CheckoutCompleteScreen />);
    fireEvent.press(getByTestId('checkout-complete-back-to-events'));

    expect(mockReplace).toHaveBeenCalledWith('/(tabs)/discover');
  });

  it('shows a fallback state instead of crashing when the receipt param is missing', () => {
    mockParams = {};
    const { getByText, queryByText } = render(<CheckoutCompleteScreen />);

    expect(getByText("We couldn't find your receipt.")).toBeTruthy();
    expect(queryByText('Purchase complete')).toBeNull();
  });

  it('renders a partial receipt with a copyable reference and no buyer wallet', async () => {
    mockParams = {
      receipt: JSON.stringify({ ticketId: 'ticket-partial', eventTitle: 'A Smaller Event' }),
    };
    const { getByText, getByTestId, queryByText } = render(<CheckoutCompleteScreen />);

    expect(getByText('A Smaller Event')).toBeTruthy();
    expect(getByText('Ticket tier unavailable × 1')).toBeTruthy();
    await act(async () => {
      fireEvent.press(getByTestId('order-reference'));
    });
    expect(require('expo-clipboard').setStringAsync).toHaveBeenCalledWith('ticket-partial');
    expect(queryByText(/Buyer wallet/)).toBeNull();
  });

  it('shows the fallback state when the receipt param is malformed JSON', () => {
    mockParams = { receipt: '{not valid json' };
    const { getByText } = render(<CheckoutCompleteScreen />);
    expect(getByText("We couldn't find your receipt.")).toBeTruthy();
  });

  it('lets the buyer navigate away from the fallback state too', () => {
    mockParams = {};
    const { getByTestId } = render(<CheckoutCompleteScreen />);
    fireEvent.press(getByTestId('checkout-complete-back-to-events'));
    expect(mockReplace).toHaveBeenCalledWith('/(tabs)/discover');
  });
});
