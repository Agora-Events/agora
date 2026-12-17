/**
 * gateScanner.tsx
 *
 * Organizer-facing gate screen. Waits for an NFC tap, validates the
 * resulting ticket token, records the result into the local BLE mesh log
 * so it survives an offline gate, and gives the organizer immediate
 * haptic + audio feedback on approve/deny.
 *
 * Also supports a manual lookup fallback (keyed by order/ticket reference)
 * for damaged or unreadable QR codes. Manual lookups are always verified
 * against the organizer API before admission.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Audio } from 'expo-av';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { readTicketTap, NfcTicketToken } from '@/services/nfcService';
import { BleMeshService, CheckInResult } from '@/services/bleMeshService';
import { organizerApi } from '@/services/organizerApi';

/** How long the last scan result stays on screen before we re-arm the reader. */
const RESULT_DISPLAY_MS = 1500;

type ScanState = 'idle' | 'waiting' | 'approved' | 'denied';

/** Distinct outcomes surfaced to the organizer for manual lookups. */
type LookupOutcome = 'approved' | 'duplicate' | 'invalid' | 'already-used' | 'error';

/** Server-verified attendee context shown after a successful scan. */
type VerifiedAttendee = {
  attendeeName?: string | null;
  ticketTier?: string | null;
};

/** Stand-in for real signature/expiry validation against the event roster. */
function validateTicketToken(token: NfcTicketToken): boolean {
  const ageSeconds = Math.floor(Date.now() / 1000) - token.timestamp;
  return Boolean(token.ticketId) && Boolean(token.signature) && ageSeconds < 60;
}

export default function GateScannerScreen() {
  const { gateId, eventId } = useLocalSearchParams<{ gateId?: string; eventId?: string }>();
  const resolvedGateId = gateId ?? 'gate-1';
  // Explicit event context is required before any lookup or admission.
  const resolvedEventId = eventId ?? '';

  const [state, setState] = useState<ScanState>('idle');
  const [lastTicketId, setLastTicketId] = useState<string | null>(null);
  const [verifiedAttendee, setVerifiedAttendee] = useState<VerifiedAttendee | null>(null);
  const [manualRef, setManualRef] = useState('');
  const [lookupOutcome, setLookupOutcome] = useState<LookupOutcome | null>(null);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const meshRef = useRef<BleMeshService | null>(null);
  const lookupInFlightRef = useRef(false);

  // Each organizer device gets a stable-for-session scanner id for gossip attribution.
  useEffect(() => {
    const scannerId = `scanner-${Math.random().toString(36).slice(2, 10)}`;
    const mesh = new BleMeshService(scannerId);
    meshRef.current = mesh;
    mesh.start(resolvedGateId).catch((e) => console.warn('BLE mesh failed to start', e));

    return () => {
      mesh.stop().catch(() => {});
    };
  }, [resolvedGateId]);

  const playFeedback = useCallback(async (result: CheckInResult) => {
    if (result === 'approved') {
      // Double haptic tap reads as a distinct "good" pattern at arm's length.
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await new Promise((r) => setTimeout(r, 120));
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }

    const asset =
      result === 'approved'
        ? // eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro needs a static require() for bundled assets
          require('@/assets/sounds/approved-chirp.wav')
        : // eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro needs a static require() for bundled assets
          require('@/assets/sounds/denied-alert.wav');
    const { sound } = await Audio.Sound.createAsync(asset);
    sound.playAsync().catch(() => {});
    sound.setOnPlaybackStatusUpdate((status) => {
      if ('didJustFinish' in status && status.didJustFinish) sound.unloadAsync().catch(() => {});
    });
  }, []);

  const handleScan = useCallback(async () => {
    setState('waiting');
    setVerifiedAttendee(null);
    try {
      const token = await readTicketTap();
      const approved = validateTicketToken(token);
      const result: CheckInResult = approved ? 'approved' : 'denied';

      meshRef.current?.recordCheckIn(token.ticketId, resolvedGateId, result);
      setLastTicketId(token.ticketId);
      setState(result);
      await playFeedback(result);
    } catch (e) {
      console.warn('Gate tap read failed', e);
      setState('denied');
      await playFeedback('denied');
    } finally {
      setTimeout(() => setState('idle'), RESULT_DISPLAY_MS);
    }
  }, [playFeedback, resolvedGateId]);

  const handleManualLookup = useCallback(async () => {
    const reference = manualRef.trim();
    if (!resolvedEventId) {
      setLookupOutcome('error');
      setLookupMessage('Event context is required before lookup.');
      return;
    }
    if (!reference) {
      setLookupOutcome('invalid');
      setLookupMessage('Enter an order or ticket reference.');
      return;
    }
    // Guard against repeated submissions while a lookup is in flight.
    if (lookupInFlightRef.current) return;
    lookupInFlightRef.current = true;
    setLookupBusy(true);
    setLookupOutcome(null);
    setLookupMessage(null);
    setVerifiedAttendee(null);

    try {
      // Always verify through the organizer API; never admit on a local match.
      const result = await organizerApi.verifyTicketReference({
        eventId: resolvedEventId,
        reference,
        gateId: resolvedGateId,
      });

      const outcome: LookupOutcome = result.status;
      setLookupOutcome(outcome);
      setLookupMessage(result.message ?? null);

      if (outcome === 'approved') {
        meshRef.current?.recordCheckIn(result.ticketId ?? reference, resolvedGateId, 'approved');
        setLastTicketId(result.ticketId ?? reference);
        // Only surface attendee context the server explicitly verified.
        const attendeeName = result.attendeeName?.trim() || null;
        const ticketTier = result.ticketTier?.trim() || null;
        setVerifiedAttendee(
          attendeeName || ticketTier ? { attendeeName, ticketTier } : null,
        );
        setState('approved');
        await playFeedback('approved');
      } else {
        setState('denied');
        await playFeedback('denied');
      }
    } catch (e) {
      console.warn('Manual ticket lookup failed', e);
      setLookupOutcome('error');
      setLookupMessage('Lookup failed. Please try again.');
      setState('denied');
      await playFeedback('denied');
    } finally {
      lookupInFlightRef.current = false;
      setLookupBusy(false);
      setTimeout(() => setState('idle'), RESULT_DISPLAY_MS);
    }
  }, [manualRef, playFeedback, resolvedEventId, resolvedGateId]);

  const pendingCount = meshRef.current?.pendingCount ?? 0;

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>Gate {resolvedGateId}</Text>
      <Text style={styles.subtitle}>{pendingCount} check-ins queued for mesh sync</Text>

      <View style={[styles.statusCircle, statusStyles[state]]}>
        {state === 'waiting' ? (
          <ActivityIndicator color={Colors.primaryText} size="large" />
        ) : (
          <Text style={styles.statusText}>{statusLabel(state)}</Text>
        )}
      </View>

      {lastTicketId && <Text style={styles.ticketId}>Last: {lastTicketId}</Text>}

      {state === 'approved' && verifiedAttendee && (
        <View style={styles.attendeeCard}>
          {verifiedAttendee.attendeeName && (
            <Text style={styles.attendeeName}>{verifiedAttendee.attendeeName}</Text>
          )}
          {verifiedAttendee.ticketTier && (
            <Text style={styles.attendeeTier}>{verifiedAttendee.ticketTier}</Text>
          )}
        </View>
      )}

      <Button title="Tap to Scan" onPress={handleScan} disabled={state === 'waiting'} />

      <View style={styles.manualSection}>
        <Text style={styles.manualLabel}>Manual ticket lookup</Text>
        <TextInput
          style={styles.manualInput}
          placeholder="Order or ticket reference"
          placeholderTextColor={Colors.secondaryText}
          value={manualRef}
          onChangeText={setManualRef}
          autoCapitalize="characters"
          autoCorrect={false}
          editable={!lookupBusy}
        />
        <Button
          title={lookupBusy ? 'Verifying…' : 'Verify Reference'}
          onPress={handleManualLookup}
          disabled={lookupBusy || !resolvedEventId}
        />
        {!resolvedEventId && (
          <Text style={styles.manualHint}>Ev

/* … truncated 2411 chars — edit only what you need near the top … */
