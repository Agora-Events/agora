import { apiUrl } from '@/constants/api';

/**
 * Authenticated saved-events API client (issue #1902).
 * Endpoints live under `/api/v1/saved-events`.
 */

const REQUEST_TIMEOUT_MS = 10_000;

export class SavedEventsApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'SavedEventsApiError';
    this.status = status;
  }
}

async function request<T>(path: string, token: string, method: 'GET' | 'PUT' | 'DELETE'): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(apiUrl(`/saved-events${path}`), {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });

    let body: any = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok) {
      throw new SavedEventsApiError(
        body?.message || `Saved events request failed (${response.status}).`,
        response.status,
      );
    }

    return (body?.data ?? body) as T;
  } catch (error) {
    if (error instanceof SavedEventsApiError) throw error;
    if ((error as any)?.name === 'AbortError') {
      throw new SavedEventsApiError('The saved events request timed out.');
    }
    throw new SavedEventsApiError(
      error instanceof Error ? error.message : 'Could not reach the saved events service.',
    );
  } finally {
    clearTimeout(timeout);
  }
}

function extractEventIds(payload: unknown): string[] {
  if (!Array.isArray(payload)) return [];
  const ids: string[] = [];
  for (const item of payload) {
    if (typeof item === 'string' && item) ids.push(item);
    else if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      const id = record.event_id ?? record.eventId ?? record.id;
      if (typeof id === 'string' && id) ids.push(id);
    }
  }
  return Array.from(new Set(ids));
}

export async function fetchSavedEventIds(token: string): Promise<string[]> {
  return extractEventIds(await request<unknown>('', token, 'GET'));
}

export async function saveSavedEvent(token: string, eventId: string): Promise<void> {
  await request<unknown>(`/${encodeURIComponent(eventId)}`, token, 'PUT');
}

export async function unsaveSavedEvent(token: string, eventId: string): Promise<void> {
  await request<unknown>(`/${encodeURIComponent(eventId)}`, token, 'DELETE');
}
