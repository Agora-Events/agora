import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { apiUrl } from '@/constants/api';

export interface AttendeeTicket {
  id: string;
  eventId?: string;
  eventTitle: string;
  date: string;
  seat?: string;
  tierName?: string;
  admissionNotes?: string;
  entryGate?: string;
  admissionWindow?: string;
  txHash: string;
  status?: string;
  quantity?: number;
}

function cleanOptionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export interface AttendeeTicketEventGroup {
  key: string;
  eventId?: string;
  eventTitle: string;
  date: string;
  ticketCount: number;
  tickets: AttendeeTicket[];
}

export function groupTicketsByEvent(tickets: AttendeeTicket[]): AttendeeTicketEventGroup[] {
  const groups = new Map<string, AttendeeTicketEventGroup>();
  for (const ticket of tickets) {
    const key = JSON.stringify([ticket.eventId ?? ticket.eventTitle, ticket.date]);
    const group = groups.get(key) ?? {
      key,
      eventId: ticket.eventId,
      eventTitle: ticket.eventTitle,
      date: ticket.date,
      ticketCount: 0,
      tickets: [],
    };
    group.tickets.push(ticket);
    group.ticketCount += ticket.quantity ?? 1;
    groups.set(key, group);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      tickets: group.tickets.slice().sort((a, b) => a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => {
      const aTime = Date.parse(a.date);
      const bTime = Date.parse(b.date);
      if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
        return aTime - bTime;
      }
      if (!Number.isNaN(aTime) && Number.isNaN(bTime)) return -1;
      if (Number.isNaN(aTime) && !Number.isNaN(bTime)) return 1;
      return a.eventTitle.localeCompare(b.eventTitle) || a.date.localeCompare(b.date);
    });
}

export const FALLBACK_TICKETS: AttendeeTicket[] = [
  {
    id: 'T-1004',
    eventTitle: 'Stellar Meridian 2026',
    date: 'Oct 15, 2026',
    seat: 'General Admission',
    txHash: '0x3f...b82d',
    status: 'valid',
  },
];

export const TICKETS_STORAGE_KEY = 'agora.attendee.tickets.cache';

export class NetworkError extends Error {
  constructor(message = 'Network error. Please check your connection.') {
    super(message);
    this.name = 'NetworkError';
  }
}

export async function fetchAttendeeTickets(): Promise<AttendeeTicket[]> {
  // Check network connectivity first
  const netState = await NetInfo.fetch();
  if (netState.isConnected === false || netState.isInternetReachable === false) {
    throw new NetworkError('You are currently offline. Please check your connection.');
  }

  const token = await AsyncStorage.getItem('auth_token');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const res = await fetch(apiUrl('/profile/tickets'), {
      method: 'GET',
      headers,
    });

    if (!res.ok) {
      if (res.status >= 500) {
        throw new NetworkError(`Server responded with error (${res.status})`);
      }
      throw new Error(`Failed to fetch tickets (${res.status})`);
    }

    const body = await res.json();
    const rawTickets = body?.data?.upcoming || body?.data || body?.tickets || [];

    if (Array.isArray(rawTickets) && rawTickets.length > 0) {
      const tickets: AttendeeTicket[] = rawTickets.map((t: any, index: number) => {
        const tierName = cleanOptionalText(
          t.ticket_tier_name ?? t.tier_name ?? t.ticketTierName ?? t.tierName
        );
        const seat = cleanOptionalText(
          t.seat ?? t.section_seat ?? t.sectionSeat ?? t.section
        );
        const admissionNotes = cleanOptionalText(
          t.admission_notes ??
            t.admissionNotes ??
            t.entry_notes ??
            t.entryNotes ??
            t.gate_instructions ??
            t.gateInstructions
        );
        const entryGate = cleanOptionalText(
          t.entry_gate ?? t.entryGate ?? t.gate ?? t.entrance
        );
        const admissionWindow = cleanOptionalText(
          t.admission_window ?? t.admissionWindow ?? t.doors_open ?? t.doorsOpen
        );

        return {
          id: t.id || t.stellar_id || `ticket-${index + 1}`,
          eventId: t.event_id || t.eventId,
          eventTitle: t.event_title || t.eventTitle || 'Untitled Event',
          date: t.event_start_time
            ? new Date(t.event_start_time).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })
            : t.date || 'TBD',
          ...(tierName ? { tierName } : {}),
          ...(seat ? { seat } : {}),
          ...(admissionNotes ? { admissionNotes } : {}),
          ...(entryGate ? { entryGate } : {}),
          ...(admissionWindow ? { admissionWindow } : {}),
          txHash: t.transaction_hash || t.txHash || '0x...stellar',
          status: t.status || 'valid',
          quantity: Number.isInteger(t.quantity) && t.quantity > 0 ? t.quantity : 1,
        };
      });

      await AsyncStorage.setItem(TICKETS_STORAGE_KEY, JSON.stringify(tickets));
      return tickets;
    }

    return rawTickets.length === 0 ? [] : FALLBACK_TICKETS;
  } catch (err: any) {
    if (err instanceof NetworkError) {
      throw err;
    }
    if (
      err?.name === 'TypeError' ||
      err?.message?.includes('Network') ||
      err?.message?.includes('fetch')
    ) {
      throw new NetworkError('Network request failed. Please check your connection.');
    }
    throw err;
  }
}

export async function getCachedAttendeeTickets(): Promise<AttendeeTicket[] | null> {
  try {
    const cached = await AsyncStorage.getItem(TICKETS_STORAGE_KEY);
    if (cached) {
      return JSON.parse(cached);
    }
  } catch {
    // Ignore cache parse errors
  }
  return null;
}

// ── Transfer history — Issue #1918 ──────────────────────────────────────────

export type TransferState = 'pending' | 'completed' | 'rejected';

export interface TicketTransfer {
  id: string;
  /** Stellar public key or email address of the recipient. */
  recipient: string;
  state: TransferState;
  initiatedAt: string;
  completedAt: string | null;
}

/**
 * Fetches the transfer history for a single ticket from the backend.
 *
 * Returns `null` when the backend does not support this endpoint (404) rather
 * than throwing — the caller must not claim a transfer succeeded when history
 * is simply unavailable.
 */
export async function fetchTransferHistory(
  ticketId: string
): Promise<TicketTransfer[] | null> {
  const token = await AsyncStorage.getItem('auth_token');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  try {
    const res = await fetch(apiUrl(`/tickets/${encodeURIComponent(ticketId)}/transfers`), {
      method: 'GET',
      headers,
    });

    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Transfer history request failed (${res.status})`);

    const body = await res.json();
    const raw: any[] = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];

    return raw.map((t) => ({
      id: String(t.id ?? t.transfer_id ?? ''),
      recipient: String(t.recipient ?? t.to ?? t.recipient_address ?? ''),
      state: (['pending', 'completed', 'rejected'].includes(t.state ?? t.status)
        ? (t.state ?? t.status)
        : 'pending') as TransferState,
      initiatedAt: String(t.initiated_at ?? t.created_at ?? ''),
      completedAt: t.completed_at ? String(t.completed_at) : null,
    }));
  } catch (err) {
    if (err instanceof NetworkError) throw err;
    if (
      (err as any)?.name === 'TypeError' ||
      (err as any)?.message?.includes('fetch')
    ) {
      throw new NetworkError('Network request failed. Please check your connection.');
    }
    throw err;
  }
}
