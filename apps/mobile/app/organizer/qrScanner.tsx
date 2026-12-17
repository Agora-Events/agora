/**
 * qrScanner.tsx
 *
 * Organizer-facing camera scanner for attendee ticket QR codes. Staff pick a
 * Check-in / Check-out mode, point the camera at a ticket's QR code, and get
 * immediate color + haptic feedback while the scan is verified against
 * `/api/v1/tickets/:id/scan`, which prevents double entries server-side.
 *
 * A manual lookup fallback lets staff enter an order/ticket reference when a
 * QR code is damaged or unavailable. Manual lookups are always verified
 * through the organizer API and require an explicit event context.
 */

import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  Pressable,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { organizerApi } from '@/services/organizerApi';

/** How long a scan result stays on screen before the scanner re-arms. */
const RESULT_DISPLAY_MS = 2000;
/** Max age of a scanned payload's timestamp before it's treated as a replay. */
const REPLAY_THRESHOLD_MS = 30_000;

type CheckInMode = 'checkin' | 'checkout';
type ScanState = 'scanning' | 'processing' | 'success' | 'duplicate' | 'invalid' | 'expired' | 'error';

interface ScannedQrPayload {
  payload: {
    id: string;
    qr_type: string;
    data: { ticket_id?: string; [key: string]: unknown };
    created_at: string;
    expires_at: string;
    nonce: string;
  };
  signature: string;
  public_key: string;
}

/** Parses the raw QR text into the signed payload shape, or null if malformed. */
function parseScannedQr(raw: string): ScannedQrPayload | null {
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.signature === 'string' &&
      typeof parsed.public_key === 'string' &&
      parsed.payload &&
      typeof parsed.payload.id === 'string' &&
      typeof parsed.payload.created_at === 'string' &&
      parsed.payload.data
    ) {
      return parsed as ScannedQrPayload;
    }
    return null;
  } catch {
    return null;
  }
}

function isWithinReplayWindow(createdAt: string, nowMs: number): boolean {
  const createdMs = new Date(createdAt).getTime();
  if (Number.isNaN(createdMs)) return false;
  return Math.abs(nowMs - createdMs) <= REPLAY_THRESHOLD_MS;
}

export default function QrScannerScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<CheckInMode>('checkin');
  const [state, setState] = useState<ScanState>('scanning');
  const [message, setMessage] = useState<string>('Point the camera at a ticket QR code.');
  const [torch, setTorch] = useState(false);
  const [eventId, setEventId] = useState('');
  const [manualRef, setManualRef] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const lockedRef = useRef(false);

  const resolveScan = useCallback(async (next: ScanState, nextMessage: string) => {
    setState(next);
    setMessage(nextMessage);

    if (next === 'success') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (next === 'duplicate' || next === 'invalid') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else if (next === 'expired' || next === 'error') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }

    setTimeout(() => {
      lockedRef.current = false;
      setState('scanning');
      setMessage('Point the camera at a ticket QR code.');
    }, RESULT_DISPLAY_MS);
  }, []);

  const processScan = useCallback(
    async (raw: string) => {
      const parsed = parseScannedQr(raw);
      if (!parsed) {
        await resolveScan('invalid', 'This QR code is not a valid Agora ticket.');
        return;
      }

      if (!isWithinReplayWindow(parsed.payload.created_at, Date.now())) {
        await resolveScan('expired', 'This QR code has expired. Ask the attendee to refresh it.');
        return;
      }

      const ticketId = parsed.payload.data.ticket_id;
      if (!ticketId) {
        await resolveScan('invalid', 'QR payload is missing a ticket id.');
        return;
      }

      try {
        const { status, message: apiMessage } = await organizerApi.scanTicket(ticketId, {
          payload: parsed.payload,
          signature: parsed.signature,
          public_key: parsed.public_key,
          mode,
        });

        if (status === 200) {
          await resolveScan('success', apiMessage);
        } else if (status === 409) {
          await resolveScan('duplicate', apiMessage);
        } else {
          await resolveScan('invalid', apiMessage);
        }
      } catch {
        await resolveScan('error', 'Could not reach the server. Check your connection and try again.');
      }
    },
    [mode, resolveScan]
  );

  const handleBarcodeScanned = useCallback(
    ({ data }: { data: string }) => {
      if (lockedRef.current) return;
      lockedRef.current = true;
      setState('processing');
      setMessage('Checking ticket…');
      void processScan(data);
    },
    [processScan]
  );

  const handleManualLookup = useCallback(async () => {
    if (manualBusy || lockedRef.current) return;

    const trimmedEventId = eventId.trim();
    const reference = manualRef.trim();

    if (!trimmedEventId) {
      await resolveScan('invalid', 'Select an event before looking up a ticket.');
      return;
    }

    if (!reference) {
      await resolveScan('invalid', 'Enter an order or ticket reference.');
      return;
    }

    lockedRef.current = true;
    setManualBusy(true);
    setState('processing');
    setMessage('Verifying ticket…');

    try {
      const { status, message: apiMessage } = await organizerApi.lookupTicket(reference, {
        event_id: trimmedEventId,
        mode,
      });

      if (status === 200) {
        await resolveScan('success', apiMessage);
      } else if (status === 409) {
        await resolveScan('duplicate', apiMessage);
      } else if (status === 404) {
        await resolveScan('invalid', apiMessage || 'No ticket found for that reference.');
      } else {
        await resolveScan('invalid', apiMessage);
      }
    } catch {
      await resolveScan('error', 'Could not reach the server. Check your connection and try again.');
    } finally {
      setManualBusy(false);
    }
  }, [eventId, manualRef, manualBusy, mode, resolveScan]);

  if (!permission) {
    return (
      <SafeAreaView style={styles.container}>
        <ActivityIndicator color={Colors.primaryText} size="large" accessible={false} />
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">Camera access needed</Text>
        <Text style={styles.subtitle}>
          Agora needs camera access to scan attendee ticket QR codes at the gate.
        </Text>
        <Button
          title="Grant Camera Access"
          onPress={requestPermission}
          accessibilityRole="button"
          accessibilityLabel="Grant Camera Access"
          accessibilityHint="Prompts for permission to access your camera for scanning ticket QR codes"
        />
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.modeRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Check-in mode"
          accessibilityHint="Switches scanner to check-in mode to admit attendees"
          accessibilityState={{ selected: mode === 'checkin' }}
          style={[styles.modeButton, mode === 'checkin' && styles.modeButtonActive]}
          onPress={() => setMode('checkin')}
        >
          <Text style={[styles.modeButtonText, mode === 'checkin' && styles.modeButtonTextActive]}>
            Check-in
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Check-out mode"
          accessibilityHint="Switches scanner to check-out mode for attendees leaving the venue"
          accessibilityState={{ selected: mode === 'checkout' }}
          style={[styles.modeButton, mode === 'checkout' && styles.modeButtonActive]}
          onPress={() => setMode('checkout')}
        >
          <Text style={[styles.modeButtonText, mode === 'checkout' && styles.modeButtonTextActive]}>
            Check-out
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={torch ? 'Turn off camera torch' : 'Turn on camera torch'}
          accessibilityHint="Toggles camera flashlight on or off"
          accessibilityState={{ checked: torch }}
          style={[styles.torchButton, torch && styles.torchButtonActive]}
          onPress={() => setTorch((prev) => !prev)}
        >
          <Text style={[styles.torchButtonText, torch && styles.torchButtonTextActive]}>
            {torch ? '🔦 On' : '🔦 Off'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.cameraWrapper}>
        <CameraView
          style={StyleSheet.absoluteFillObject}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={state === 'scanning' ? handleBarcodeScanned : undefined}
        />
        <View
          style={[styles.target, targetStyles[state]]}
          accessible={false}
          importantForAccessibility="no"
        />
      </View>

      <View style={styles.footer} accessibilityLiveRegion="polite">
        <Text style={styles.message}>{message}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={manualOpen ? 'Hide manual ticket lookup' : 'Show manual ticket lookup'}
          accessibilityHint="Opens a form to look up a ticket by order or ticket reference"
          style={styles.manualToggle}
          onPress={() => setManualOpen((prev) => !prev)}
        >
          <Text style={styles.manualToggleText}>
            {manualOpen ? 'Hide manual lookup' : 'Manual lookup'}
          </Text>
        </Pressable>

        {manualOpen && (
          <View style={styles.manualPanel}>
            <TextInput
              style={styles.input}
              value={eventId}
              onChangeText={setEventId}
              placeholder="Event ID (required)"
              placeholderTextColor={Colors.secondaryText}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Event ID"
              accessibilityHint="Enter the event ID this ticket belongs to"
            />
            <TextInput
              style={styles.input}
              value={manualRef}
              onChangeText={setManualRef}
              placeholder="Order or ticket reference"
              placeholderTextColor={Colors.secondaryText}
              autoCapitalize="characters"
              autoCorrect={false}
              accessibilityLabel="Order or ticket reference"
              accessibilityHint="Enter the order or ticket reference printed on the ticket"
            />
            <Button
              title={manualBusy ? 'Verifying…' : 'Verify ticket'}
              onPress={handleManualLookup}
              disabled={manualBusy || state === 'processing'}
              accessibilityRole="button"
              accessibilityLabel="Verify ticket"
              accessibilityHint="Verifies the entered reference with the organizer API"
            />
          </View>
        )}
      </View>
    </View>
  );
}

const targetStyles: Record<ScanState, object> = {
  scanning: {},
  processing: {},
  success: {},
  duplicate: {},
  invalid: {},
  expired: {},
  error: {},
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.primaryText,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    color: Colors.secondaryText,
    marginBottom: 16,
  },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 8,
  },
  modeButton: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: Colors.surface,
  },
  modeButtonActive: {
    backgroundColor: Colors.primary,
  },
  modeButtonText: {
    color: Colors.primaryText,
    fontWeight: '600',
  },
  modeButtonTextActive: {
    color: Colors.background,
  },
  torchButton: {
    marginLeft: 'auto',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: Colors.surface,
  },
  torchButtonActive: {
    backgroundColor: Colors.primary,
  },
  torchButtonText: {
    color: Colors.primaryText,
    fontWeight: '600',
  },
  torchButtonTextActive: {
    color: Colors.background,
  },
  cameraWrapper: {
    flex: 1,
    overflow: 'hidden',
  },
  target: {
    position: 'absolute',
    top: '25%',
    left: '15%',
    width: '70%',
    height: '50%',
    borderWidth: 2,
    borderColor: Colors.primary,
    borderRadius: 12,
  },
  footer: {
    padding: 16,
    gap: 12,
  },
  message: {
    fontSize: 15,
    color: Colors.primaryText,
    textAlign: 'center',
  },
  manualToggle: {
    alignSelf: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  manualToggleText: {
    color: Colors.primary,
    fontWeight: '600',
  },
  manualPanel: {
    gap: 10,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    color: Colors.primaryText,
    backgroundColor: Colors.surface,
  },
});
