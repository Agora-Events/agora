/**
 * Tests for organizerApi.getEventForEdit and organizerApi.updateEvent
 * — issue #2029.
 *
 * Uses jest's global fetch mock (set up in the existing test environment) to
 * test the two new methods without hitting a real network.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { organizerApi } from '../organizerApi';

// Seed a token so getAuthHeaders returns an Authorization header.
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue('test-token');
});

// ─── getEventForEdit ──────────────────────────────────────────────────────────

describe('organizerApi.getEventForEdit', () => {
  it('maps a physical-venue API response to the edit form shape', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          id: 'evt-1',
          title: 'Stellar Meridian',
          description: 'Great event',
          category: 'Technology',
          start_time: '2026-11-12T09:30:00.000Z',
          location: 'London Science Center, 123 Science St, London',
          image_url: 'https://cdn.agora.events/cover.jpg',
        },
      }),
    } as Response);

    const result = await organizerApi.getEventForEdit('evt-1');
    expect(result).not.toBeNull();
    expect(result!.title).toBe('Stellar Meridian');
    expect(result!.eventDate).toBe('2026-11-12');
    expect(result!.eventTime).toBe('09:30');
    expect(result!.locationType).toBe('physical');
    expect(result!.venueName).toBe('London Science Center');
    expect(result!.coverImageUrl).toBe('https://cdn.agora.events/cover.jpg');
  });

  it('detects a virtual link as locationType virtual', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          id: 'evt-2',
          title: 'Online Summit',
          description: '',
          category: 'Technology',
          start_time: '2026-06-01T14:00:00.000Z',
          location: 'https://meet.google.com/abc-def-ghi',
          image_url: null,
        },
      }),
    } as Response);

    const result = await organizerApi.getEventForEdit('evt-2');
    expect(result!.locationType).toBe('virtual');
    expect(result!.virtualLink).toBe('https://meet.google.com/abc-def-ghi');
    expect(result!.venueName).toBe('');
  });

  it('returns null for a 404 response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ message: 'not found' }),
    } as Response);

    const result = await organizerApi.getEventForEdit('missing-event');
    expect(result).toBeNull();
  });

  it('throws for non-404 error responses', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ message: 'server error' }),
    } as Response);

    await expect(organizerApi.getEventForEdit('evt-err')).rejects.toThrow('500');
  });
});

// ─── updateEvent ──────────────────────────────────────────────────────────────

describe('organizerApi.updateEvent', () => {
  it('sends a PATCH request with the given patch payload', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { id: 'evt-1' } }),
    } as Response);

    const result = await organizerApi.updateEvent('evt-1', {
      title: 'Updated Title',
      location: 'New Venue, New City',
    });

    expect(result.id).toBe('evt-1');

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/events/evt-1');
    expect(init.method).toBe('PATCH');
    const body = JSON.parse(init.body as string);
    expect(body.title).toBe('Updated Title');
    expect(body.location).toBe('New Venue, New City');
  });

  it('throws with the server message on a 403 response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ message: 'You do not own this event' }),
    } as Response);

    await expect(
      organizerApi.updateEvent('evt-no-perms', { title: 'Hack' })
    ).rejects.toThrow('You do not own this event');
  });

  it('throws a status-based message when the body is not JSON', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => { throw new SyntaxError('not json'); },
    } as unknown as Response);

    await expect(
      organizerApi.updateEvent('evt-422', { title: '' })
    ).rejects.toThrow('422');
  });
});
