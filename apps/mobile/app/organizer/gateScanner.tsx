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
 *
 * A per-event scan history is kept on-device so gate staff can review recent
 * check-ins after the transient result disappears. Entries are explicitly
 * tagged as server-confirmed or locally queued so a queued scan is never
 * presented as a confirmed admission.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ActivityIndicator,
  TextInput,
  ScrollView,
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

/** Maximum number of recent scans retained per event on-device. */
const MAX_HISTORY_ENTRIES = 50;

type ScanState = 'idle' | 'waiting' | 'approved' | 'denied';

/** Distinct outcomes surfaced to the organizer for manual lookups. */
type LookupOutcome = 'approved' | 'duplicate' | 'invalid' | 'already-used' | 'error';

/** Server-verified attendee context shown after a successful scan. */
type VerifiedAttendee = {
  attendeeName?: string | null;
  ticketTier?: string | null;
};

/**
 * A single scan history entry. Deliberately stores only the minimal fields
 * needed for gate review (reference, result, time, confirmation source) and
 * never persists attendee PII.
 */
type ScanHistoryEntry = {
  id: string;
  reference: string;
  result: CheckInResult;
  /** True only when the server explicitly confirmed this scan. */
  confirmed: boolean;
  scannedAt: number;
};

/** Stand-in for real signature/expiry validation against the event roster. */
function validateTicketToken(token: NfcTicketToken): boolean {
  const ageSeconds = Math.floor(Date.now() / 1000) - token.timestamp;
  return Boolean(token.ticketId) && Boolean(token.signature) && ageSeconds < 60;
}

function formatScanTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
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
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);
  const meshRef = useRef<BleMeshService | null>(null);
  const lookupInFlightRef = useRef(false);

  // Reset history whenever the selected event changes so entries stay scoped.
  useEffect(() => {
    setHistory([]);
  }, [resolvedEventId]);

  const appendHistory = useCallback(
    (entry: Omit<ScanHistoryEntry, 'id' | 'scannedAt'>) => {
      setHistory((prev) => {
        const next: ScanHistoryEntry = {
          ...entry,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          scannedAt: Date.now(),
        };
        return [next, ...prev].slice(0, MAX_HISTORY_ENTRIES);
      });
    },
    [],
  );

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
      // NFC taps are validated locally and queued for mesh sync; they are not
      // server-confirmed until the backend acknowledges them.
      appendHistory({ reference: token.ticketId, result, confirmed: false });
      setState(result);
      await playFeedback(result);
    } catch (e) {
      console.warn('Gate tap read failed', e);
      setState('denied');
      await playFeedback('denied');
    } finally {
      setTimeout(() => setState('idle'), RESULT_DISPLAY_MS);
    }
  }, [appendHistory, playFeedback, resolvedGateId]);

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
        // Server explicitly confirmed this admission.
        appendHistory({
          reference: result.ticketId ?? reference,
          result: 'approved',
          confirmed: true,
        });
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
  }, [appendHistory, manualRef, playFeedback, resolvedEventId, resolvedGateId]);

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

      <View style={styles.historySection}>
        <Text style={styles.historyTitle}>Recent scans</Text>
        {history.length === 0 ? (
          <Text style={styles.historyEmpty}>
            No scans yet for this event. Confirmed and queued scans will appear here.
          </Text>
        ) : (
          <ScrollView style={styles.historyList}>
            {history.map((entry) => (
              <View key={entry.id} style={styles.historyRow}>
                <View style={styles.historyRowMain}>
                  <Text style={styles.historyRef}>{entry.reference}</Text>
                  <Text style={styles.historyTime}>{formatScanTime(entry.scannedAt)}</Text>
                </View>
                <View style={styles.historyRowMeta}>
                  <Text
                    style={[
                      styles.historyResult,
                      entry.result === 'approved'
                        ? styles.historyResultApproved
                        : styles.historyResultDenied,
                    ]}
                  >
                    {entry.result === 'approved' ? 'Approved' : 'Denied'}
                  </Text>
                  <Text
                    style={[
                      styles.historySource,
                      entry.confirmed
                        ? styles.historySourceConfirmed
                        : styles.historySourceQueued,
                    ]}
                  >
                    {entry.confirmed ? 'Server confirmed' : 'Queued (not confirmed)'}
                  </Text>
                </View>
              </View>
            ))}
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

function statusLabel(state: ScanState): string {
  switch (state) {
    case 'approved':
      return 'Approved';
    case 'denied':
      return 'Denied';
    case 'waiting':
      return 'Scanning';
    default:
      return 'Ready';
  }
}

const statusStyles = StyleSheet.create({
  idle: { backgroundColor: Colors.surface },
  waiting: { backgroundColor: Colors.surface },
  approved: { backgroundColor: Colors.success },
  denied: { backgroundColor: Colors.danger },
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
    backgroundColor: Colors.background,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.primaryText,
  },
  subtitle: {
    fontSize: 14,
    color: Colors.secondaryText,
    marginBottom: 16,
  },
  statusCircle: {
    alignSelf: 'center',
    width: 160,
    height: 160,
    borderRadius: 80,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 16,
  },
  statusText: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.primaryText,
  },
  ticketId: {
    textAlign: 'center',
    fontSize: 14,
    color: Colors.secondaryText,
    marginBottom: 12,
  },
  attendeeCard: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: Colors.surface,
    marginBottom: 12,
  },
  attendeeName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.primaryText,
  },
  attendeeTier: {
    fontSize: 14,
    color: Colors.secondaryText,
  },
  historySection: {
    flex: 1,
    marginTop: 8,
  },
  historyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.primaryText,
    marginBottom: 8,
  },
  historyEmpty: {
    fontSize: 14,
    color: Colors.secondaryText,
  },
  historyList: {
    flex: 1,
  },
  historyRow: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  historyRowMain: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  historyRef: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.primaryText,
  },
  historyTime: {
    fontSize: 13,
    color: Colors.secondaryText,
  },
  historyRowMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  historyResult: {
    fontSize: 13,
    fontWeight: '600',
  },
  historyResultApproved: {
    color: Colors.success,
  },
  historyResultDenied: {
    color: Colors.danger,
  },
  historySource: {
    fontSize: 12,
  },
  historySourceConfirmed: {
    color: Colors.success,
  },
  historySourceQueued: {
    color: Colors.secondaryText,
  },
});
