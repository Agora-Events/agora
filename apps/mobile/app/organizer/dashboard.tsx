import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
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

  const fetchEventData = useCallback(async () => {
    if (!selectedEventId) return;

    try {
      setLoading(true);
      const [gatesResult, staffResult] = await Promise.allSettled([
        organizerApi.getEventGates(selectedEventId),
        organizerApi.getStaffAuthorizations(selectedEventId),
      ]);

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

    const apiUrl = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8080';
    const defaultWsUrl = /localhost|127\.0\.0\.1/.test(apiUrl)
      ? 'ws://localhost:8080'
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

  // Build a 

/* … truncated 3790 chars — edit only what you need near the top … */
