import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  Pressable,
  ActivityIndicator,
  RefreshControl,
  Share,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { useAuth } from '@/hooks/useAuth';
import ScanVelocityChart from '@/components/organizer/ScanVelocityChart';
import {
  organizerApi,
  NotImplementedError,
  GateMetrics,
  ScanVelocityEvent,
  GateHeatmapEvent,
  StaffAuthEvent,
  DelegationQRCode,
  BroadcastAlert,
  OrganizerEventSummary,
} from '@/services/organizerApi';

// Selectable time windows for the live scan metrics. Filtering is performed
// client-side over the telemetry already streamed to the device (WebSocket
// ScanVelocity / GateHeatmap payloads and the initial gate fetch); no backend
// query parameter is required.
type TimeWindowKey = '5m' | '15m' | '60m' | 'all';

const TIME_WINDOWS: { key: TimeWindowKey; label: string; minutes: number | null }[] = [
  { key: '5m', label: 'Last 5 min', minutes: 5 },
  { key: '15m', label: 'Last 15 min', minutes: 15 },
  { key: '60m', label: 'Last 60 min', minutes: 60 },
  { key: 'all', label: 'All time', minutes: null },
];

// Minimal attendee fields returned by the event-scoped roster search. The
// backend enforces staff authorization and only returns these fields; the
// mobile client never persists or logs the roster payload.
type RosterSearchResult = {
  attendee_id: string;
  display_name: string;
  ticket_tier?: string;
  checked_in?: boolean;
};

function getTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export default function OrganizerDashboard() {
  const { user } = useAuth();
  const router = useRouter();
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  // Event switcher (#1929): only events returned for the organizer's own
  // wallet can be selected.
  const [organizerEvents, setOrganizerEvents] = useState<OrganizerEventSummary[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const selectedEventRef = useRef<string | null>(null);
  const [scanVelocityData, setScanVelocityData] = useState<ScanVelocityEvent[]>([]);
  const [gateMetrics, setGateMetrics] = useState<GateMetrics[]>([]);
  const [staffAuthorizations, setStaffAuthorizations] = useState<StaffAuthEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [timeWindow, setTimeWindow] = useState<TimeWindowKey>('15m');
  const [exporting, setExporting] = useState(false);

  // Gate staff roster search state. Lookup is intentionally separate from
  // check-in: opening or viewing a result never marks attendance.
  const [rosterQuery, setRosterQuery] = useState('');
  const [rosterResults, setRosterResults] = useState<RosterSearchResult[]>([]);
  const [rosterSearching, setRosterSearching] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosterSearched, setRosterSearched] = useState(false);

  // "Coming soon" flags for organizer features whose backend endpoints are
  // not implemented yet (see the comment at the top of organizerApi.ts /
  // issue #1791). Set when the API responds 404; the UI renders a
  // coming-soon state for that feature instead of a generic failure.
  const [gatesComingSoon, setGatesComingSoon] = useState(false);
  const [staffComingSoon, setStaffComingSoon] = useState(false);
  const [delegationComingSoon, setDelegationComingSoon] = useState(false);
  const [doorSalesComingSoon, setDoorSalesComingSoon] = useState(false);
  const [broadcastComingSoon, setBroadcastComingSoon] = useState(false);

  // Delegation QR code state
  const [showDelegationModal, setShowDelegationModal] = useState(false);
  const [delegationGateId, setDelegationGateId] = useState('');
  const [delegationStaffWallet, setDelegationStaffWallet] = useState('');
  const [generatedQR, setGeneratedQR] = useState<DelegationQRCode | null>(null);

  // Door sales state
  const [showDoorSalesModal, setShowDoorSalesModal] = useState(false);
  const [doorSalesTierId, setDoorSalesTierId] = useState('');
  const [doorSalesQuantity, setDoorSalesQuantity] = useState('1');
  const [doorSalesEmail, setDoorSalesEmail] = useState('');
  const [doorSalesName, setDoorSalesName] = useState('');

  // Broadcast alert state
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastType, setBroadcastType] = useState<'info' | 'urgent' | 'emergency'>('info');

  const loadOrganizerEvents = useCallback(async () => {
    if (!user?.walletAddress) {
      setOrganizerEvents([]);
      setEventsLoading(false);
      return;
    }
    setEventsLoading(true);
    setEventsError(null);
    try {
      const events = await organizerApi.getOrganizerEvents(user.walletAddress);
      setOrganizerEvents(events);
    } catch (error) {
      console.error('Failed to load organizer events:', error);
      setEventsError('Unable to load your events. Pull to refresh to try again.');
      setOrganizerEvents([]);
    } finally {
      setEventsLoading(false);
    }
  }, [user?.walletAddress]);

  useEffect(() => {
    loadOrganizerEvents();
  }, [loadOrganizerEvents]);

  // Switch events: wipe everything belonging to the previous event before
  // the next event's data loads.
  const selectEvent = useCallback(
    (eventId: string | null) => {
      if (eventId !== null && !organizerEvents.some((e) => e.id === eventId)) return;
      selectedEventRef.current = eventId;
      setScanVelocityData([]);
      setGateMetrics([]);
      setStaffAuthorizations([]);
      setGeneratedQR(null);
      setGatesComingSoon(false);
      setStaffComingSoon(false);
      setDelegationComingSoon(false);
      setDoorSalesComingSoon(false);
      setBroadcastComingSoon(false);
      setShowDelegationModal(false);
      setShowDoorSalesModal(false);
      setShowBroadcastModal(false);
      setSelectedEventId(eventId);
    },
    [organizerEvents]
  );

  // Keep the selection valid: auto-select a single event, and drop a
  // selection that is no longer in the organizer's authorized list.
  useEffect(() => {
    if (eventsLoading) return;
    if (selectedEventId && !organizerEvents.some((e) => e.id === selectedEventId)) {
      selectEvent(null);
    } else if (!selectedEventId && organizerEvents.length === 1) {
      selectEvent(organizerEvents[0].id);
    }
  }, [eventsLoading, organizerEvents, selectedEventId, selectEvent]);

  const selectedEvent = useMemo(
    () => organizerEvents.find((e) => e.id === selectedEventId) ?? null,
    [organizerEvents, selectedEventId]
  );

  const fetchEventData = useCallback(async () => {
    if (!selectedEventId) return;

    try {
      setLoading(true);
      const [gatesResult, staffResult] = await Promise.allSettled([
        organizerApi.getEventGates(selectedEventId),
        organizerApi.getStaffAuthorizations(selectedEventId),
      ]);

      // A different event was selected while this request was in flight:
      // drop the stale results so they can't show under the new event.
      if (selectedEventRef.current !== selectedEventId) return;

      if (gatesResult.status === 'fulfilled') {
        setGateMetrics(gatesResult.value);
        setGatesComingSoon(false);
      } else if (gatesResult.reason instanceof NotImplementedError) {
        setGatesComingSoon(true);
      } else {
        console.error('Failed to fetch gate metrics:', gatesResult.reason);
      }

      if (staffResult.status === 'fulfilled') {
        setStaffAuthorizations(staffResult.value);
        setStaffComingSoon(false);
      } else if (staffResult.reason instanceof NotImplementedError) {
        setStaffComingSoon(true);
      } else {
        console.error('Failed to fetch staff authorizations:', staffResult.reason);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedEventId]);

  useEffect(() => {
    if (selectedEventId) {
      fetchEventData();
    }
  }, [selectedEventId, fetchEventData]);

  // Clear roster search state whenever the selected event changes so results
  // from one event can never be shown for another.
  useEffect(() => {
    setRosterQuery('');
    setRosterResults([]);
    setRosterError(null);
    setRosterSearched(false);
  }, [selectedEventId]);

  const handleRosterSearch = useCallback(async () => {
    const query = rosterQuery.trim();
    if (!selectedEventId || !query) return;

    setRosterSearching(true);
    setRosterError(null);
    setRosterSearched(false);
    try {
      // Server-side authorization is enforced by the roster endpoint; the
      // client only scopes the request to the selected event.
      const results = await organizerApi.searchEventRoster(selectedEventId, query);
      setRosterResults(results);
      setRosterSearched(true);
    } catch (error) {
      if (error instanceof NotImplementedError) {
        setRosterError('Roster search is not available yet.');
      } else {
        setRosterError('Unable to search the roster. Please try again.');
      }
      setRosterResults([]);
    } finally {
      setRosterSearching(false);
    }
  }, [selectedEventId, rosterQuery]);

  // WebSocket connection for live telemetry
  useEffect(() => {
    if (!selectedEventId || !user?.walletAddress) return;

    // Clear telemetry from any previously selected event so its data cannot
    // mix into the newly selected event's metrics.
    setScanVelocityData([]);
    setGateMetrics([]);

    const apiUrl = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3001';
    const defaultWsUrl = /localhost|127\.0\.0\.1/.test(apiUrl)
      ? 'ws://localhost:3001'
      : apiUrl.replace(/\/api\/v1.*$/, '').replace(/^http/, 'ws');
    const wsBaseUrl = (process.env.EXPO_PUBLIC_WS_URL || defaultWsUrl).replace(/\/$/, '');
    const wsUrl = `${wsBaseUrl}/api/v1/ws/organizer`;
    const ws = new WebSocket(wsUrl, undefined, {
      headers: { Authorization: `Bearer ${user.authToken}` },
    });

    ws.onopen = () => {
      setWsConnected(true);
      if (__DEV__) console.log('Organizer WebSocket connected');
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        
        if (data.type === 'ScanVelocity') {
          setScanVelocityData((prev) => {
            const newData = [...prev, data.data];
            return newData.slice(-60); // Keep last 60 data points
          });
        } else if (data.type === 'GateHeatmap') {
          setGateMetrics(data.data.gates);
        } else if (data.type === 'StaffAuth') {
          setStaffAuthorizations((prev) => {
            const existing = prev.findIndex(
              (s) => s.staff_wallet === data.data.staff_wallet
            );
            if (existing >= 0) {
              const updated = [...prev];
              updated[existing] = data.data;
              return updated;
            }
            return [...prev, data.data];
          });
        }
      } catch (error) {
        console.error('Failed to parse WebSocket message:', error);
      }
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      setWsConnected(false);
    };

    ws.onclose = () => {
      setWsConnected(false);
      if (__DEV__) console.log('Organizer WebSocket disconnected');
    };

    return () => {
      ws.close();
    };
  }, [selectedEventId, user?.walletAddress, user?.authToken]);

  const activeWindow = useMemo(
    () => TIME_WINDOWS.find((w) => w.key === timeWindow) ?? TIME_WINDOWS[1],
    [timeWindow]
  );

  // Client-side filtering of the streamed scan velocity points to the active
  // time window. Points without a parseable timestamp are kept only for the
  // "All time" window so they cannot silently skew a bounded range.
  const filteredScanVelocity = useMemo(() => {
    if (activeWindow.minutes === null) return scanVelocityData;
    const cutoff = Date.now() - activeWindow.minutes * 60 * 1000;
    return scanVelocityData.filter((point) => {
      const ts = getTimestamp((point as { timestamp?: unknown }).timestamp);
      return ts !== null && ts >= cutoff;
    });
  }, [scanVelocityData, activeWindow]);


  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadOrganizerEvents(), fetchEventData()]);
    setRefreshing(false);
  };

  const handleGenerateDelegation = async () => {
    if (!selectedEventId || !delegationGateId || !delegationStaffWallet) return;

    try {
      const qr = await organizerApi.generateDelegationQR(
        selectedEventId,
        delegationGateId,
        delegationStaffWallet
      );
      setGeneratedQR(qr);
      setShowDelegationModal(false);
    } catch (error) {
      if (error instanceof NotImplementedError) {
        setDelegationComingSoon(true);
        setShowDelegationModal(false);
      } else {
        console.error('Failed to generate delegation QR:', error);
      }
    }
  };

  const handleCreateDoorTicket = async () => {
    if (!selectedEventId) return;

    try {
      await organizerApi.createDoorTicket({
        event_id: selectedEventId,
        ticket_tier_id: doorSalesTierId,
        quantity: parseInt(doorSalesQuantity) || 1,
        payment_method: 'usdc',
        attendee_email: doorSalesEmail,
        attendee_name: doorSalesName,
      });
      setShowDoorSalesModal(false);
      // Reset form
      setDoorSalesTierId('');
      setDoorSalesQuantity('1');
      setDoorSalesEmail('');
      setDoorSalesName('');
    } catch (error) {
      if (error instanceof NotImplementedError) {
        setDoorSalesComingSoon(true);
        setShowDoorSalesModal(false);
      } else {
        console.error('Failed to create door ticket:', error);
      }
    }
  };

  const handleSendBroadcast = async () => {
    if (!selectedEventId || !broadcastMessage) return;

    try {
      await organizerApi.sendBroadcastAlert({
        event_id: selectedEventId,
        message: broadcastMessage,
        alert_type: broadcastType,
      });
      setShowBroadcastModal(false);
      setBroadcastMessage('');
    } catch (error) {
      if (error instanceof NotImplementedError) {
        setBroadcastComingSoon(true);
        setShowBroadcastModal(false);
      } else {
        console.error('Failed to send broadcast:', error);
      }
    }
  };

  const getCongestionColor = (level: string) => {
    switch (level) {
      case 'low':
        return '#34C759';
      case 'medium':
        return '#FF9500';
      case 'high':
        return '#FF3B30';
      case 'critical':
        return '#FF0000';
      default:
        return '#8E8E93';
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Organizer Dashboard</Text>
          <View style={styles.connectionStatus}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: wsConnected ? '#34C759' : '#FF3B30' },
              ]}
            />
            <Text style={styles.statusText}>
              {wsConnected ? 'Live' : 'Disconnected'}
            </Text>
          </View>
        </View>

        {/* Event Switcher (#1929) */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {organizerEvents.length > 1 ? 'Switch Event' : 'Event'}
          </Text>
          {eventsLoading ? (
            <ActivityIndicator color={Colors.primaryYellow} />
          ) : eventsError ? (
            <Text style={styles.emptyText}>{eventsError}</Text>
          ) : organizerEvents.length === 0 ? (
            <Text style={styles.emptyText}>
              You have no upcoming events to manage yet.
            </Text>
          ) : (
            <>
              {selectedEvent && (
                <Text style={styles.selectedEventTitle} accessibilityRole="header">
                  {selectedEvent.title}
                </Text>
              )}
              {organizerEvents.length > 1 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {organizerEvents.map((evt) => {
                    const active = evt.id === selectedEventId;
                    return (
                      <Pressable
                        key={evt.id}
                        onPress={() => selectEvent(evt.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={[styles.eventChip, active && styles.eventChipActive]}
                      >
                        <Text style={[styles.eventChipText, active && styles.eventChipTextActive]}>
                          {evt.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
              {!selectedEventId && organizerEvents.length > 1 && (
                <Text style={styles.emptyText}>Select an event to view live metrics.</Text>
              )}
            </>
          )}
        </View>

        {selectedEventId && (
          <>
            {/* Live Scan Velocity Chart */}
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>Scan Velocity (scans/min)</Text>
                <Text style={styles.liveIndicator}>LIVE</Text>
              </View>
              <View style={styles.windowRow}>
                {TIME_WINDOWS.map((w) => (
                  <Pressable
                    key={w.key}
                    onPress={() => setTimeWindow(w.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: w.key === timeWindow }}
                    style={[styles.eventChip, w.key === timeWindow && styles.eventChipActive]}
                  >
                    <Text
                      style={[
                        styles.eventChipText,
                        w.key === timeWindow && styles.eventChipTextActive,
                      ]}
                    >
                      {w.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {filteredScanVelocity.length > 0 ? (
                <ScanVelocityChart
                  data={filteredScanVelocity.map((d) => ({
                    timestamp: d.timestamp,
                    value: d.scans_per_minute,
                  }))}
                />
              ) : (
                <View style={styles.emptyState}>
                  <ActivityIndicator color={Colors.primaryYellow} />
                  <Text style={styles.emptyText}>Waiting for live data...</Text>
                </View>
              )}
            </View>

            {/* Gate Heatmap */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Gate Congestion Heatmap</Text>
              {gatesComingSoon ? (
                <Text style={styles.emptyText}>Gate congestion data is coming soon.</Text>
              ) : loading ? (
                <ActivityIndicator color={Colors.primaryYellow} />
              ) : gateMetrics.length === 0 ? (
                <Text style={styles.emptyText}>No gate data available</Text>
              ) : (
                <View style={styles.gateGrid}>
                  {gateMetrics.map((gate) => (
                    <View key={gate.gate_id} style={styles.gateCard}>
                      <Text style={styles.gateName}>{gate.gate_name}</Text>
                      <View style={styles.gateMetrics}>
                        <View style={styles.metricRow}>
                          <Text style={styles.metricLabel}>Wait Time:</Text>
                          <Text style={styles.metricValue}>
                            {gate.current_wait_time_minutes.toFixed(1)} min
                          </Text>
                        </View>
                        <View style={styles.metricRow}>
                          <Text style={styles.metricLabel}>Throughput:</Text>
                          <Text style={styles.metricValue}>
                            {gate.throughput_per_minute.toFixed(1)}/min
                          </Text>
                        </View>
                        <View style={styles.metricRow}>
                          <Text style={styles.metricLabel}>Staff:</Text>
                          <Text style={styles.metricValue}>{gate.staff_count}</Text>
                        </View>
                      </View>
                      <View
                        style={[
                          styles.congestionBadge,
                          { backgroundColor: `${getCongestionColor(gate.congestion_level)}33` },
                        ]}
                      >
                        <Text
                          style={[
                            styles.congestionText,
                            { color: getCongestionColor(gate.congestion_level) },
                          ]}
                        >
                          {gate.congestion_level.toUpperCase()}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {/* Staff Authorizations */}
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>Staff Scanner Authorizations</Text>
                {!staffComingSoon && (
                  <Pressable onPress={() => setShowDelegationModal(true)}>
                    <Text style={styles.addButton}>+ Add Staff</Text>
                  </Pressable>
                )}
              </View>
              {staffComingSoon || delegationComingSoon ? (
                <Text style={styles.emptyText}>Staff delegation is coming soon.</Text>
              ) : loading ? (
                <ActivityIndicator color={Colors.primaryYellow} />
              ) : staffAuthorizations.length === 0 ? (
                <Text style={styles.emptyText}>No staff authorized</Text>
              ) : (
                staffAuthorizations.map((staff) => (
                  <View key={staff.staff_wallet} style={styles.staffRow}>
                    <View style={styles.staffMain}>
                      <Text style={styles.staffWallet}>
                        {staff.staff_wallet.slice(0, 8)}...{staff.staff_wallet.slice(-4)}
                      </Text>
                      <Text style={styles.staffGate}>Gate: {staff.gate_id}</Text>
                    </View>
                    <View
                      style={[
                        styles.authBadge,
                        { backgroundColor: staff.authorized ? '#34C75922' : '#FF3B3022' },
                      ]}
                    >
                      <Text
                        style={[
                          styles.authText,
                          { color: staff.authorized ? '#34C759' : '#FF3B30' },
                        ]}
                      >
                        {staff.authorized ? 'Authorized' : 'Revoked'}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </View>

            {/* Gate roster lookup (lookup only, never checks anyone in) */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Attendee Lookup</Text>
              <Input
                placeholder="Search attendee name"
                value={rosterQuery}
                onChangeText={setRosterQuery}
                onSubmitEditing={handleRosterSearch}
              />
              <Button
                title={rosterSearching ? 'Searching...' : 'Search'}
                onPress={handleRosterSearch}
                disabled={rosterSearching || !rosterQuery.trim()}
              />
              {rosterError ? (
                <Text style={styles.emptyText}>{rosterError}</Text>
              ) : rosterSearched && rosterResults.length === 0 ? (
                <Text style={styles.emptyText}>No attendees found</Text>
              ) : (
                rosterResults.map((r) => (
                  <View key={r.attendee_id} style={styles.staffRow}>
                    <View style={styles.staffMain}>
                      <Text style={styles.staffWallet}>{r.display_name}</Text>
                      {r.ticket_tier ? <Text style={styles.staffGate}>{r.ticket_tier}</Text> : null}
                    </View>
                    <Text style={styles.staffGate}>{r.checked_in ? 'Checked in' : 'Not checked in'}</Text>
                  </View>
                ))
              )}
            </View>

            {/* Quick Actions */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Quick Actions</Text>
              <View style={styles.actionButtons}>
                <Button
                  title={doorSalesComingSoon ? 'Door Sales (Coming Soon)' : 'Door Sales'}
                  onPress={() => setShowDoorSalesModal(true)}
                  style={styles.actionButton}
                  disabled={doorSalesComingSoon}
                />
                <Button
                  title={broadcastComingSoon ? 'Broadcast (Coming Soon)' : 'Send Broadcast'}
                  variant="secondary"
                  onPress={() => setShowBroadcastModal(true)}
                  style={styles.actionButton}
                  disabled={broadcastComingSoon}
                />
              </View>
              {/* Issue #2029 — edit published event details */}
              <Button
                title="✏️ Edit Event Details"
                variant="secondary"
                onPress={() =>
                  router.push(`/edit-event?eventId=${encodeURIComponent(selectedEventId!)}`)
                }
                style={styles.editEventBtn}
                accessibilityLabel="Edit event details"
                accessibilityHint="Opens the edit form for this event's title, description, venue and schedule"
              />
            </View>
          </>
        )}

        {/* Delegation Modal */}
        {showDelegationModal && (
          <View style={styles.modal}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Generate Staff Delegation</Text>
              <Input
                label="Gate ID"
                placeholder="Enter gate ID"
                value={delegationGateId}
                onChangeText={setDelegationGateId}
              />
              <Input
                label="Staff Wallet Address"
                placeholder="Enter wallet address"
                value={delegationStaffWallet}
                onChangeText={setDelegationStaffWallet}
              />
              <View style={styles.modalButtons}>
                <Button
                  title="Cancel"
                  variant="outline"
                  onPress={() => setShowDelegationModal(false)}
                  style={styles.modalButton}
                />
                <Button
                  title="Generate QR"
                  onPress={handleGenerateDelegation}
                  style={styles.modalButton}
                />
              </View>
            </View>
          </View>
        )}

        {/* Door Sales Modal */}
        {showDoorSalesModal && (
          <View style={styles.modal}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Door Ticket Sale</Text>
              <Input
                label="Ticket Tier ID"
                placeholder="Enter ticket tier ID"
                value={doorSalesTierId}
                onChangeText={setDoorSalesTierId}
              />
              <Input
                label="Quantity"
                placeholder="1"
                keyboardType="numeric"
                value={doorSalesQuantity}
                onChangeText={setDoorSalesQuantity}
              />
              <Input
                label="Attendee Email"
                placeholder="email@example.com"
                value={doorSalesEmail}
                onChangeText={setDoorSalesEmail}
              />
              <Input
                label="Attendee Name"
                placeholder="Full name"
                value={doorSalesName}
                onChangeText={setDoorSalesName}
              />
              <View style={styles.modalButtons}>
                <Button
                  title="Cancel"
                  variant="outline"
                  onPress={() => setShowDoorSalesModal(false)}
                  style={styles.modalButton}
                />
                <Button
                  title="Create Ticket"
                  onPress={handleCreateDoorTicket}
                  style={styles.modalButton}
                />
              </View>
            </View>
          </View>
        )}

        {/* Broadcast Modal */}
        {showBroadcastModal && (
          <View style={styles.modal}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Send Broadcast Alert</Text>
              <Input
                label="Message"
                placeholder="Enter your message"
                multiline
                numberOfLines={4}
                value={broadcastMessage}
                onChangeText={setBroadcastMessage}
              />
              <Text style={styles.label}>Alert Type</Text>
              <View style={styles.alertTypes}>
                {(['info', 'urgent', 'emergency'] as const).map((type) => (
                  <Pressable
                    key={type}
                    style={[
                      styles.alertTypeButton,
                      broadcastType === type && styles.alertTypeButtonActive,
                    ]}
                    onPress={() => setBroadcastType(type)}
                  >
                    <Text
                      style={[
                        styles.alertTypeText,
                        broadcastType === type && styles.alertTypeTextActive,
                      ]}
                    >
                      {type.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.modalButtons}>
                <Button
                  title="Cancel"
                  variant="outline"
                  onPress={() => setShowBroadcastModal(false)}
                  style={styles.modalButton}
                />
                <Button
                  title="Send Broadcast"
                  onPress={handleSendBroadcast}
                  style={styles.modalButton}
                />
              </View>
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  selectedEventTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.primaryText,
    marginBottom: 10,
  },
  eventChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#8E8E93',
    marginRight: 8,
    marginBottom: 8,
  },
  eventChipActive: {
    backgroundColor: Colors.primaryYellow,
    borderColor: Colors.primaryYellow,
  },
  eventChipText: {
    color: Colors.primaryText,
    fontSize: 13,
  },
  eventChipTextActive: {
    color: '#000',
    fontWeight: '600',
  },
  windowRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 8,
  },
  container: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
  },
  content: {
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.primaryText,
  },
  connectionStatus: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  statusText: {
    fontSize: 12,
    color: Colors.secondaryText,
  },
  card: {
    backgroundColor: '#1E1E20',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: Colors.primaryText,
  },
  liveIndicator: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#34C759',
    backgroundColor: '#34C75922',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 24,
  },
  emptyText: {
    color: Colors.secondaryText,
    marginTop: 8,
  },
  gateGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -4,
  },
  gateCard: {
    width: '48%',
    marginHorizontal: '1%',
    backgroundColor: '#141416',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
  },
  gateName: {
    fontSize: 14,
    fontWeight: 'bold',
    color: Colors.primaryText,
    marginBottom: 8,
  },
  gateMetrics: {
    marginBottom: 8,
  },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  metricLabel: {
    fontSize: 12,
    color: Colors.secondaryText,
  },
  metricValue: {
    fontSize: 12,
    fontWeight: 'bold',
    color: Colors.primaryText,
  },
  congestionBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  congestionText: {
    fontSize: 10,
    fontWeight: 'bold',
  },
  addButton: {
    fontSize: 14,
    color: Colors.primaryYellow,
    fontWeight: 'bold',
  },
  staffRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#2C2C2E',
  },
  staffMain: {
    flex: 1,
  },
  staffWallet: {
    fontSize: 14,
    fontWeight: 'bold',
    color: Colors.primaryText,
    fontFamily: 'SpaceMono',
  },
  staffGate: {
    fontSize: 12,
    color: Colors.secondaryText,
    marginTop: 2,
  },
  authBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  authText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  actionButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  actionButton: {
    flex: 1,
    marginHorizontal: 4,
  },
  editEventBtn: {
    marginTop: 12,
  },
  modal: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#1E1E20',
    borderRadius: 12,
    padding: 20,
    width: '90%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: Colors.primaryText,
    marginBottom: 16,
  },
  label: {
    fontSize: 14,
    color: Colors.primaryText,
    marginBottom: 8,
    marginTop: 8,
  },
  alertTypes: {
    flexDirection: 'row',
    marginBottom: 16,
  },
  alertTypeButton: {
    flex: 1,
    padding: 10,
    borderRadius: 8,
    backgroundColor: '#141416',
    borderWidth: 1,
    borderColor: '#2C2C2E',
    marginRight: 8,
  },
  alertTypeButtonActive: {
    backgroundColor: Colors.primaryYellow,
    borderColor: Colors.primaryYellow,
  },
  alertTypeText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: Colors.primaryText,
    textAlign: 'center',
  },
  alertTypeTextActive: {
    color: '#000',
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  modalButton: {
    flex: 1,
    marginHorizontal: 4,
  },
});
