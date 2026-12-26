import { useAuthStore } from '@/hooks/useAuth';
import { createTicketPass } from '../ticketPasses';

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

beforeEach(() => {
  jest.restoreAllMocks();
  global.fetch = jest.fn();
  useAuthStore.setState({
    token: 'test-token',
    user: null,
    isAuthenticated: true,
  });
});

describe('createTicketPass', () => {
  it('requests a server-generated platform pass and returns its HTTPS save link', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      jsonResponse(200, { saveUrl: 'https://wallet.example/save/short-lived' })
    );

    await expect(createTicketPass('ticket-123', 'apple')).resolves.toBe(
      'https://wallet.example/save/short-lived'
    );
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/tickets\/ticket-123\/wallet-pass$/);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer test-token');
    expect(JSON.parse(init.body)).toEqual({ platform: 'apple' });
  });

  it('rejects invalid pass links and surfaces backend errors for retry', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse(200, { saveUrl: 'javascript:alert(1)' }))
      .mockResolvedValueOnce(jsonResponse(503, { error: 'Pass service unavailable' }));

    await expect(createTicketPass('ticket-123', 'google')).rejects.toThrow('invalid pass link');
    await expect(createTicketPass('ticket-123', 'google')).rejects.toThrow(
      'Pass service unavailable'
    );
  });
});
