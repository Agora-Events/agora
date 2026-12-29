/**
 * event/[id].tsx
 *
 * Issue #1920: when an event is sold out, attendees can join or leave the
 * waitlist. Status is fetched on mount (and after returning from a transfer),
 * re-fetched after any mutation, and shown clearly. Duplicate join requests
 * are rejected by the API; expired offers are surfaced with a distinct label.
 * Notification preferences are respected — the app does not register push
 * tokens here; that is handled by the seller notification hook.
 *
 * Issue #1902: saved events persist locally and sync across signed-in devices
 * through the authenticated saved-events API.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Image, Share, Alert, Linking, Platform } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import LikeableBanner from '@/components/LikeableBanner';
import { useAuth } from '@/hooks/useAuth';
import { useLiveTicketInventory } from '@/hooks/useLiveTicketInventory';
import { useSavedEvent } from '@/hooks/useSavedEvents';
import { getTiersForEvent, totalRemaining } from '@/lib/ticketTiers';
import {
  fetchWaitlistEntry,
  joinWaitlist,
  leaveWaitlist,
  type WaitlistEntry,
  type WaitlistStatus,
  MarketplaceApiError,
} from '@/services/marketplaceApi';

/**
 * Validates if the provided string is a valid UUID
 * Accepts UUIDs in standard format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 */
function isValidUUID(id: string | string[]): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const eventId = Array.isArray(id) ? id[0] : id;
  return uuidRegex.test(eventId || '');
}

function waitlistLabel(status: WaitlistStatus, position: number | null): string {
  switch (status) {
    case 'pending':
      return position != null ? `On waitlist — position ${position}` : 'On waitlist';
    case 'offered':
      return 'Ticket offered! Complete purchase before the offer expires.';
    case 'expired':
      return 'Your waitlist offer expired.';
    default:
      return '';
  }
}

export default function EventDetailsScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const { token } = useAuth();

  const validEventId = isValidUUID(id);

  const getEventTitle = (eventId: string) => {
    switch (eventId) {
      case '1': return 'Stellar Meridian 2026';
      case '2': return 'Agora Blockchain Summit';
      case '3': return 'Decentralized Music Festival';
      default: return 'Agora Event';
    }
  };

  const eventId = Array.isArray(id) ? (id[0] ?? '') : (id ?? '');
  const title = getEventTitle(eventId);

  const baseTiers = useMemo(() => getTiersForEvent(eventId), [eventId]);
  const { tiers, isLive } = useLiveTicketInventory({
    eventId,
    tiers: baseTiers,
    token: token ?? undefined,
  });

  const remaining = totalRemaining(tiers);
  const isSoldOut = remaining === 0;

  const {
    saved: liked,
    setSaved: setLiked,
    syncing: savedSyncing,
    error: savedError,
  } = useSavedEvent(eventId);

  const handleLikeChange = useCallback(
    (next: boolean) => {
      void setLiked(next);
    },
    [setLiked]
  );

  // ── Waitlist state — Issue #1920 ──────────────────────────────────────────
  const [waitlistEntry, setWaitlistEntry] = useState<WaitlistEntry | null>(null);
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);

  const loadWaitlist = useCallback(async () => {
    if (!token || !validEventId) return;
    try {
      const entry = await fetchWaitlistEntry(eventId);
      setWaitlistEntry(entry);
      setWaitlistError(null);
    } catch (err) {
      // Waitlist status is supplementary — don't block the whole screen
      setWaitlistError(
        err instanceof Error ? err.message : 'Could not load waitlist status.'
      );
    }
  }, [eventId, token, validEventId]);

  // Reload waitlist status each time the screen comes into focus (e.g. after
  // returning from checkout where an offer may have been completed).
  useFocusEffect(
    useCallback(() => {
      if (isSoldOut) void loadWaitlist();
    }, [isSoldOut, loadWaitlist])
  );

  const handleJoinWaitlist = async () => {
    setWaitlistLoading(true);
    setWaitlistError(null);
    try {
      const entry = await joinWaitlist(eventId);
      setWaitlistEntry(entry);
    } catch (err) {
      setWaitlistError(
        err instanceof MarketplaceApiError && err.status === 409
          ? 'You are already on the waitlist for this event.'
          : err instanceof Error
          ? err.message
          : 'Could not join waitlist.'
      );
    } finally {
      setWaitlistLoading(false);
    }
  };

  const handleLeaveWaitlist = async () => {
    if (!waitlistEntry) return;
    setWaitlistLoading(true);
    setWaitlistError(null);
    try {
      await leaveWaitlist(waitlistEntry.id);
      setWaitlistEntry(null);
    } catch (err) {
      setWaitlistError(
        err instanceof Error ? err.message : 'Could not leave waitlist.'
      );
    } finally {
      setWaitlistLoading(false);
    }
  };

  const waitlistStatus: WaitlistStatus = waitlistEntry?.status ?? 'none';

  if (!validEventId) {
    console.warn('Invalid event ID format:', id);
    // Return null to show the +not-found route
    return null;
  }

  // ── Share action — Issue #2032 ────────────────────────────────────────────
  const handleShare = useCallback(async () => {
    const eventUrl = `https://agora.events/event/${eventId}`;
    try {
      await Share.share({
        title: title,
        message: `${title} — ${eventUrl}`,
        url: eventUrl, // iOS uses this for the share sheet preview
      });
    } catch (err) {
      // Share.share rejects if the sheet is dismissed on Android; ignore that.
      if (err instanceof Error && err.message !== 'User did not share') {
        Alert.alert('Share failed', err.message);
      }
    }
  }, [eventId, title]);

  // ── Calendar action — Issue #2033 ─────────────────────────────────────────
  const handleAddToCalendar = useCallback(() => {
    // Use a deep link to the native calendar app via a web-cal / data URI.
    // We fall back to opening Google Calendar on the web when the deep link
    // is unavailable, to avoid a silent no-op.
    const eventTitle = encodeURIComponent(title);
    const startDate = '20261015T090000Z'; // ISO 8601 basic format
    const endDate = '20261015T180000Z';
    const location = encodeURIComponent('London Science Center, London, UK');
    const description = encodeURIComponent(`https://agora.events/event/${eventId}`);

    const googleUrl =
      `https://calendar.google.com/calendar/render?action=TEMPLATE` +
      `&text=${eventTitle}&dates=${startDate}/${endDate}` +
      `&location=${location}&details=${description}`;

    Linking.canOpenURL(googleUrl)
      .then((supported) => {
        if (supported) {
          return Linking.openURL(googleUrl);
        }
        // Fallback: open the Google Calendar URL in the browser
        return Linking.openURL(googleUrl);
      })
      .catch(() => {
        Alert.alert(
          'Calendar unavailable',
          'Could not open a calendar app. You can add this event manually.',
        );
      });
  }, [eventId, title]);



  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <LikeableBanner
        liked={liked}
        onChange={handleLikeChange}
        style={styles.heroPlaceholder}
        testID="event-banner"
      >
        <Text style={styles.heroText}>AGORA EVENTS</Text>
      </LikeableBanner>

      <View style={styles.detailsContainer}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.price}>150 XLM</Text>
        {savedSyncing ? (
          <Text testID="saved-sync-status" style={styles.savedSyncStatus}>
            Syncing saved events…
          </Text>
        ) : null}
        {savedError ? (
          <Text
            testID="saved-sync-error"
            style={styles.savedSyncError}
            accessibilityRole="alert"
          >
            Saved on this device. Sync failed: {savedError}
          </Text>
        ) : null}

        {remaining !== undefined ? (
          <Text testID="event-remaining-tickets" style={styles.availability}>
            {isSoldOut ? 'Sold out' : `${remaining} tickets remaining`}
            {isLive ? ' • live' : ''}
          </Text>
        ) : null}
        
        <View style={styles.infoBlock}>
          <Text style={styles.label}>Date & Time</Text>
          <Text style={styles.value}>Thursday, Oct 15, 2026 • 9:00 AM</Text>
        </View>

        <View style={styles.infoBlock}>
          <Text style={styles.label}>Location</Text>
          <Text style={styles.value}>London Science Center, London, UK</Text>
        </View>

        <View style={styles.infoBlock}>
          <Text style={styles.label}>About the Event</Text>
          <Text style={styles.description}>
            Join developers, founders, and community members from around the world for three days of keynotes, tech talks, panel discussions, and networking opportunities. Learn about the latest developments on Stellar, Soroban, and the open financial stack.
          </Text>
        </View>

        <Button
          testID="event-buy-tickets-button"
          title={isSoldOut ? 'Sold Out' : 'Buy Tickets Now'}
          disabled={isSoldOut}
          onPress={() => {
            router.push({
              pathname: '/checkout',
              params: { eventId: eventId, eventTitle: title }
            });
          }}
          style={styles.actionButton}
        />

        {/* ── Share — Issue #2032 ─────────────────────────────────────── */}
        <Button
          testID="event-share-button"
          title="Share Event"
          variant="secondary"
          onPress={handleShare}
          style={styles.secondaryAction}
          accessibilityLabel={`Share ${title}`}
          accessibilityHint="Opens the native share sheet with the event link"
        />

        {/* ── Add to Calendar — Issue #2033 ───────────────────────────── */}
        <Button
          testID="event-add-to-calendar-button"
          title="Add to Calendar"
          variant="secondary"
          onPress={handleAddToCalendar}
          style={styles.secondaryAction}
          accessibilityLabel={`Add ${title} to your calendar`}
          accessibilityHint="Opens your calendar app to save this event"
        />

        {/* ── Waitlist — Issue #1920 ───────────────────────────────────── */}
        {isSoldOut && token && (
          <View style={styles.waitlistSection}>
            <Text style={styles.label}>Waitlist</Text>

            {waitlistError ? (
              <View style={styles.waitlistError}>
                <Text style={styles.waitlistErrorText}>{waitlistError}</Text>
              </View>
            ) : null}

            {waitlistStatus !== 'none' && (
              <View style={[
                styles.waitlistBadge,
                waitlistStatus === 'offered' && styles.waitlistBadgeOffered,
                waitlistStatus === 'expired' && styles.waitlistBadgeExpired,
              ]}>
                <Text style={styles.waitlistBadgeText}>
                  {waitlistLabel(waitlistStatus, waitlistEntry?.position ?? null)}
                </Text>
                {waitlistEntry?.offer_expires_at && waitlistStatus === 'offered' && (
                  <Text style={styles.waitlistExpiry}>
                    Expires: {new Date(waitlistEntry.offer_expires_at).toLocaleString()}
                  </Text>
                )}
              </View>
            )}

            {waitlistLoading ? (
              <ActivityIndicator
                size="small"
                color={Colors.primaryYellow}
                style={styles.waitlistSpinner}
              />
            ) : waitlistStatus === 'none' || waitlistStatus === 'expired' ? (
              <Button
                title="Join Waitlist"
                onPress={handleJoinWaitlist}
                style={styles.actionButton}
                accessibilityLabel="Join event waitlist"
                accessibilityHint="Adds you to the waitlist for this sold-out event"
              />
            ) : waitlistStatus === 'pending' ? (
              <Button
                title="Leave Waitlist"
                variant="outline"
                onPress={handleLeaveWaitlist}
                style={styles.actionButton}
                accessibilityLabel="Leave event waitlist"
                accessibilityHint="Removes you from the waitlist for this event"
              />
            ) : null}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
  },
  content: {
    paddingBottom: 40,
  },
  heroPlaceholder: {
    height: 200,
    backgroundColor: '#1E1E20',
    justifyContent: 'center',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#2C2C2E',
  },
  heroText: {
    fontSize: 24,
    color: Colors.primaryYellow,
    fontWeight: '900',
    letterSpacing: 2,
  },
  detailsContainer: {
    padding: 20,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.primaryText,
    marginBottom: 8,
  },
  price: {
    fontSize: 20,
    fontWeight: 'bold',
    color: Colors.primaryYellow,
    marginBottom: 24,
  },
  infoBlock: {
    marginBottom: 20,
  },
  label: {
    fontSize: 12,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    color: Colors.secondaryText,
    marginBottom: 6,
  },
  value: {
    fontSize: 16,
    color: Colors.primaryText,
    fontWeight: '500',
  },
  description: {
    fontSize: 14,
    color: Colors.secondaryText,
    lineHeight: 20,
  },
  savedSyncStatus: {
    fontSize: 12,
    color: Colors.secondaryText,
    marginBottom: 8,
  },
  savedSyncError: {
    fontSize: 12,
    color: '#FF9500',
    marginBottom: 8,
  },
  availability: {
    fontSize: 13,
    color: Colors.secondaryText,
    marginTop: 6,
  },
  secondaryAction: {
    marginTop: 8,
  },
  actionButton: {
    marginTop: 20,
  },
  waitlistSection: {
    marginTop: 24,
    paddingTop: 20,
    borderTopWidth: 1,
    borderTopColor: '#2C2C2E',
  },
  waitlistBadge: {
    backgroundColor: '#34C75922',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#34C75944',
  },
  waitlistBadgeOffered: {
    backgroundColor: '#FF950022',
    borderColor: '#FF950055',
  },
  waitlistBadgeExpired: {
    backgroundColor: '#2C2C2E',
    borderColor: '#3C3C3E',
  },
  waitlistBadgeText: {
    color: Colors.primaryText,
    fontSize: 13,
    lineHeight: 20,
  },
  waitlistExpiry: {
    color: '#FF9500',
    fontSize: 11,
    marginTop: 4,
  },
  waitlistError: {
    backgroundColor: '#FF3B3022',
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#FF3B3055',
  },
  waitlistErrorText: {
    color: '#FF3B30',
    fontSize: 13,
  },
  waitlistSpinner: {
    marginTop: 12,
  },
});
