/**
 * event/[id].tsx
 *
 * Issue #1920: when an event is sold out, attendees can join or leave the
 * waitlist. Status is fetched on mount (and after returning from a transfer),
 * re-fetched after any mutation, and shown clearly. Duplicate join requests
 * are rejected by the API; expired offers are surfaced with a distinct label.
 * Notification preferences are respected — the app does not register push
 * tokens here; that is handled by the seller notification hook.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Image } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect, Redirect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import LikeableBanner from '@/components/LikeableBanner';
import { useAuth } from '@/hooks/useAuth';
import { useLiveTicketInventory } from '@/hooks/useLiveTicketInventory';
import { getTiersForEvent, totalRemaining } from '@/lib/ticketTiers';
import {
  fetchWaitlistEntry,
  joinWaitlist,
  leaveWaitlist,
  type WaitlistEntry,
  type WaitlistStatus,
  MarketplaceApiError,
} from '@/services/marketplaceApi';
import { addEventToCalendar, calendarStorageKey } from '@/services/eventCalendar';
import * as Linking from 'expo-linking';
import { Alert } from 'react-native';

/** AsyncStorage key for an event's liked/saved status (issue #1552). */
const likedStorageKey = (eventId: string) => `agora.event.liked.${eventId}`;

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

  // Validate event ID format
  if (!isValidUUID(id)) {
    console.warn('Invalid event ID format:', id);
    // Return null to show the +not-found route
    return null;
  }

  const getEventTitle = (eventId: string) => {
    switch (eventId) {
      case '1': return 'Stellar Meridian 2026';
      case '2': return 'Agora Blockchain Summit';
      case '3': return 'Decentralized Music Festival';
      default: return 'Agora Event';
    }
  };

  const eventId = Array.isArray(id) ? id[0] : id;
  const title = getEventTitle(eventId);

  const baseTiers = useMemo(() => getTiersForEvent(eventId), [eventId]);
  const { tiers, isLive } = useLiveTicketInventory({
    eventId,
    tiers: baseTiers,
    token: token ?? undefined,
  });

  const remaining = totalRemaining(tiers);
  const isSoldOut = remaining === 0;

  const [liked, setLiked] = useState(false);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarSaved, setCalendarSaved] = useState(false);
  const [calendarFeedback, setCalendarFeedback] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    AsyncStorage.getItem(likedStorageKey(eventId))
      .then((value: string | null) => { if (isMounted) setLiked(value === 'true'); })
      .catch(() => {});
    AsyncStorage.getItem(calendarStorageKey(eventId))
      .then((value: string | null) => { if (isMounted && value) setCalendarSaved(true); })
      .catch(() => {});
    return () => { isMounted = false; };
  }, [eventId]);

  const handleAddToCalendar = useCallback(async () => {
    if (calendarLoading) return;
    setCalendarLoading(true);
    setCalendarFeedback(null);
    try {
      const result = await addEventToCalendar({
        eventId,
        title,
        startTime: '2026-10-15T09:00:00.000Z',
        endTime: '2026-10-15T17:00:00.000Z',
        timeZone: 'Europe/London',
        venue: 'London Science Center, London, UK',
      });
      setCalendarFeedback(result.message);
      if (result.status === 'added' || result.status === 'already_added' || result.status === 'fallback_opened') {
        setCalendarSaved(true);
      } else if (result.status === 'permission_denied' && result.fallbackUrl) {
        const fallbackUrl = result.fallbackUrl;
        Alert.alert('Calendar Permission Needed', result.message, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open Web Calendar',
            onPress: () => {
              Linking.openURL(fallbackUrl).catch(() => {});
            },
          },
        ]);
      }
    } finally {
      setCalendarLoading(false);
    }
  }, [calendarLoading, eventId, title]);

  const handleLikeChange = useCallback(
    (next: boolean) => {
      setLiked(next);
      AsyncStorage.setItem(likedStorageKey(eventId), next ? 'true' : 'false').catch(() => {});
    },
    [eventId]
  );

  // ── Waitlist state — Issue #1920 ──────────────────────────────────────────
  const [waitlistEntry, setWaitlistEntry] = useState<WaitlistEntry | null>(null);
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);

  const loadWaitlist = useCallback(async () => {
    if (!token) return;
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
  }, [eventId, token]);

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

        <Button
          testID="event-add-calendar-button"
          title={
            calendarLoading
              ? 'Saving to Calendar…'
              : calendarSaved
              ? 'Saved to Calendar'
              : 'Add to Calendar'
          }
          variant="outline"
          disabled={calendarLoading}
          loading={calendarLoading}
          onPress={handleAddToCalendar}
          accessibilityRole="button"
          accessibilityLabel={calendarSaved ? 'Event saved to calendar' : 'Add event to calendar'}
          accessibilityHint="Saves this event's date, time zone, venue, and link to your calendar"
          style={styles.actionButton}
        />

        {calendarFeedback ? (
          <View
            testID="event-calendar-feedback"
            style={styles.waitlistBadge}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.waitlistBadgeText}>{calendarFeedback}</Text>
          </View>
        ) : null}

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
  availability: {
    fontSize: 13,
    color: Colors.secondaryText,
    marginTop: 6,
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
