import React from 'react';
import { Animated } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import Step4Review from '../step-4-review';
import EventDraftPreviewScreen from '../preview';
import { useEventCreationForm } from '@/hooks/useEventCreationForm';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockCanGoBack = jest.fn(() => true);

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: mockReplace,
    canGoBack: mockCanGoBack,
  }),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ token: 'test-token' }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn();
  mockCanGoBack.mockReturnValue(true);
  jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop: jest.fn(),
    reset: jest.fn(),
  } as unknown as Animated.CompositeAnimation);

  useEventCreationForm.getState().resetForm();
  useEventCreationForm.getState().setStep1({
    title: 'Stellar Dev Conference',
    description: 'Deep dive into Soroban smart contracts and mobile wallets.',
    category: 'Technology',
    eventDate: '2026-11-20',
    eventTime: '10:30',
  });
  useEventCreationForm.getState().setStep2({
    locationType: 'physical',
    venueName: 'Meridian Hall',
    venueAddress: '42 Harbor Blvd, San Francisco',
    virtualLink: '',
  });
  useEventCreationForm.getState().setTiers([
    {
      id: 'tier-ga',
      name: 'General Admission',
      priceUsdc: '25.00',
      quantity: '150',
      saleStart: '2026-10-01',
      saleEnd: '2026-11-19',
    },
    {
      id: 'tier-vip',
      name: 'VIP Pass',
      priceUsdc: '90.00',
      quantity: '30',
      saleStart: '2026-10-01',
      saleEnd: '2026-11-19',
    },
  ]);
  useEventCreationForm.getState().setCoverImageUri('file:///draft-cover.jpg');
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Organizer event draft preview (#2028)', () => {
  it('opens the read-only preview from the final review step without publishing', () => {
    const { getByTestId } = render(<Step4Review />);
    fireEvent.press(getByTestId('review-preview-draft-button'));

    expect(mockPush).toHaveBeenCalledWith('/create-event/preview');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('displays current draft dates, location, tiers, and cover image without publishing or creating inventory', () => {
    const { getByTestId, getByText } = render(<EventDraftPreviewScreen />);

    expect(getByTestId('draft-preview-banner')).toBeTruthy();
    expect(getByTestId('draft-preview-title')).toHaveTextContent('Stellar Dev Conference');
    expect(getByTestId('draft-preview-price')).toHaveTextContent('From 25.00 USDC');
    expect(getByTestId('draft-preview-capacity')).toHaveTextContent(
      '180 tickets planned across 2 tiers'
    );
    expect(getByTestId('draft-preview-datetime')).toHaveTextContent(/10:30/);
    expect(getByTestId('draft-preview-location')).toHaveTextContent(
      'Meridian Hall, 42 Harbor Blvd, San Francisco'
    );
    expect(getByTestId('draft-preview-description')).toHaveTextContent(
      'Deep dive into Soroban smart contracts and mobile wallets.'
    );
    expect(getByTestId('draft-preview-cover-image').props.source).toEqual({
      uri: 'file:///draft-cover.jpg',
    });
    expect(getByText('General Admission')).toBeTruthy();
    expect(getByText('VIP Pass')).toBeTruthy();

    // Previewing never triggers any network publish or inventory creation call
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('routes cleanly back to edit steps and preserves draft changes when returning to preview', () => {
    const { getByTestId, rerender } = render(<EventDraftPreviewScreen />);

    fireEvent.press(getByTestId('draft-preview-edit-location'));
    expect(mockPush).toHaveBeenCalledWith('/create-event/step-2-location');
    expect(useEventCreationForm.getState().title).toBe('Stellar Dev Conference');

    // Simulate organizer updating draft location and returning to preview
    act(() => {
      useEventCreationForm.getState().setStep2({
        locationType: 'virtual',
        venueName: '',
        venueAddress: '',
        virtualLink: 'https://live.agora.events/dev-conf',
      });
    });

    rerender(<EventDraftPreviewScreen />);
    expect(getByTestId('draft-preview-location')).toHaveTextContent(
      'https://live.agora.events/dev-conf'
    );
    expect(getByTestId('draft-preview-title')).toHaveTextContent('Stellar Dev Conference');

    // Back to review button navigates cleanly without losing draft
    fireEvent.press(getByTestId('draft-preview-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(useEventCreationForm.getState().title).toBe('Stellar Dev Conference');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
