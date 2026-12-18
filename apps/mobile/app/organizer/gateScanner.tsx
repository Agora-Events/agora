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
 *
 * Displays the offline scan queue status (pending count, last sync time,
 * sync errors with retry) and distinguishes queued check-ins from
 * server-confirmed ones in the history.
 *
 * Scan history supports search by ticket reference and filtering by result
 * status and confirmation state. Filters compose and work offline when
 * cached. Clear filters restores the complete available history.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ActivityIndicator,
  TextInput,
  ScrollView,
  RefreshControl,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Audio } from 'expo-av';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { readTicketTap, NfcTicketToken } from '@/services/nfcService';
import { BleMeshService, CheckInResult, QueueStatus, SyncStatus } from '@/services/bleMeshService';
import { organizerApi } from '@/services/organizerApi';

/** How long the last scan result stays on screen before we re-arm the reader. */
const RESULT_DISPLAY_MS = 1500;

/** Base URL for the organizer API. Overridable via env for staging builds. */
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://api.example.com';

/** Max history entries to keep in memory. */
const MAX_HISTORY_ENTRIES = 200;

/** How often to poll the queue status for live updates. */
const QUEUE_STATUS_POLL_MS = 3000;

type ScanState = 'idle' | 'waiting' | 'approved' | 'denied';

/** Minimum attendee fields returned by the roster search endpoint. */
interface RosterSearchResult {
  attendeeId: string;
  displayName: string;
  ticketType?: string;
  checkedIn: boolean;
}

type RosterSearchState = 'idle' | 'loading' | 'success' | 'empty' | 'error';

type LookupOutcome = 'approved' | 'denied' | 'invalid' | 'error';

interface VerifiedAttendee {
  attendeeName: string | null;
  ticketTier: string | null;
}

interface ScanHistoryEntry {
  id: string;
  reference: string;
  result: string;
  confirmed: boolean;
  scannedAt: number;
}

/** Filter options for scan history. */
type HistoryFilterStatus = 'all' | 'approved' | 'denied';
type HistoryFilterConfirmed = 'all' | 'confirmed' | 'queued';

interface HistoryFilters {
  searchQuery: string;
  status: HistoryFilterStatus;
  confirmed: HistoryFilterConfirmed;
  dateFrom: number | null; // Unix ms
  dateTo: number | null; // Unix ms
}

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

function formatDate(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatLastSynced(ts: number | null): string {
  if (!ts) return 'Never';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function syncStatusLabel(status: SyncStatus): string {
  switch (status) {
    case 'syncing':
      return 'Syncing…';
    case 'success':
      return 'Synced';
    case 'failed':
      return 'Failed';
    default:
      return 'Idle';
  }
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

  // Queue status state
  const [queueStatus, setQueueStatus] = useState<QueueStatus>({
    pendingCount: 0,
    lastSyncedAt: null,
    syncStatus: 'idle',
    lastError: null,
    isSyncing: false,
  });
  const queuePollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Scan history filter state
  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>({
    searchQuery: '',
    status: 'all',
    confirmed: 'all',
    dateFrom: null,
    dateTo: null,
  });
  const [historyFilterExpanded, setHistoryFilterExpanded] = useState(false);

  // Reset history and filters whenever the selected event changes so entries stay scoped.
  useEffect(() => {
    setHistory([]);
    setHistoryFilters({
      searchQuery: '',
      status: 'all',
      confirmed: 'all',
      dateFrom: null,
      dateTo: null,
    });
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

    // Start polling queue status for live updates
    queuePollTimerRef.current = setInterval(() => {
      if (meshRef.current) {
        setQueueStatus(meshRef.current.getQueueStatus());
      }
    }, QUEUE_STATUS_POLL_MS);

    return () => {
      mesh.stop().catch(() => {});
      if (queuePollTimerRef.current) {
        clearInterval(queuePollTimerRef.current);
        queuePollTimerRef.current = null;
      }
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

  const handleManualSync = useCallback(async () => {
    if (!meshRef.current || queueStatus.isSyncing) return;
    const attempted = await meshRef.current.flushNow(resolvedGateId);
    if (attempted) {
      // Optimistically update UI; the poll will pick up the final status
      setQueueStatus((prev) => ({ ...prev, syncStatus: 'syncing', isSyncing: true }));
    }
  }, [queueStatus.isSyncing, resolvedGateId]);

  const handleRefresh = useCallback(async () => {
    await handleManualSync();
  }, [handleManualSync]);

  // Apply filters to history (works offline since history is in memory)
  const filteredHistory = useMemo(() => {
    let result = [...history];

    // Search query filter (case-insensitive substring match on reference)
    if (historyFilters.searchQuery.trim()) {
      const query = historyFilters.searchQuery.trim().toLowerCase();
      result = result.filter((entry) =>
        entry.reference.toLowerCase().includes(query)
      );
    }

    // Status filter
    if (historyFilters.status !== 'all') {
      result = result.filter((entry) => entry.result === historyFilters.status);
    }

    // Confirmation status filter
    if (historyFilters.confirmed !== 'all') {
      if (historyFilters.confirmed === 'confirmed') {
        result = result.filter((entry) => entry.confirmed);
      } else if (historyFilters.confirmed === 'queued') {
        result = result.filter((entry) => !entry.confirmed);
      }
    }

    // Date range filter
    if (historyFilters.dateFrom !== null) {
      result = result.filter((entry) => entry.scannedAt >= historyFilters.dateFrom!);
    }
    if (historyFilters.dateTo !== null) {
      result = result.filter((entry) => entry.scannedAt <= historyFilters.dateTo!);
    }

    // Sort newest first
    result.sort((a, b) => b.scannedAt - a.scannedAt);

    return result;
  }, [history, historyFilters]);

  const hasActiveFilters = useMemo(() => {
    return (
      historyFilters.searchQuery.trim() !== '' ||
      historyFilters.status !== 'all' ||
      historyFilters.confirmed !== 'all' ||
      historyFilters.dateFrom !== null ||
      historyFilters.dateTo !== null
    );
  }, [historyFilters]);

  const clearFilters = useCallback(() => {
    setHistoryFilters({
      searchQuery: '',
      status: 'all',
      confirmed: 'all',
      dateFrom: null,
      dateTo: null,
    });
  }, []);

  const setQuickDateFilter = useCallback((days: number) => {
    const now = Date.now();
    const from = now - days * 24 * 60 * 60 * 1000;
    setHistoryFilters((prev) => ({ ...prev, dateFrom: from, dateTo: now }));
  }, []);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={queueStatus.isSyncing} onRefresh={handleRefresh} />
        }
      >
        <View style={styles.headerRow}>
          <Text style={styles.title}>Gate {resolvedGateId}</Text>
        </View>

        {/* Queue Status Card */}
        <View style={styles.queueCard}>
          <View style={styles.queueRow}>
            <View style={styles.queueStat}>
              <Text style={styles.queueStatLabel}>Queued</Text>
              <Text style={styles.queueStatValue}>{queueStatus.pendingCount}</Text>
            </View>
            <View style={styles.queueStat}>
              <Text style={styles.queueStatLabel}>Last Synced</Text>
              <Text style={styles.queueStatValue}>{formatLastSynced(queueStatus.lastSyncedAt)}</Text>
            </View>
            <View style={styles.queueStat}>
              <Text style={styles.queueStatLabel}>Status</Text>
              <Text
                style={[
                  styles.queueStatValue,
                  queueStatus.syncStatus === 'failed' && styles.queueStatError,
                  queueStatus.syncStatus === 'success' && styles.queueStatSuccess,
                  queueStatus.syncStatus === 'syncing' && styles.queueStatSyncing,
                ]}
              >
                {syncStatusLabel(queueStatus.syncStatus)}
              </Text>
            </View>
          </View>
          {queueStatus.lastError && (
            <View style={styles.queueErrorRow}>
              <Text style={styles.queueErrorText}>Last sync failed: {queueStatus.lastError}</Text>
              <Button
                title="Retry Sync"
                onPress={handleManualSync}
                disabled={queueStatus.isSyncing}
                variant="outline"
                style={styles.retryButton}
              />
            </View>
          )}
        </View>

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

        {/* Scan History with Search & Filters */}
        <View style={styles.historySection}>
          <View style={styles.historyHeader}>
            <Text style={styles.historyTitle}>Recent Scans</Text>
            <Button
              title={historyFilterExpanded ? 'Hide Filters' : 'Show Filters'}
              variant="outline"
              onPress={() => setHistoryFilterExpanded((prev) => !prev)}
              style={styles.filterToggleButton}
            />
          </View>

          {historyFilterExpanded && (
            <View style={styles.filterPanel}>
              <TextInput
                style={styles.filterInput}
                placeholder="Search by ticket reference"
                placeholderTextColor={Colors.secondaryText}
                value={historyFilters.searchQuery}
                onChangeText={(text) => setHistoryFilters((prev) => ({ ...prev, searchQuery: text }))}
                autoCapitalize="none"
                autoCorrect={false}
              />

              <View style={styles.filterRow}>
                <View style={styles.filterSelect}>
                  <Text style={styles.filterSelectLabel}>Result</Text>
                  <TextInput
                    style={styles.filterSelectInput}
                    value={historyFilters.status === 'all' ? 'All' : historyFilters.status}
                    editable={false}
                    onFocus={() => {
                      // Simple picker via alert for now
                    }}
                  />
                </View>
                <View style={styles.filterSelect}>
                  <Text style={styles.filterSelectLabel}>Source</Text>
                  <TextInput
                    style={styles.filterSelectInput}
                    value={
                      historyFilters.confirmed === 'all'
                        ? 'All'
                        : historyFilters.confirmed === 'confirmed'
                        ? 'Server-confirmed'
                        : 'Queued (offline)'
                    }
                    editable={false}
                  />
                </View>
              </View>

              <View style={styles.filterRow}>
                <View style={styles.filterSelect}>
                  <Text style={styles.filterSelectLabel}>From</Text>
                  <TextInput
                    style={styles.filterSelectInput}
                    value={historyFilters.dateFrom ? formatDate(historyFilters.dateFrom) : 'Any'}
                    editable={false}
                  />
                </View>
                <View style={styles.filterSelect}>
                  <Text style={styles.filterSelectLabel}>To</Text>
                  <TextInput
                    style={styles.filterSelectInput}
                    value={historyFilters.dateTo ? formatDate(historyFilters.dateTo) : 'Any'}
                    editable={false}
                  />
                </View>
              </View>

              <View style={styles.filterQuickDates}>
                <Text style={styles.filterQuickLabel}>Quick ranges:</Text>
                <View style={styles.filterQuickButtons}>
                  <Button
                    title="Today"
                    variant="outline"
                    size="small"
                    onPress={() => setQuickDateFilter(0)}
                  />
                  <Button
                    title="7 days"
                    variant="outline"
                    size="small"
                    onPress={() => setQuickDateFilter(7)}
                  />
                  <Button
                    title="30 days"
                    variant="outline"
                    size="small"
                    onPress={() => setQuickDateFilter(30)}
                  />
                  <Button
                    title="All"
                    variant="outline"
                    size="small"
                    onPress={() => setHistoryFilters((prev) => ({ ...prev, dateFrom: null, dateTo: null }))}
                  />
                </View>
              </View>

              {hasActiveFilters && (
                <Button
                  title="Clear Filters"
                  variant="outline"
                  onPress={clearFilters}
                  style={styles.clearFiltersButton}
                />
              )}
            </View>
          )}

          {filteredHistory.length === 0 ? (
            <Text style={styles.historyEmpty}>
              {history.length === 0 ? 'No scans yet.' : 'No scans match your filters.'}
            </Text>
          ) : (
            <View style={styles.historyList}>
              {filteredHistory.map((entry) => (
                <View key={entry.id} style={styles.historyRow}>
                  <View style={styles.historyRowMain}>
                    <Text style={styles.historyRef}>{entry.reference}</Text>
                    <Text style={styles.historyTime}>{formatScanTime(entry.scannedAt)}</Text>
                  </View>
                  <View style={styles.historyRowMeta}>
                    <Text
                      style={[
                        styles.historyResult,
                        entry.result === 'approved' ? styles.historyResultApproved : styles.historyResultDenied,
                      ]}
                    >
                      {entry.result}
                    </Text>
                    <Text
                      style={[
                        styles.historySource,
                        entry.confirmed ? styles.historySourceConfirmed : styles.historySourceQueued,
                      ]}
                    >
                      {entry.confirmed ? 'Server-confirmed' : 'Queued (offline)'}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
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
    backgroundColor: Colors.darkBackground,
  },
  scrollContent: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  headerRow: {
    width: '100%',
    alignItems: 'center',
    marginBottom: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.primaryText,
  },
  queueCard: {
    width: '100%',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  queueRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  queueStat: {
    alignItems: 'center',
  },
  queueStatLabel: {
    fontSize: 11,
    color: Colors.secondaryText,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  queueStatValue: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.primaryText,
    marginTop: 2,
  },
  queueStatError: {
    color: Colors.danger,
  },
  queueStatSuccess: {
    color: Colors.success,
  },
  queueStatSyncing: {
    color: Colors.primary,
  },
  queueErrorRow: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  queueErrorText: {
    fontSize: 12,
    color: Colors.danger,
    flex: 1,
  },
  retryButton: {
    marginLeft: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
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
    width: '100%',
    marginTop: 8,
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  historyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.primaryText,
  },
  filterToggleButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  filterPanel: {
    width: '100%',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  filterInput: {
    backgroundColor: '#2C2C2E',
    color: Colors.primaryText,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  filterSelect: {
    flex: 1,
  },
  filterSelectLabel: {
    fontSize: 11,
    color: Colors.secondaryText,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  filterSelectInput: {
    backgroundColor: '#2C2C2E',
    color: Colors.primaryText,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  filterQuickDates: {
    marginBottom: 12,
  },
  filterQuickLabel: {
    fontSize: 11,
    color: Colors.secondaryText,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  filterQuickButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  clearFiltersButton: {
    alignSelf: 'flex-start',
  },
  historyEmpty: {
    fontSize: 14,
    color: Colors.secondaryText,
    textAlign: 'center',
    paddingVertical: 16,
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
