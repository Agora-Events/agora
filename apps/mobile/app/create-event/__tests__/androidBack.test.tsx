import React from 'react';
import { Alert, Animated, BackHandler } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import CreateEventIndex from '../index';
import Step1BasicDetails from '../step-1-basics';
import Step2Location from '../step-2-location';
import Step3Tickets from '../step-3-tickets';
import Step4Review from '../step-4-review';
import {
  EVENT_DRAFT_STORAGE_KEY,
  useEventCreationForm,
} from '@/hooks/useEventCreationForm';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockCanGoBack = jest.fn(() => true);
const mockRedirect = jest.fn((_: { href: string }) => null);

let registeredBackCallback: (() => boolean) | null = null;
const mockRemoveSubscription = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    back: mockBack,
    canGoBack: mockCanGoBack,
  }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    const ReactLib = require('react');
    ReactLib.useEffect(() => effect(), [effect]);
  },
  Redirect: (props: { href: string }) => {
    mockRedirect(props);
    return null;
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ token: 'test-token' }),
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

beforeEach(() => {
  jest.clearAllMocks();
  registeredBackCallback = null;
  mockCanGoBack.mockReturnValue(true);
  useEventCreationForm.getState().resetForm();

  jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop: jest.fn(),
    reset: jest.fn(),
  } as unknown as Animated.CompositeAnimation);

  jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((_eventName, handler) => {
      registeredBackCallback = handler as () => boolean;
      return { remove: mockRemoveSubscription };
    });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Event creation wizard Android system-back behavior (#2035)', () => {
  it('returns from Step 2 to Step 1 and preserves location edits on hardware back', () => {
    useEventCreationForm.getState().goToStep(2);
    const { getByPlaceholderText } = render(<Step2Location />);

    fireEvent.changeText(
      getByPlaceholderText('e.g. London Science Center'),
      'Meridian Hall'
    );

    expect(registeredBackCallback).not.toBeNull();
    let handled = false;
    act(() => {
      handled = registeredBackCallback!();
    });

    expect(handled).toBe(true);
    expect(useEventCreationForm.getState().venueName).toBe('Meridian Hall');
    expect(useEventCreationForm.getState().currentStep).toBe(1);
    expect(mockReplace).toHaveBeenCalledWith('/create-event/step-1-basics');
  });

  it('returns from Step 3 to Step 2 and preserves ticket tiers on hardware back', () => {
    useEventCreationForm.getState().goToStep(3);
    const { getByPlaceholderText } = render(<Step3Tickets />);

    fireEvent.changeText(
      getByPlaceholderText('e.g. "General Admission" or "VIP"'),
      'Early Bird'
    );

    let handled = false;
    act(() => {
      handled = registeredBackCallback!();
    });

    expect(handled).toBe(true);
    expect(useEventCreationForm.getState().tiers[0].name).toBe('Early Bird');
    expect(useEventCreationForm.getState().currentStep).toBe(2);
    expect(mockReplace).toHaveBeenCalledWith('/create-event/step-2-location');
  });

  it('returns from Step 4 to Step 3 on hardware back', () => {
    useEventCreationForm.getState().goToStep(4);
    render(<Step4Review />);

    let handled = false;
    act(() => {
      handled = registeredBackCallback!();
    });

    expect(handled).toBe(true);
    expect(useEventCreationForm.getState().currentStep).toBe(3);
    expect(mockReplace).toHaveBeenCalledWith('/create-event/step-3-tickets');
  });

  it('confirms draft retention before exiting on Step 1 hardware back and keeps draft when chosen', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByPlaceholderText } = render(<Step1BasicDetails />);

    fireEvent.changeText(
      getByPlaceholderText('e.g. Stellar Meridian 2026'),
      'Stellar Dev Day'
    );

    let handled = false;
    act(() => {
      handled = registeredBackCallback!();
    });

    expect(handled).toBe(true);
    expect(mockBack).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Leave Event Creation?',
      expect.stringContaining('draft will be retained'),
      expect.any(Array)
    );

    const buttons = alertSpy.mock.calls[0][2]!;
    const keepDraftBtn = buttons.find((b) => b.text === 'Leave & Keep Draft');
    expect(keepDraftBtn).toBeDefined();

    act(() => {
      keepDraftBtn?.onPress?.();
    });

    expect(useEventCreationForm.getState().title).toBe('Stellar Dev Day');
    expect(useEventCreationForm.getState().currentStep).toBe(1);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('allows discarding the draft on Step 1 hardware back', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    useEventCreationForm.getState().setStep1({
      title: 'Unsaved Draft',
      description: 'Notes',
      category: 'Technology',
      eventDate: '2027-05-01',
      eventTime: '10:00',
    });

    render(<Step1BasicDetails />);

    act(() => {
      registeredBackCallback!();
    });

    const buttons = alertSpy.mock.calls[0][2]!;
    const discardBtn = buttons.find((b) => b.text === 'Discard Draft');
    expect(discardBtn).toBeDefined();

    act(() => {
      discardBtn?.onPress?.();
    });

    expect(useEventCreationForm.getState().title).toBe('');
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(EVENT_DRAFT_STORAGE_KEY);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('restores the saved draft and step when re-entering the wizard', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(
      JSON.stringify({
        title: 'Persisted Event',
        description: 'Draft description',
        category: 'Finance',
        eventDate: '2027-06-15',
        eventTime: '14:30',
        locationType: 'physical',
        venueName: 'Expo Center',
        venueAddress: '100 Main St',
        virtualLink: '',
        tiers: [
          {
            id: 'tier-1',
            name: 'VIP',
            priceUsdc: '50',
            quantity: '25',
            saleStart: '2027-05-01',
            saleEnd: '2027-06-14',
          },
        ],
        coverImageUri: null,
        coverImageUrl: null,
        currentStep: 3,
      })
    );

    useEventCreationForm.setState({ hydrated: false, currentStep: 1, title: '' });
    render(<CreateEventIndex />);

    await waitFor(() => {
      expect(mockRedirect).toHaveBeenCalledWith({
        href: '/create-event/step-3-tickets',
      });
    });

    expect(useEventCreationForm.getState().title).toBe('Persisted Event');
    expect(useEventCreationForm.getState().venueName).toBe('Expo Center');
    expect(useEventCreationForm.getState().currentStep).toBe(3);
  });
});
