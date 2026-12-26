import {
  applyLocalSavedChange,
  reconcileSavedEvents,
  sanitizeSavedEventsState,
  DEFAULT_SAVED_EVENTS_STATE,
} from '../savedEvents';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));

describe('saved event reconciliation (#1902)', () => {
  it('sanitizes stored state and deduplicates ids/pending entries', () => {
    const state = sanitizeSavedEventsState({
      ids: ['a', 'a', '', 42],
      pending: [
        { eventId: 'a', saved: false, updatedAt: '2026-01-01T00:00:00.000Z' },
        { eventId: 'a', saved: true, updatedAt: '2026-01-02T00:00:00.000Z' },
        { eventId: 'b', saved: 'yes' },
      ],
      lastSyncedAt: 123,
    });
    expect(state.ids).toEqual(['a']);
    expect(state.pending).toEqual([
      { eventId: 'a', saved: true, updatedAt: '2026-01-02T00:00:00.000Z' },
    ]);
    expect(state.lastSyncedAt).toBeNull();
  });

  it('applies local changes and keeps only the latest pending intent per event', () => {
    const first = applyLocalSavedChange(DEFAULT_SAVED_EVENTS_STATE, 'a', true, 't1');
    const second = applyLocalSavedChange(first, 'a', false, 't2');
    const third = applyLocalSavedChange(second, 'b', true, 't3');
    expect(third.ids).toEqual(['b']);
    expect(third.pending).toEqual([
      { eventId: 'a', saved: false, updatedAt: 't2' },
      { eventId: 'b', saved: true, updatedAt: 't3' },
    ]);
  });

  it('pulls remote saves and re-applies failed local intents without losing them', () => {
    const state = reconcileSavedEvents(
      ['remote-1', 'remote-2'],
      [
        { eventId: 'remote-2', saved: false, updatedAt: 't1' },
        { eventId: 'offline-1', saved: true, updatedAt: 't2' },
      ],
      '2026-12-21T00:00:00.000Z',
    );
    expect(state.ids).toEqual(['offline-1', 'remote-1']);
    expect(state.pending).toHaveLength(2);
    expect(state.lastSyncedAt).toBe('2026-12-21T00:00:00.000Z');
  });

  it('adopts the server set when all pending changes succeeded', () => {
    const state = reconcileSavedEvents(['a', 'b'], []);
    expect(state.ids).toEqual(['a', 'b']);
    expect(state.pending).toEqual([]);
  });
});
