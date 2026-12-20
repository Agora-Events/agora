/**
 * eventShare.ts — Issue #2032
 *
 * Builds validated canonical public share links for Agora events and opens
 * the native OS share sheet without exposing attendee, wallet, or ticket data.
 */
import { Platform, Share } from 'react-native';
import { apiUrl } from '@/constants/api';

const DEFAULT_PUBLIC_WEB_ORIGIN = 'https://agora.events';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface EventSharePayload {
  title: string;
  url: string;
  message: string;
}

export interface ShareEventResult {
  status: 'shared' | 'dismissed' | 'error';
  url?: string;
  errorMessage?: string;
}

/**
 * Validates and sanitizes a public event share URL.
 * - Accepts only http/https URLs.
 * - Strips query parameters and hash fragments so no attendee, wallet,
 *   or ticket token data can ever be leaked through shared URLs.
 * - Returns null when the URL is missing, malformed, or unsupported.
 */
export function sanitizeEventShareUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (!cleanPath || cleanPath === '/') {
      return null;
    }
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

/**
 * Builds the canonical public web URL for an event, matching the app's
 * configured iOS Universal Links and Android App Links (`https://agora.events/events/:uuid`).
 */
export function buildCanonicalEventUrl(
  eventId: string,
  webBaseUrl: string = process.env.EXPO_PUBLIC_WEB_URL || DEFAULT_PUBLIC_WEB_ORIGIN
): string | null {
  if (!eventId || !UUID_REGEX.test(eventId.trim())) {
    return null;
  }

  try {
    const parsedBase = new URL(webBaseUrl.trim());
    if (parsedBase.protocol !== 'https:' && parsedBase.protocol !== 'http:') {
      return null;
    }
    return `${parsedBase.origin}/events/${encodeURIComponent(eventId.trim())}`;
  } catch {
    return null;
  }
}

/**
 * Attempts to fetch the canonical share link from `GET /api/v1/events/:id/share-link`
 * and falls back to the canonical `https://agora.events/events/:id` URL if the
 * backend is unavailable or returns a malformed URL.
 */
export async function resolveEventSharePayload(
  eventId: string,
  fallbackTitle: string,
  webBaseUrl?: string
): Promise<EventSharePayload | null> {
  const safeTitle = fallbackTitle.trim() || 'Agora Event';
  let candidateUrl: string | null = null;
  let resolvedTitle = safeTitle;

  try {
    const response = await fetch(apiUrl(`/events/${encodeURIComponent(eventId)}/share-link`), {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (response.ok) {
      const json = await response.json();
      const data = json?.data ?? json;
      const sanitized = sanitizeEventShareUrl(data?.url);
      if (sanitized) {
        candidateUrl = sanitized;
      }
      if (typeof data?.title === 'string' && data.title.trim()) {
        resolvedTitle = data.title.trim();
      }
    }
  } catch {
    // Fall back to deterministic canonical public URL below
  }

  const finalUrl = candidateUrl ?? buildCanonicalEventUrl(eventId, webBaseUrl);
  if (!finalUrl) {
    return null;
  }

  return {
    title: resolvedTitle,
    url: finalUrl,
    message: `${resolvedTitle}\n${finalUrl}`,
  };
}

/**
 * Opens the native OS share sheet for a public event without exposing any
 * attendee, wallet, or ticket details.
 */
export async function shareEvent(
  eventId: string,
  eventTitle: string,
  webBaseUrl?: string
): Promise<ShareEventResult> {
  const payload = await resolveEventSharePayload(eventId, eventTitle, webBaseUrl);
  if (!payload) {
    return {
      status: 'error',
      errorMessage: 'A valid share link is not available for this event.',
    };
  }

  try {
    const shareContent =
      Platform.OS === 'ios'
        ? { title: payload.title, message: payload.title, url: payload.url }
        : { title: payload.title, message: payload.message };

    const result = await Share.share(shareContent, { dialogTitle: `Share ${payload.title}` });
    if (result.action === Share.dismissedAction) {
      return { status: 'dismissed', url: payload.url };
    }
    return { status: 'shared', url: payload.url };
  } catch {
    return {
      status: 'error',
      errorMessage: 'Unable to open the share sheet right now. Please try again.',
    };
  }
}
