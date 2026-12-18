import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearCheckoutDraft, loadCheckoutDraft, saveCheckoutDraft } from '../checkoutDraft';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    __store: store,
  };
});

const storage = AsyncStorage as typeof AsyncStorage & { __store: Map<string, string> };

beforeEach(() => {
  storage.__store.clear();
  jest.clearAllMocks();
});

describe('checkout drafts', () => {
  it('restores a non-sensitive selection only for its event and account', async () => {
    await saveCheckoutDraft('wallet-a', {
      eventId: 'event-a',
      tierId: 'tier-vip',
      quantity: 3,
    });

    await expect(loadCheckoutDraft('event-a', 'wallet-a')).resolves.toEqual({
      eventId: 'event-a',
      tierId: 'tier-vip',
      quantity: 3,
    });
    await expect(loadCheckoutDraft('event-b', 'wallet-a')).resolves.toBeNull();
    await expect(loadCheckoutDraft('event-a', 'wallet-b')).resolves.toBeNull();
  });

  it('discards malformed or invalid stored selections', async () => {
    const key = 'agora.checkout.draft.v1.wallet-a.event-a';
    storage.__store.set(
      key,
      JSON.stringify({
        eventId: 'event-a',
        tierId: 'tier-ga',
        quantity: 0,
      })
    );

    await expect(loadCheckoutDraft('event-a', 'wallet-a')).resolves.toBeNull();
    expect(storage.__store.has(key)).toBe(false);
  });

  it('clears only the selected account and event draft', async () => {
    await saveCheckoutDraft('wallet-a', { eventId: 'event-a', tierId: 'tier-ga', quantity: 1 });
    await saveCheckoutDraft('wallet-a', { eventId: 'event-b', tierId: 'tier-vip', quantity: 2 });

    await clearCheckoutDraft('event-a', 'wallet-a');

    await expect(loadCheckoutDraft('event-a', 'wallet-a')).resolves.toBeNull();
    await expect(loadCheckoutDraft('event-b', 'wallet-a')).resolves.toMatchObject({ quantity: 2 });
  });
});
