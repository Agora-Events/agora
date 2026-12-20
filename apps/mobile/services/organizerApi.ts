import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Backend status (tracked in #1791):
 *
 * The following endpoints are called below but are not yet implemented by
 * `server/src/routes/mod.rs`. Calling them currently 404s; this file maps
 * that 404 to `NotImplementedError` so the UI can render a "coming soon"
 * state instead of a generic failure. Backend contributors: picking any of
 * these up unblocks the matching organizer screen.
 *
 *   - POST /organizer/delegation
 *   - POST /organizer/delegation/verify
 *   - POST /organizer/door-ticket
 *   - POST /organizer/broadcast
 *   - GET  /events/:id/gates
 *   - GET  /organizer/:eventId/staff
 *   - POST /organizer/:eventId/staff/revoke
 *   - GET  /events/:id/roster?q=
 */

const API_BASE = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8080/api/v1';

/**
 * Thrown when the backend returns 404 for an organizer endpoint that is not
 * yet implemented (see the list above). Screens should catch this
 * specifically and render a "coming soon" state rather than an error toast.
 */
export class NotImplementedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotImplementedError';
  }
}

export interface GateMetrics {
  gate_id: string;
  gate_name: string;
  current_wait_time_minutes: number;
  throughput_per_minute: number;
  staff_count: number;
  congestion_level: 'low' | 'medium' | 'high' | 'critical';
}

export interface ScanVelocityEvent {
  event_id: string;
  gate_id: string;
  scans_per_minute: number;
  total_scans: number;
  timestamp: string;
}

export interface GateHeatmapEvent {
  event_id: string;
  gates: GateMetrics[];
  timestamp: string;
}

export interface StaffAuthEvent {
  event_id: string;
  staff_wallet: string;
  gate_id: string;
  authorized: boolean;
  timestamp: string;
}

export interface OrganizerEvent {
  type: 'ScanVelocity' | 'GateHeatmap' | 'StaffAuth';
  data?: any;
}

/** An event the current organizer is authorized to manage (#1929). */
export interface OrganizerEventSummary {
  id: string;
  title: string;
  start_time?: string;
}

/** Editable published event details (#2029). */
export interface EditableEventDetails {
  id: string;
  title: string;
  description: string;
  location: string;
  start_time: string;
  end_time: string | null;
  category: string;
  organizer_wallet: string | null;
  authorized_staff_wallets: string[];
}

export interface EventEditPatch {
  title: string;
  description: string;
  location: string;
  start_time: string;
  end_time: string | null;
  category: string;
}

/**
 * Returns true only when `walletAddress` matches the event's owning organizer
 * or an explicitly authorized staff member.
 */
export function canEditEvent(
  event: Pick<EditableEventDetails, 'organizer_wallet' | 'authorized_staff_wallets'>,
  walletAddress: string | null | undefined
): boolean {
  const normalized = walletAddress?.trim().toUpperCase();
  if (!normalized) return false;
  if (event.organizer_wallet && event.organizer_wallet.trim().toUpperCase() === normalized) {
    return true;
  }
  return event.authorized_staff_wallets.some((w) => w.trim().toUpperCase() === normalized);
}

/**
 * Returns human-readable labels for every field that changed between two
 * versions of an event's editable details.
 */
export function computeChangedEventFields(
  before: EventEditPatch,
  after: EventEditPatch
): string[] {
  const changed: string[] = [];
  if (before.title.trim() !== after.title.trim()) changed.push('Title');
  if (before.description.trim() !== after.description.trim()) changed.push('Description');
  if (before.location.trim() !== after.location.trim()) changed.push('Venue / Location');
  if (before.start_time !== after.start_time) changed.push('Start Date & Time');
  if ((before.end_time ?? '') !== (after.end_time ?? '')) changed.push('End Date & Time');
  if (before.category.trim() !== after.category.trim()) changed.push('Category');
  return changed;
}

export interface DelegationQRCode {
  code: string;
  event_id: string;
  gate_id: string;
  expires_at: string;
  permissions: string[];
}

export interface DoorTicketRequest {
  event_id: string;
  ticket_tier_id: string;
  quantity: number;
  payment_method: 'usdc' | 'qr';
  attendee_email?: string;
  attendee_name?: string;
}

export interface DoorTicketResponse {
  success: boolean;
  tickets: Array<{
    id: string;
    qr_code: string;
    ticket_tier_id: string;
    attendee_name: string;
  }>;
  transaction_id?: string;
  error?: string;
}

export interface BroadcastAlert {
  event_id: string;
  message: string;
  alert_type: 'info' | 'urgent' | 'emergency';
}

export interface TicketScanRequest {
  payload: unknown;
  signature: string;
  public_key: string;
  mode: 'checkin' | 'checkout';
}

export interface TicketScanResponse {
  valid: boolean;
  scanned: boolean;
  ticket_id: string;
  ticket_status: string;
  scanned_at?: string;
  message: string;
  /** Server-verified attendee name, when the backend provides it. */
  attendee_name?: string;
  /** Server-verified ticket tier name, when the backend provides it. */
  ticket_tier?: string;
}

class OrganizerApiService {
  private async getAuthHeaders(): Promise<HeadersInit> {
    const token = await AsyncStorage.getItem('auth_token');
    return {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    };
  }

  // Generate delegation QR code for staff scanner authorization
  async generateDelegationQR(
    eventId: string,
    gateId: string,
    staffWallet: string,
    expiresInMinutes: number = 480
  ): Promise<DelegationQRCode> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl('/organizer/delegation'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        event_id: eventId,
        gate_id: gateId,
        staff_wallet: staffWallet,
        expires_in_minutes: expiresInMinutes,
      }),
    });

    if (response.status === 404) {
      throw new NotImplementedError('Staff delegation is not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to generate delegation QR code');
    }

    return response.json();
  }

  // Verify delegation QR code (for staff scanning)
  async verifyDelegationQR(code: string): Promise<{
    valid: boolean;
    event_id: string;
    gate_id: string;
    permissions: string[];
  }> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl('/organizer/delegation/verify'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ code }),
    });

    if (response.status === 404) {
      throw new NotImplementedError('Staff delegation is not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to verify delegation QR code');
    }

    return response.json();
  }

  // Create door ticket with instant payment
  async createDoorTicket(request: DoorTicketRequest): Promise<DoorTicketResponse> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl('/organizer/door-ticket'), {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });

    if (response.status === 404) {
      throw new NotImplementedError('Door ticket sales are not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to create door ticket');
    }

    return response.json();
  }

  // Send broadcast alert to checked-in attendees
  async sendBroadcastAlert(alert: BroadcastAlert): Promise<{ success: boolean; message?: string; error?: string }> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl('/organizer/broadcast'), {
      method: 'POST',
      headers,
      body: JSON.stringify(alert),
    });

    if (response.status === 404) {
      throw new NotImplementedError('Broadcast alerts are not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to send broadcast alert');
    }

    return response.json();
  }

  /**
   * Events owned by the organizer wallet, from the existing
   * `GET /profile/:address/events` endpoint (cursor-paginated, upcoming
   * events only). The server scopes results to that organizer's wallet, so
   * the list only ever contains events the organizer can manage.
   */
  async getOrganizerEvents(walletAddress: string): Promise<OrganizerEventSummary[]> {
    const headers = await this.getAuthHeaders();
    const events: OrganizerEventSummary[] = [];
    let cursor: string | null = null;
    // Hard page cap so a misbehaving cursor can never loop forever.
    for (let page = 0; page < 10; page++) {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const response = await fetch(
        apiUrl(`/profile/${encodeURIComponent(walletAddress)}/events${query}`),
        { method: 'GET', headers }
      );
      if (!response.ok) {
        throw new Error('Failed to fetch organizer events');
      }
      const json = await response.json();
      const body = json?.data ?? json;
      const items: any[] = Array.isArray(body) ? body : body?.items ?? body?.data ?? [];
      for (const item of items) {
        if (!item?.id) continue;
        events.push({
          id: String(item.id),
          title: String(item.title ?? item.name ?? item.id),
          start_time: item.start_time,
        });
      }
      cursor = Array.isArray(body) ? null : body?.next_cursor ?? null;
      if (!cursor) break;
    }
    return events;
  }

  /**
   * Event-scoped attendee roster search for gate staff. Not yet implemented
   * on the backend (404 -> NotImplementedError).
   */
  async searchEventRoster(
    eventId: string,
    query: string
  ): Promise<
    { attendee_id: string; display_name: string; ticket_tier?: string; checked_in?: boolean }[]
  > {
    const headers = await this.getAuthHeaders();
    const response = await fetch(
      apiUrl(`/events/${encodeURIComponent(eventId)}/roster?q=${encodeURIComponent(query)}`),
      { method: 'GET', headers }
    );
    if (response.status === 404) {
      throw new NotImplementedError('Roster search is not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to search roster');
    }
    const json = await response.json();
    return Array.isArray(json) ? json : json?.data ?? [];
  }

  // Get event gates configuration
  async getEventGates(eventId: string): Promise<GateMetrics[]> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl(`/events/${eventId}/gates`), {
      method: 'GET',
      headers,
    });

    if (response.status === 404) {
      throw new NotImplementedError('Gate congestion data is not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to fetch event gates');
    }

    return response.json();
  }

  // Get active staff authorizations for an event
  async getStaffAuthorizations(eventId: string): Promise<StaffAuthEvent[]> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl(`/organizer/${eventId}/staff`), {
      method: 'GET',
      headers,
    });

    if (response.status === 404) {
      throw new NotImplementedError('Staff delegation is not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to fetch staff authorizations');
    }

    return response.json();
  }

  // Scan a ticket QR code at the gate for check-in/check-out.
  // Unlike the other methods, this does not throw on a non-2xx response:
  // the caller needs to tell a duplicate scan (409) apart from an invalid
  // signature/expired payload (4xx) to show the right gate feedback.
  async scanTicket(
    ticketId: string,
    request: TicketScanRequest
  ): Promise<{ status: number; result: TicketScanResponse | null; message: string }> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl(`/tickets/${ticketId}/scan`), {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });

    let json: { data?: TicketScanResponse; message?: string } | null = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }

    return {
      status: response.status,
      result: json?.data ?? null,
      message: json?.message ?? (response.ok ? 'Scan processed' : 'Scan failed'),
    };
  }

  // Revoke staff authorization
  async revokeStaffAuthorization(eventId: string, staffWallet: string): Promise<{ success: boolean }> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl(`/organizer/${eventId}/staff/revoke`), {
      method: 'POST',
      headers,
      body: JSON.stringify({ staff_wallet: staffWallet }),
    });

    if (response.status === 404) {
      throw new NotImplementedError('Staff delegation is not available yet.');
    }
    if (!response.ok) {
      throw new Error('Failed to revoke staff authorization');
    }

    return response.json();
  }

  /**
   * Loads published event details for editing (#2029), including owner and
   * authorized staff metadata when returned by the backend.
   */
  async getEditableEvent(eventId: string): Promise<EditableEventDetails> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl(`/events/${encodeURIComponent(eventId)}`), {
      method: 'GET',
      headers,
    });

    if (response.status === 404) {
      throw new Error('Event not found.');
    }
    if (!response.ok) {
      throw new Error(`Failed to load event details (${response.status}).`);
    }

    const json = await response.json();
    const raw = json?.data ?? json;

    const organizerWallet =
      raw?.organizer_wallet ??
      raw?.organizerWallet ??
      raw?.organizer?.wallet_address ??
      raw?.organizer?.walletAddress ??
      null;

    const rawStaff =
      raw?.authorized_staff_wallets ??
      raw?.authorizedStaffWallets ??
      raw?.staff_wallets ??
      [];
    const authorizedStaffWallets = Array.isArray(rawStaff)
      ? rawStaff.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];

    return {
      id: String(raw?.id ?? eventId),
      title: String(raw?.title ?? ''),
      description: String(raw?.description ?? ''),
      location: String(raw?.location ?? ''),
      start_time: String(raw?.start_time ?? ''),
      end_time: raw?.end_time ? String(raw.end_time) : null,
      category: String(raw?.category ?? ''),
      organizer_wallet: typeof organizerWallet === 'string' ? organizerWallet : null,
      authorized_staff_wallets: authorizedStaffWallets,
    };
  }

  /**
   * Updates published event details via `PATCH /api/v1/events/:id` (#2029).
   */
  async updateEventDetails(
    eventId: string,
    patch: EventEditPatch
  ): Promise<EditableEventDetails> {
    const headers = await this.getAuthHeaders();
    const response = await fetch(apiUrl(`/events/${encodeURIComponent(eventId)}`), {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });

    let json: any = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        json?.message || json?.error || 'You are not authorized to edit this event.'
      );
    }
    if (response.status === 404) {
      throw new NotImplementedError('Event editing is not enabled on this server yet.');
    }
    if (!response.ok) {
      throw new Error(
        json?.message || json?.error || `Failed to save event changes (${response.status}).`
      );
    }

    const raw = json?.data ?? json;
    return {
      id: String(raw?.id ?? eventId),
      title: String(raw?.title ?? patch.title),
      description: String(raw?.description ?? patch.description),
      location: String(raw?.location ?? patch.location),
      start_time: String(raw?.start_time ?? patch.start_time),
      end_time: raw?.end_time !== undefined ? (raw.end_time ? String(raw.end_time) : null) : patch.end_time,
      category: String(raw?.category ?? patch.category),
      organizer_wallet: raw?.organizer_wallet ?? raw?.organizer?.wallet_address ?? null,
      authorized_staff_wallets: Array.isArray(raw?.authorized_staff_wallets)
        ? raw.authorized_staff_wallets
        : [],
    };
  }
}

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export const organizerApi = new OrganizerApiService();
