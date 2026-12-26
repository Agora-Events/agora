import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import DiscoverScreen from '@/app/(tabs)/discover';

const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStorage.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStorage.delete(key);
    }),
  },
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: false }),
}));

jest.mock('@/hooks/useEventCreationForm', () => ({
  useEventCreationForm: (selector: (state: any) => unknown) =>
    selector({ resetForm: jest.fn(), goToStep: jest.fn() }),
}));

const mockUseDiscoverEvents = jest.fn();
jest.mock('@/hooks/useDiscoverEvents', () => ({
  useDiscoverEvents: (filters: unknown) => mockUseDiscoverEvents(filters),
}));

const lastFilters = () => mockUseDiscoverEvents.mock.calls.at(-1)?.[0] ?? {};

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockUseDiscoverEvents.mockReturnValue({
    events: [],
    isLoading: false,
    isRefreshing: false,
    isOffline: false,
    error: null,
    refetch: jest.fn(),
  });
});

describe('Discover date and price filters (#1903, #1904)', () => {
  it('applies a valid date range and blocks a reversed range with feedback', async () => {
    const { getByTestId } = render(<DiscoverScreen />);
    await waitFor(() => expect(getByTestId('date-from-input')).toBeTruthy());

    fireEvent.changeText(getByTestId('date-from-input'), '2026-12-01');
    fireEvent.changeText(getByTestId('date-to-input'), '2026-12-05');
    await waitFor(() =>
      expect(lastFilters()).toMatchObject({ dateFrom: '2026-12-01', dateTo: '2026-12-05' }),
    );

    fireEvent.changeText(getByTestId('date-to-input'), '2026-11-01');
    await waitFor(() => expect(getByTestId('date-range-error')).toBeTruthy());
    expect(lastFilters()).toMatchObject({ dateFrom: undefined, dateTo: undefined });
  });

  it('applies price filters, rejects reversed prices, and clears back to unfiltered', async () => {
    const { getByTestId } = render(<DiscoverScreen />);
    await waitFor(() => expect(getByTestId('min-price-input')).toBeTruthy());

    fireEvent.changeText(getByTestId('min-price-input'), '25');
    fireEvent.changeText(getByTestId('max-price-input'), '75');
    await waitFor(() =>
      expect(lastFilters()).toMatchObject({ minPrice: 25, maxPrice: 75 }),
    );

    fireEvent.press(getByTestId('free-only-toggle'));
    await waitFor(() => expect(lastFilters()).toMatchObject({ freeOnly: true }));

    fireEvent.changeText(getByTestId('min-price-input'), '100');
    fireEvent.changeText(getByTestId('max-price-input'), '50');
    await waitFor(() => expect(getByTestId('price-range-error')).toBeTruthy());
    expect(lastFilters()).toMatchObject({ minPrice: undefined, maxPrice: undefined });

    fireEvent.press(getByTestId('clear-price-filters'));
    await waitFor(() =>
      expect(lastFilters()).toMatchObject({
        freeOnly: false,
        minPrice: undefined,
        maxPrice: undefined,
      }),
    );
    expect(getByTestId('min-price-input').props.value).toBe('');
    expect(getByTestId('max-price-input').props.value).toBe('');
  });
});
