import {
  fetchSavedEventIds,
  saveSavedEvent,
  unsaveSavedEvent,
  SavedEventsApiError,
} from '@/services/savedEventsApi';

function mockResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('savedEventsApi (#1902)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('lists saved event ids with the bearer token and accepts envelopes or arrays', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      mockResponse({ data: [{ event_id: 'evt-1' }, { eventId: 'evt-2' }, 'evt-1'] }),
    ) as unknown as typeof fetch;

    await expect(fetchSavedEventIds('token-abc')).resolves.toEqual(['evt-1', 'evt-2']);

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/saved-events$/),
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer token-abc' }),
      }),
    );
  });

  it('uses PUT to save and DELETE to unsave an encoded event id', async () => {
    global.fetch = jest.fn().mockResolvedValue(mockResponse({ data: null })) as unknown as typeof fetch;

    await saveSavedEvent('token-abc', 'evt/1');
    await unsaveSavedEvent('token-abc', 'evt/1');

    expect(global.fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/\/saved-events\/evt%2F1$/),
      expect.objectContaining({ method: 'PUT' }),
    );
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/\/saved-events\/evt%2F1$/),
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('throws a typed error with the server status and message', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      mockResponse({ message: 'Event not found' }, false, 404),
    ) as unknown as typeof fetch;

    await expect(saveSavedEvent('token-abc', 'missing')).rejects.toEqual(
      expect.objectContaining({
        name: 'SavedEventsApiError',
        message: 'Event not found',
        status: 404,
      }),
    );
    await expect(saveSavedEvent('token-abc', 'missing')).rejects.toBeInstanceOf(
      SavedEventsApiError,
    );
  });
});
