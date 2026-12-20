import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import EditPublishedEventScreen from '../edit-event/[id]';
import {
  canEditEvent,
  computeChangedEventFields,
  organizerApi,
  type EditableEventDetails,
} from '@/services/organizerApi';

const EVENT_ID = '44444444-4444-4444-8444-444444444444';
const OWNER_WALLET = 'GOWNERWALLET11111111111111111111111111111111111111111111';
const STAFF_WALLET = 'GSTAFFWALLET22222222222222222222222222222222222222222222';
const OTHER_WALLET = 'GOTHERWALLET33333333333333333333333333333333333333333333';

let mockCurrentWallet: string | null = OWNER_WALLET;
const mockBack = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue('mock-auth-token'),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: EVENT_ID }),
  useRouter: () => ({ back: mockBack }),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: mockCurrentWallet ? { walletAddress: mockCurrentWallet } : null,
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

const sampleEvent: EditableEventDetails = {
  id: EVENT_ID,
  title: 'Stellar Meridian 2026',
  description: 'Original event description.',
  location: 'Old Convention Center, London',
  start_time: '2026-10-15T09:00:00.000Z',
  end_time: '2026-10-15T17:00:00.000Z',
  category: 'Technology',
  organizer_wallet: OWNER_WALLET,
  authorized_staff_wallets: [STAFF_WALLET],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCurrentWallet = OWNER_WALLET;
  jest.spyOn(organizerApi, 'getEditableEvent').mockResolvedValue(sampleEvent);
  jest.spyOn(organizerApi, 'updateEventDetails').mockImplementation(async (_id, patch) => ({
    ...sampleEvent,
    ...patch,
  }));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('organizerApi edit helpers (#2029)', () => {
  it('authorizes only the owning organizer or explicitly authorized staff', () => {
    expect(canEditEvent(sampleEvent, OWNER_WALLET)).toBe(true);
    expect(canEditEvent(sampleEvent, STAFF_WALLET)).toBe(true);
    expect(canEditEvent(sampleEvent, OTHER_WALLET)).toBe(false);
    expect(canEditEvent(sampleEvent, null)).toBe(false);
  });

  it('computes exact changed field labels', () => {
    const changed = computeChangedEventFields(
      {
        title: 'A',
        description: 'Desc',
        location: 'Old Hall',
        start_time: '2026-10-15T09:00:00.000Z',
        end_time: null,
        category: 'Technology',
      },
      {
        title: 'A',
        description: 'Updated Desc',
        location: 'New Hall',
        start_time: '2026-10-15T10:00:00.000Z',
        end_time: null,
        category: 'Technology',
      }
    );
    expect(changed).toEqual(['Description', 'Venue / Location', 'Start Date & Time']);
  });
});

describe('EditPublishedEventScreen (#2029)', () => {
  it('blocks unauthorized users from editing the event', async () => {
    mockCurrentWallet = OTHER_WALLET;

    const { findByTestId, queryByTestId } = render(<EditPublishedEventScreen />);

    expect(await findByTestId('edit-event-unauthorized')).toBeTruthy();
    expect(queryByTestId('edit-event-form')).toBeNull();
    expect(organizerApi.updateEventDetails).not.toHaveBeenCalled();
  });

  it('allows an explicitly authorized staff member to load and edit the event', async () => {
    mockCurrentWallet = STAFF_WALLET;

    const { findByTestId } = render(<EditPublishedEventScreen />);
    expect(await findByTestId('edit-event-form')).toBeTruthy();
    expect((await findByTestId('edit-event-title-input')).props.value).toBe(
      'Stellar Meridian 2026'
    );
  });

  it('loads existing values, preserves unsaved changes on save error, and reports changed fields on success', async () => {
    const updateSpy = jest
      .spyOn(organizerApi, 'updateEventDetails')
      .mockRejectedValueOnce(new Error('Temporary server error'))
      .mockImplementationOnce(async (_id, patch) => ({
        ...sampleEvent,
        ...patch,
      }));

    const { findByTestId, getByTestId } = render(<EditPublishedEventScreen />);

    // Existing values load before editing
    const locationInput = await findByTestId('edit-event-location-input');
    const descriptionInput = getByTestId('edit-event-description-input');
    expect(locationInput.props.value).toBe('Old Convention Center, London');
    expect(descriptionInput.props.value).toBe('Original event description.');

    // Modify venue and description
    fireEvent.changeText(locationInput, 'London Science Center, Hall B');
    fireEvent.changeText(descriptionInput, 'Updated schedule and keynote lineup.');

    // First save fails — unsaved edits MUST be preserved
    fireEvent.press(getByTestId('edit-event-save-button'));
    const errBanner = await findByTestId('edit-event-save-error');
    expect(errBanner).toHaveTextContent(/unsaved edits have been kept/i);
    expect(getByTestId('edit-event-location-input').props.value).toBe(
      'London Science Center, Hall B'
    );
    expect(getByTestId('edit-event-description-input').props.value).toBe(
      'Updated schedule and keynote lineup.'
    );

    // Retry save succeeds — details refresh and changed fields are clearly indicated
    fireEvent.press(getByTestId('edit-event-save-button'));
    const successBanner = await findByTestId('edit-event-save-success');
    expect(successBanner).toHaveTextContent('Updated fields: Description, Venue / Location');

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(2);
    });
    expect(getByTestId('edit-event-location-input').props.value).toBe(
      'London Science Center, Hall B'
    );
  });
});
