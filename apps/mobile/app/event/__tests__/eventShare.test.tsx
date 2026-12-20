import React from 'react';
import { Alert, Share } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import EventDetailsScreen from '../[id]';
import {
  buildCanonicalEventUrl,
  resolveEventSharePayload,
  sanitizeEventShareUrl,
  shareEvent,
} from '@/services/eventShare';

const VALID_EVENT_ID = '22222222-2222-4222-8222-222222222222';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: VALID_EVENT_ID }),
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    const ReactLib = require('react');
    ReactLib.useEffect(() => effect(), [effect]);
  },
  Redirect: () => null,
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    token: 'secret-jwt-token',
    user: { walletAddress: 'GSECRETWALLETADDRESS1234567890' },
  }),
}));

jest.mock('@/hooks/useLiveTicketInventory', () => ({
  useLiveTicketInventory: ({ tiers }: { tiers: unknown[] }) => ({
    tiers,
    isLive: false,
  }),
}));

jest.mock('@/services/marketplaceApi', () => ({
  fetchWaitlistEntry: jest.fn().mockResolvedValue(null),
  joinWaitlist: jest.fn(),
  leaveWaitlist: jest.fn(),
  MarketplaceApiError: class extends Error {
    status = 409;
  },
}));

jest.mock('@/components/LikeableBanner', () => {
  const { View } = require('react-native');
  return function MockBanner({ children }: { children: React.ReactNode }) {
    return <View>{children}</View>;
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('eventShare service (#2032)', () => {
  it('builds a canonical public event URL compatible with universal/app links', () => {
    expect(buildCanonicalEventUrl(VALID_EVENT_ID)).toBe(
      `https://agora.events/events/${VALID_EVENT_ID}`
    );
    expect(buildCanonicalEventUrl('not-a-uuid')).toBeNull();
    expect(buildCanonicalEventUrl(VALID_EVENT_ID, 'javascript:alert(1)')).toBeNull();
  });

  it('sanitizes share URLs by stripping query params and hash fragments and rejecting malformed URLs', () => {
    expect(
      sanitizeEventShareUrl(
        `https://agora.events/events/${VALID_EVENT_ID}?wallet=GABC123&ticket=T-99#secret`
      )
    ).toBe(`https://agora.events/events/${VALID_EVENT_ID}`);
    expect(sanitizeEventShareUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeEventShareUrl('not a url')).toBeNull();
    expect(sanitizeEventShareUrl('https://agora.events/')).toBeNull();
    expect(sanitizeEventShareUrl('')).toBeNull();
  });

  it('uses backend share link when valid and never leaks attendee, wallet, or ticket info', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: {
          title: 'Stellar Meridian 2026',
          url: `https://agora.events/events/${VALID_EVENT_ID}?ref=wallet_GABC&ticket_id=T-1`,
        },
      }),
    });

    const payload = await resolveEventSharePayload(VALID_EVENT_ID, 'Fallback Title');
    expect(payload).toEqual({
      title: 'Stellar Meridian 2026',
      url: `https://agora.events/events/${VALID_EVENT_ID}`,
      message: `Stellar Meridian 2026\nhttps://agora.events/events/${VALID_EVENT_ID}`,
    });
    expect(payload?.message).not.toContain('wallet');
    expect(payload?.message).not.toContain('ticket');
    expect(payload?.message).not.toContain('secret-jwt');
  });

  it('falls back safely to canonical URL when backend returns a malformed share URL', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { url: '://bad-url' } }),
    });

    const payload = await resolveEventSharePayload(VALID_EVENT_ID, 'Agora Event');
    expect(payload?.url).toBe(`https://agora.events/events/${VALID_EVENT_ID}`);
  });

  it('handles unavailable/malformed event URLs without crashing', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('network down'));
    const shareSpy = jest.spyOn(Share, 'share');

    const result = await shareEvent('invalid-id', 'Broken Event');
    expect(result.status).toBe('error');
    expect(result.errorMessage).toContain('valid share link');
    expect(shareSpy).not.toHaveBeenCalled();
  });
});

describe('EventDetailsScreen native share button (#2032)', () => {
  it('opens the native share sheet with canonical public URL and no private data', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: {
          title: 'Agora Event',
          url: `https://agora.events/events/${VALID_EVENT_ID}`,
        },
      }),
    });
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValueOnce({ action: Share.sharedAction });

    const { getByTestId } = render(<EventDetailsScreen />);
    fireEvent.press(getByTestId('event-share-button'));

    await waitFor(() => {
      expect(shareSpy).toHaveBeenCalledTimes(1);
    });

    const [content] = shareSpy.mock.calls[0];
    const serialized = JSON.stringify(content);
    expect(serialized).toContain(`https://agora.events/events/${VALID_EVENT_ID}`);
    expect(serialized).not.toContain('secret-jwt-token');
    expect(serialized).not.toContain('GSECRETWALLETADDRESS');
  });

  it('shows a non-crashing error state if Share.share rejects', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    jest.spyOn(Share, 'share').mockRejectedValueOnce(new Error('Share unavailable'));
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    const { getByTestId, findByTestId } = render(<EventDetailsScreen />);
    fireEvent.press(getByTestId('event-share-button'));

    expect(await findByTestId('event-share-error')).toBeTruthy();
    expect(alertSpy).toHaveBeenCalledWith(
      'Unable to Share',
      expect.stringContaining('Unable to open the share sheet')
    );
  });
});
