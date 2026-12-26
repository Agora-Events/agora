import { API_BASE_URL } from './config';

export class NotImplementedError extends Error {
  constructor(message = 'Not implemented') {
    super(message);
    this.name = 'NotImplementedError';
  }
}

export interface GateMetrics {
  totalScans: number;
  successfulScans: number;
  failedScans: number;
  uniqueAttendees: number;
}

export interface StaffAuthorization {
  id: string;
  staffId: string;
  staffName: string;
  role: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (response.status === 404) {
    throw new NotImplementedError();
  }

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const body = await response.json();
      if (body && typeof body.message === 'string') {
        message = body.message;
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export const organizerApi = {
  getGateMetrics(eventId: string): Promise<GateMetrics> {
    return request<GateMetrics>(`/organizer/events/${eventId}/gate-metrics`);
  },

  getStaffAuthorizations(eventId: string): Promise<StaffAuthorization[]> {
    return request<StaffAuthorization[]>(
      `/organizer/events/${eventId}/staff-authorizations`,
    );
  },
};
