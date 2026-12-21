import type { SavedEventsState } from '@/lib/savedEvents';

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

jest.mock('@/services/savedEventsApi', () => ({
  fetchSavedEventIds: jest.fn(),
  saveSavedEvent: jest.fn(),
  unsaveSavedEvent: jest.fn(),
}));

type SavedModule = typeof import('@/hooks/useSavedEvents');
let saved: SavedModule;
let api: {
  fetchSavedEventIds: jest.Mock;
  saveSavedEvent: jest.Mock;
  unsaveSavedEvent: jest.Mock;
};

beforeEach(() => {
  jest.resetModules();
  mockStorage.clear();
  jest.clearAllMocks();
  // Re-require after reset so module-level snapshot/sync state and mock
  // functions both start clean.
  api = require('@/services/savedEventsApi');
  api.fetchSavedEventIds.mockResolvedValue([]);
  api.saveSavedEvent.mockResolvedValue(undefined);
  api.unsaveSavedEvent.mockResolvedValue(undefined);
  saved = require('@/hooks/useSavedEvents') as SavedModule;
});

describe('saved events sync (#1902)', () => {
  it('keeps signed-out saves local and queues them for a later signed-in sync', async () => {
    await saved.setSavedEvent('evt-1', true, null);
    expect(saved.getSavedEventsSnapshot()).toEqual(
      expect.objectContaining({
        ids: ['evt-1'],
        pending: [expect.objectContaining({ eventId: 'evt-1', saved: true })],
      }),
    );
    expect(api.saveSavedEvent).not.toHaveBeenCalled();

    api.fetchSavedEventIds.mockResolvedValue(['evt-remote']);
    await saved.syncSavedEventsNow('token-1');

    expect(api.saveSavedEvent).toHaveBeenCalledWith('token-1', 'evt-1');
    expect(saved.getSavedEventsSnapshot()).toEqual(
      expect.objectContaining({ ids: ['evt-1', 'evt-remote'], pending: [] }),
    );
  });

  it('pulls saves made on another device when there is nothing pending locally', async () => {
    api.fetchSavedEventIds.mockResolvedValue(['remote-1', 'remote-2']);
    await saved.syncSavedEventsNow('token-1');
    expect(saved.getSavedEventsSnapshot().ids).toEqual(['remote-1', 'remote-2']);
    expect(saved.getSavedEventsSnapshot().lastSyncedAt).toBeTruthy();
  });

  it('pushes unsaves so a removal follows the user across devices', async () => {
    api.fetchSavedEventIds.mockResolvedValue(['evt-1', 'evt-2']);
    await saved.syncSavedEventsNow('token-1');
    await saved.setSavedEvent('evt-1', false, 'token-1');

    expect(api.unsaveSavedEvent).toHaveBeenCalledWith('token-1', 'evt-1');
    expect(saved.getSavedEventsSnapshot().ids).toEqual(['evt-2']);
    expect(saved.getSavedEventsSnapshot().pending).toEqual([]);
  });

  it('surfaces a failed sync without losing local selections or pending work', async () => {
    api.fetchSavedEventIds.mockRejectedValue(new Error('Network unavailable'));
    await saved.setSavedEvent('offline-1', true, 'token-1');

    const state: SavedEventsState = saved.getSavedEventsSnapshot();
    expect(state.ids).toEqual(['offline-1']);
    expect(state.pending).toEqual([
      expect.objectContaining({ eventId: 'offline-1', saved: true }),
    ]);
    expect(saved.getSavedEventsSyncError()).toBe('Network unavailable');

    api.fetchSavedEventIds.mockResolvedValue([]);
    await saved.syncSavedEventsNow('token-1');
    expect(saved.getSavedEventsSyncError()).toBeNull();
    expect(api.saveSavedEvent).toHaveBeenCalledWith('token-1', 'offline-1');
    expect(saved.getSavedEventsSnapshot().pending).toEqual([]);
  });
});
