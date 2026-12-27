/**
 * edit-event/index.tsx
 *
 * Issue #2029 — edit published event details from the app.
 *
 * Entry point that:
 *  1. Reads the `eventId` route param.
 *  2. Fetches the existing event details from the API.
 *  3. Seeds `useEditEventForm` with those values.
 *  4. Redirects into the two-step edit wizard.
 *
 * Access control: only authenticated users who own (or are explicitly
 * authorized for) the event can reach these screens. The backend enforces
 * authorization on PATCH; this screen shows an error message when the
 * fetch returns 403 / 404 rather than allowing the form to load.
 */
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { useEditEventForm } from '@/hooks/useEditEventForm';
import { organizerApi } from '@/services/organizerApi';

type LoadState = 'loading' | 'ready' | 'unauthorized' | 'not_found' | 'error';

export default function EditEventIndex() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const router = useRouter();
  const { token, isAuthenticated } = useAuth();
  const { loadEvent, resetEdit } = useEditEventForm();

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isAuthenticated || !token) {
      setLoadState('unauthorized');
      return;
    }
    if (!eventId) {
      setLoadState('not_found');
      return;
    }

    let cancelled = false;

    async function fetchEvent() {
      try {
        const data = await organizerApi.getEventForEdit(eventId!);
        if (cancelled) return;

        if (!data) {
          setLoadState('not_found');
          return;
        }

        loadEvent({
          eventId: data.id,
          title: data.title,
          description: data.description,
          category: data.category,
          eventDate: data.eventDate,
          eventTime: data.eventTime,
          locationType: data.locationType,
          venueName: data.venueName,
          venueAddress: data.venueAddress,
          virtualLink: data.virtualLink,
          coverImageUri: null,
          coverImageUrl: data.coverImageUrl,
        });
        setLoadState('ready');
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unknown error';
        if (msg.includes('403') || msg.toLowerCase().includes('forbidden') ||
            msg.toLowerCase().includes('unauthorized')) {
          setLoadState('unauthorized');
        } else {
          setErrorMsg(msg);
          setLoadState('error');
        }
      }
    }

    fetchEvent();
    return () => { cancelled = true; };
  }, [eventId, isAuthenticated, token, loadEvent]);

  // ── Not authenticated ─────────────────────────────────────────────────────
  if (!isAuthenticated) {
    return <Redirect href="/auth" />;
  }

  // ── Loading ───────────────────────────────────────────────────────────────
  if (loadState === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={Colors.primaryYellow} />
        <Text style={styles.loadingText}>Loading event details…</Text>
      </View>
    );
  }

  // ── Not found / access denied ─────────────────────────────────────────────
  if (loadState === 'not_found' || loadState === 'unauthorized') {
    const heading = loadState === 'unauthorized'
      ? 'Access denied'
      : 'Event not found';
    const body = loadState === 'unauthorized'
      ? 'Only the event owner or an authorized staff member can edit this event.'
      : 'This event does not exist or has been removed.';

    return (
      <View style={styles.center}>
        <Text style={styles.errorHeading}>{heading}</Text>
        <Text style={styles.errorBody}>{body}</Text>
        <Button
          title="← Go Back"
          variant="secondary"
          onPress={() => {
            resetEdit();
            router.back();
          }}
          style={styles.backBtn}
        />
      </View>
    );
  }

  // ── Generic error ─────────────────────────────────────────────────────────
  if (loadState === 'error') {
    return (
      <View style={styles.center}>
        <Text style={styles.errorHeading}>Could not load event</Text>
        <Text style={styles.errorBody}>{errorMsg}</Text>
        <Button
          title="← Go Back"
          variant="secondary"
          onPress={() => {
            resetEdit();
            router.back();
          }}
          style={styles.backBtn}
        />
      </View>
    );
  }

  // ── Ready — redirect into the first edit step ─────────────────────────────
  return <Redirect href={`/edit-event/step-1-basics?eventId=${eventId}`} />;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  loadingText: {
    color: Colors.secondaryText,
    marginTop: 16,
    fontSize: 14,
  },
  errorHeading: {
    color: Colors.primaryText,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 10,
    textAlign: 'center',
  },
  errorBody: {
    color: Colors.secondaryText,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 28,
  },
  backBtn: {
    minWidth: 160,
  },
});
