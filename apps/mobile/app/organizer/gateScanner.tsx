/**
 * gateScanner.tsx
 *
 * Organizer-facing gate screen. Waits for an NFC tap, validates the
 * resulting ticket token, records the result into the local BLE mesh log
 * so it survives an offline gate, and gives the organizer immediate
 * haptic + audio feedback on approve/deny.
 *
 * Also provides an event-scoped attendee roster search for gate staff when
 * a QR/NFC scan cannot be completed. Lookup is strictly read-only: opening a
 * result never marks attendance.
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

/** How long the last scan result stays on screen before we re-arm the reader. */
const RESULT_DISPLAY_MS = 1500;

/** Base URL for the organizer API. Overridable via env for staging builds. */
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://api.example.com';

type ScanState = 'idle' | 'waiting' | 'approved' | 'denied';

/** Minimum attendee fields returned by the roster search endpoint. */
interface RosterSearchResult {
  attendeeId: string;
  displayName: string;
  ticketType?: string;
  checkedIn: boolean;
}

type RosterSearchState = 'idle' | 'loading' | 'success' | 'empty' | 'error';

/** Stand-in for real signature/expiry validation against the event roster. */
function validateTicketToken(token: NfcTicketToken): boolean {
  const ageSeconds = Math.floor(Date.now() / 1000) - token.timestamp;
  return Boolean(token.ticketId) && Boolean(token.signature) && ageSeconds < 60;
}

export default function GateScannerScreen() {
  const { gateId, eventId } = useLocalSearchParams<{ gateId?: string; eventId?: string }>();
  const resolvedGateId = gateId ?? 'gate-1';

  const [state, setState] = useState<ScanState>('idle');
  const [lastTicketId, setLastTicketId] = useState<string | null>(null);
  const meshRef = useRef<BleMeshService | null>(null);

  // Roster search state — kept separate from scan/check-in state.
  const [searchQuery, setSearchQuery] = useState('');
  const [searchState, setSearchState] = useState<RosterSearchState>('idle');
  const [searchResults, setSearchResults] = useState<RosterSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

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

  /**
   * Event-scoped, read-only roster lookup. Authorization is enforced
   * server-side; the client only sends the event id and query. Results are
   * held in memory only and never persisted to logs or storage.
   */
  const handleRosterSearch = useCallback(async () => {
    const query = searchQuery.trim();
    if (!query || !eventId) {
      setSearchState('idle');
      setSearchResults([]);
      return;
    }

    setSearchState('loading');
    setSearchError(null);
    try {
      const response = await fetch(
        `${API_BASE_URL}/organizer/events/${encodeURIComponent(eventId)}/roster/search?q=${encodeURIComponent(query)}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
      );

      if (response.status === 401 || response.status === 403) {
        setSearchError('You are not authorized to search this event roster.');
        setSearchState('error');
        setSearchResults([]);
        return;
      }
      if (!response.ok) {
        setSearchError('Roster search failed. Please try again.');
        setSearchState('error');
        setSearchResults([]);
        return;
      }

      const data = (await response.json()) as { results?: RosterSearchResult[] };
      const results = Array.isArray(data.results) ? data.results : [];
      setSearchResults(results);
      setSearchState(results.length > 0 ? 'success' : 'empty');
    } catch (e) {
      console.warn('Roster search request failed', e);
      setSearchError('Roster search failed. Please try again.');
      setSearchState('error');
      setSearchResults([]);
    }
  }, [eventId, searchQuery]);

  const pendingCount = meshRef.current?.pendingCount ?? 0;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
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

        <Button title="Tap to Scan" onPress={handleScan} disabled={state === 'waiting'} />

        <View style={styles.rosterSection}>
          <Text style={styles.rosterTitle}>Attendee Lookup</Text>
          <Text style={styles.rosterHint}>
            Search the roster when a scan cannot be completed. Lookup does not check anyone in.
          </Text>

          <TextInput
            style={styles.searchInput}
            placeholder="Search by name or ticket"
            placeholderTextColor={Colors.secondaryText}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={handleRosterSearch}
          />
          <Button
            title="Search Roster"
            onPress={handleRosterSearch}
            disabled={searchState === 'loading' || !searchQuery.trim() || !eventId}
          />

          {searchState === 'loading' && (
            <View style={styles.searchStatusRow}>
              <ActivityIndicator color={Colors.primaryText} />
              <Text style={styles.searchStatusText}>Searching roster…</Text>
            </View>
          )}

          {searchState === 'error' && (
            <Text style={styles.searchErrorText}>{searchError ?? 'Roster search failed.'}</Text>
          )}

          {searchState === 'empty' && (
            <Text style={styles.searchStatusText}>No attendees matched your search.</Text>
          )}

          {searchState === 'success' &&
            searchResults.map((attendee) => (
              <View key={attendee.attendeeId} style={styles.resultRow}>
                <Text style={styles.resultName}>{attendee.displayName}</Text>
                <Text style={styles.resultMeta}>
                  {attendee.ticketType ? `${attendee.ticketType} · ` : ''}
                  {attendee.checkedIn ? 'Checked in' : 'Not checked in'}
                </Text>
              </View>
            ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function statusLabel(state: ScanState): string {
  if (state === 'approved') return 'APPROVED';
  if (state === 'denied') return 'DENIED';
  return 'Ready';
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
  },
  scrollContent: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: { color: Colors.primaryText, fontSize: 22, fontWeight: '700' },
  subtitle: { color: Colors.secondaryText, fontSize: 13, marginTop: 4, marginBottom: 32 },
  statusCircle: {
    width: 200,
    height: 200,
    borderRadius: 100,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 32,
  },
  statusText: { color: Colors.primaryText, fontSize: 24, fontWeight: '800' },
  ticketId: { color: Colors.secondaryText, marginBottom: 16 },
  rosterSection: {
    width: '100%',
    marginTop: 32,
    paddingTop: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#3A3A3C',
  },
  rosterTitle: { color: Colors.primaryText, fontSize: 18, fontWeight: '700' },
  rosterHint: { color: Colors.secondaryText, fontSize: 12, marginTop: 4, marginBottom: 12 },
  searchInput: {
    backgroundColor: '#2C2C2E',
    color: Colors.primaryText,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  searchStatusRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  searchStatusText: { color: Colors.secondaryText, fontSize: 13, marginTop: 12 },
  searchErrorText: { color: Colors.accentRed, fontSize: 13, marginTop: 12 },
  resultRow: {
    width: '100%',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#3A3A3C',
  },
  resultName: { color: Colors.primaryText, fontSize: 15, fontWeight: '600' },
  resultMeta: { color: Colors.secondaryText, fontSize: 12, marginTop: 2 },
});

const statusStyles = StyleSheet.create({
  idle: { backgroundColor: '#2C2C2E' },
  waiting: { backgroundColor: '#2C2C2E' },
  approved: { backgroundColor: '#34C759' },
  denied: { backgroundColor: Colors.accentRed },
});
