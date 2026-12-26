import { apiUrl } from '@/constants/api';
import { useAuthStore } from '@/hooks/useAuth';

export type TicketPassPlatform = 'apple' | 'google';

export class TicketPassError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TicketPassError';
  }
}

export async function createTicketPass(
  ticketId: string,
  platform: TicketPassPlatform
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    const token = useAuthStore.getState().token;
    const response = await fetch(apiUrl(`/tickets/${encodeURIComponent(ticketId)}/wallet-pass`), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ platform }),
      signal: controller.signal,
    });

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok) {
      const message =
        body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error
          : `Wallet pass could not be created (${response.status}).`;
      throw new TicketPassError(message);
    }

    if (
      !body ||
      typeof body !== 'object' ||
      !('saveUrl' in body) ||
      typeof body.saveUrl !== 'string' ||
      !body.saveUrl.startsWith('https://')
    ) {
      throw new TicketPassError('The wallet service returned an invalid pass link.');
    }

    return body.saveUrl;
  } catch (error) {
    if (error instanceof TicketPassError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new TicketPassError('Wallet pass creation timed out. Please try again.');
    }
    throw new TicketPassError(
      error instanceof Error ? error.message : 'Wallet pass could not be created. Please try again.'
    );
  } finally {
    clearTimeout(timeout);
  }
}
