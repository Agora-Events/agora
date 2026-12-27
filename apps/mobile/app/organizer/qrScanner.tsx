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
 *
 * Camera initialization errors are surfaced with a visible recovery state,
 * distinguishing permission denial from hardware/startup failure, with a
 * retry action and a route back to the organizer dashboard.
 */

import React, { useCallback, useRef, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  Pressable,
  ActivityIndicator,
  TextInput,
  Alert,
  Platform,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { organizerApi } from '@/services/organizerApi';
import { useRouter } from 'expo-router';

/** How long a scan result stays on screen before the scanner re-arms. */
const RESULT_DISPLAY_MS = 2000;
/** Max age of a scanned payload's timestamp before it's treated as a replay. */
const REPLAY_THRESHOLD_MS = 30_000;
/** Default zoom level used when the camera supports zoom. */
const DEFAULT_ZOOM = 0;
/** Step size for the zoom in/out controls. */
const ZOOM_STEP = 0.1;
/** Max retries for camera initialization. */
const MAX_CAMERA_INIT_RETRIES = 3;
const IS_TORCH_SUPPORTED_PLATFORM = Platform.OS !== 'web';

type CheckInMode = 'checkin' | 'checkout';
type ScanState = 'scanning' | 'processing' | 'success' | 'duplicate' | 'invalid' | 'expired' | 'error';

/** Camera initialization state. */
type CameraInitState = 'checking' | 'ready' | 'permission_denied' | 'hardware_error' | 'unknown_error';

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

/** Clamps a zoom value to the device-supported range. */
function clampZoom(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function formatCameraError(state: CameraInitState): { title: string; message: string } {
  switch (state) {
    case 'permission_denied':
      return {
        title: 'Camera Permission Required',
        message: 'Agora needs camera access to scan attendee ticket QR codes at the gate. Please enable camera permission in system settings.',
      };
    case 'hardware_error':
      return {
        title: 'Camera Unavailable',
        message: 'Unable to initialize the camera. This may be a hardware issue or the camera is in use by another app. Try closing other apps and retrying.',
      };
    case 'unknown_error':
      return {
        title: 'Camera Error',
        message: 'An unexpected error occurred while starting the camera. Please try again or contact support if the issue persists.',
      };
    default:
      return {
        title: 'Camera Error',
        message: 'Unable to start the camera.',
      };
  }
}

export default function QrScannerScreen() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const isFocused = useIsFocused();
  const [mode, setMode] = useState<CheckInMode>('checkin');
  const [state, setState] = useState<ScanState>('scanning');
  const [message, setMessage] = useState<string>('Point the camera at a ticket QR code.');
  const [torch, setTorch] = useState(false);
  const [eventId, setEventId] = useState('');
  const [manualRef, setManualRef] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null);
  const lockedRef = useRef(false);

  // Camera initialization state
  const [cameraInitState, setCameraInitState] = useState<CameraInitState>('checking');
  const [cameraInitRetries, setCameraInitRetries] = useState(0);
  const cameraReadyRef = useRef(false);

  useEffect(() => {
    if (!isFocused || !permission?.granted) {
      setTorch(false);
    }
  }, [isFocused, permission?.granted]);

  const handleCameraReady = useCallback(() => {
    // Expo Camera exposes zoom support via the camera's available zoom range.
    // When the active camera reports a range, enable controls; otherwise hide them.
    const camera = (CameraView as unknown as { getAvailableZoomRange?: () => { min: number; max: number } });
    const range = camera?.getAvailableZoomRange?.();
    if (range && Number.isFinite(range.min) && Number.isFinite(range.max) && range.max > range.min) {
      setZoomRange(range);
      setZoom(clampZoom(DEFAULT_ZOOM, range.min, range.max));
    } else {
      setZoomRange(null);
    }
    if (!cameraReadyRef.current) {
      cameraReadyRef.current = true;
      setCameraInitState('ready');
      setCameraInitRetries(0);
    }
  }, []);

  // Handle camera initialization failure
  const handleCameraError = useCallback((error: unknown) => {
    console.warn('Camera initialization error:', error);
    cameraReadyRef.current = false;

    // Determine error type from error message/code
    const errorMsg = error instanceof Error ? error.message : String(error);
    let newState: CameraInitState = 'unknown_error';

    if (
      errorMsg.includes('permission') ||
      errorMsg.includes('denied') ||
      errorMsg.includes('unauthorized') ||
      errorMsg.includes('not authorized') ||
      errorMsg.includes('Privacy') ||
      errorMsg.includes('privacy')
    ) {
      newState = 'permission_denied';
    } else if (
      errorMsg.includes('in use') ||
      errorMsg.includes('busy') ||
      errorMsg.includes('hardware') ||
      errorMsg.includes('device') ||
      errorMsg.includes('not available') ||
      errorMsg.includes('no camera') ||
      errorMsg.includes('Camera not available')
    ) {
      newState = 'hardware_error';
    }

    setCameraInitState(newState);
  }, []);

  const retryCameraInit = useCallback(() => {
    if (cameraInitRetries >= MAX_CAMERA_INIT_RETRIES) {
      Alert.alert(
        'Max Retries Reached',
        'Camera initialization failed after multiple attempts. Please restart the app or try again later.',
        [{ text: 'OK', style: 'default' }]
      );
      return;
    }
    setCameraInitRetries((prev) => prev + 1);
    setCameraInitState('checking');
    cameraReadyRef.current = false;
    // The CameraView will re-attempt initialization when the key changes
    // We force a remount by toggling a key prop on the CameraView
  }, [cameraInitRetries]);

  const goToDashboard = useCallback(() => {
    router.replace('/organizer');
  }, [router]);

  const adjustZoom = useCallback(
    (delta: number) => {
      if (!zoomRange) return;
      setZoom((current) => clampZoom(current + delta, zoomRange.min, zoomRange.max));
    },
    [zoomRange]
  );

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

  // Render camera error recovery UI
  if (cameraInitState !== 'ready' && cameraInitState !== 'checking') {
    const errorInfo = formatCameraError(cameraInitState);
    const isPermissionError = cameraInitState === 'permission_denied';

    return (
      <SafeAreaView style={styles.errorContainer}>
        <View style={styles.errorCard}>
          <ActivityIndicator color={Colors.primaryText} size="large" accessible={false} style={styles.errorSpinner} />
          <Text style={styles.errorTitle} accessibilityRole="header">{errorInfo.title}</Text>
          <Text style={styles.errorMessage}>{errorInfo.message}</Text>

          {isPermissionError ? (
            <Button
              title="Open Settings"
              onPress={() => {
                // On iOS, this opens app settings; on Android, it opens app info
                // The user must manually toggle the permission
                if (permission?.canAskAgain) {
                  requestPermission();
                }
              }}
              accessibilityRole="button"
              accessibilityLabel="Open Settings"
              accessibilityHint="Opens system settings to grant camera permission"
            />
          ) : (
            <>
              <Button
                title="Retry Camera"
                onPress={retryCameraInit}
                disabled={cameraInitRetries >= MAX_CAMERA_INIT_RETRIES}
                accessibilityRole="button"
                accessibilityLabel="Retry Camera Initialization"
                accessibilityHint="Attempts to initialize the camera again"
              />
              <Button
                title="Go to Dashboard"
                variant="outline"
                onPress={goToDashboard}
                accessibilityRole="button"
                accessibilityLabel="Go to Organizer Dashboard"
                accessibilityHint="Returns to the organizer dashboard without scanning"
              />
            </>
          )}

          <Text style={styles.retryCount}>
            Attempt {cameraInitRetries + 1} of {MAX_CAMERA_INIT_RETRIES}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  // Permission still being checked
  if (!permission) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator color={Colors.primaryText} size="large" accessible={false} />
        <Text style={styles.loadingText}>Checking camera permission…</Text>
      </SafeAreaView>
    );
  }

  // Permission explicitly denied (useCameraPermissions returns granted: false)
  if (!permission.granted) {
    const errorInfo = formatCameraError('permission_denied');
    return (
      <SafeAreaView style={styles.errorContainer}>
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle} accessibilityRole="header">{errorInfo.title}</Text>
          <Text style={styles.errorMessage}>{errorInfo.message}</Text>
          <Button
            title="Grant Camera Access"
            onPress={requestPermission}
            accessibilityRole="button"
            accessibilityLabel="Grant Camera Access"
            accessibilityHint="Prompts for permission to access your camera for scanning ticket QR codes"
          />
          <Button
            title="Go to Dashboard"
            variant="outline"
            onPress={goToDashboard}
            accessibilityRole="button"
            accessibilityLabel="Go to Organizer Dashboard"
            accessibilityHint="Returns to the organizer dashboard without scanning"
          />
        </View>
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
          accessibilityHint="Switches scanner to check-out mode to record attendee exits"
          accessibilityState={{ selected: mode === 'checkout' }}
          style={[styles.modeButton, mode === 'checkout' && styles.modeButtonActive]}
          onPress={() => setMode('checkout')}
        >
          <Text style={[styles.modeButtonText, mode === 'checkout' && styles.modeButtonTextActive]}>
            Check-out
          </Text>
        </Pressable>
      </View>

      {isFocused && permission.granted ? (
        <CameraView
          style={styles.camera}
          facing="back"
          enableTorch={torch && IS_TORCH_SUPPORTED_PLATFORM}
          zoom={zoomRange ? zoom : undefined}
          onCameraReady={handleCameraReady}
          onBarcodeScanned={state === 'scanning' ? handleBarcodeScanned : undefined}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          key={`camera-${cameraInitRetries}`}
          onError={handleCameraError}
        />
      ) : null}

      {zoomRange ? (
        <View style={styles.zoomRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom out"
            accessibilityHint="Decreases camera zoom to scan from further away"
            accessibilityState={{ disabled: zoom <= zoomRange.min }}
            disabled={zoom <= zoomRange.min}
            style={[styles.zoomButton, zoom <= zoomRange.min && styles.zoomButtonDisabled]}
            onPress={() => adjustZoom(-ZOOM_STEP)}
          >
            <Text style={styles.zoomButtonText}>−</Text>
          </Pressable>
          <Text style={styles.zoomLabel} accessibilityLabel={`Zoom ${Math.round(zoom * 100)} percent`}>
            {Math.round(zoom * 100)}%
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom in"
            accessibilityHint="Increases camera zoom to scan from further away"
            accessibilityState={{ disabled: zoom >= zoomRange.max }}
            disabled={zoom >= zoomRange.max}
            style={[styles.zoomButton, zoom >= zoomRange.max && styles.zoomButtonDisabled]}
            onPress={() => adjustZoom(ZOOM_STEP)}
          >
            <Text style={styles.zoomButtonText}>+</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.controlsRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={IS_TORCH_SUPPORTED_PLATFORM ? (torch ? 'Turn torch off' : 'Turn torch on') : 'Torch unavailable'}
          accessibilityHint={IS_TORCH_SUPPORTED_PLATFORM ? 'Toggles the camera flashlight for low-light scanning' : 'The flashlight is unavailable on this platform.'}
          accessibilityState={{ selected: torch, disabled: !IS_TORCH_SUPPORTED_PLATFORM }}
          style={[styles.torchButton, torch && styles.torchButtonActive, !IS_TORCH_SUPPORTED_PLATFORM && styles.torchButtonDisabled]}
          disabled={!IS_TORCH_SUPPORTED_PLATFORM}
          onPress={() => setTorch((prev) => !prev)}
        >
          <Text style={styles.torchButtonText}>
            {IS_TORCH_SUPPORTED_PLATFORM ? (torch ? 'Torch On' : 'Torch Off') : 'Torch unavailable'}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Manual lookup"
          accessibilityHint="Opens manual ticket lookup when a QR code cannot be scanned"
          accessibilityState={{ expanded: manualOpen }}
          style={styles.torchButton}
          onPress={() => setManualOpen((prev) => !prev)}
        >
          <Text style={styles.torchButtonText}>Manual Lookup</Text>
        </Pressable>
      </View>

      <Text style={styles.message}>{message}</Text>

      {manualOpen ? (
        <View style={styles.manualPanel}>
          <TextInput
            style={styles.input}
            placeholder="Event ID"
            placeholderTextColor={Colors.secondaryText}
            value={eventId}
            onChangeText={setEventId}
            accessibilityLabel="Event ID"
          />
          <TextInput
            style={styles.input}
            placeholder="Order or ticket reference"
            placeholderTextColor={Colors.secondaryText}
            value={manualRef}
            onChangeText={setManualRef}
            accessibilityLabel="Order or ticket reference"
          />
          <Button
            title={manualBusy ? 'Verifying…' : 'Verify Ticket'}
            onPress={handleManualLookup}
            disabled={manualBusy}
            accessibilityRole="button"
            accessibilityLabel="Verify Ticket"
            accessibilityHint="Verifies the entered ticket reference against the organizer API"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
    padding: 16,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.background,
  },
  loadingText: {
    marginTop: 16,
    color: Colors.secondaryText,
    fontSize: 16,
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.background,
    padding: 24,
  },
  errorCard: {
    width: '100%',
    maxWidth: 400,
    alignItems: 'center',
    padding: 24,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  errorSpinner: {
    marginBottom: 16,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.primaryText,
    textAlign: 'center',
    marginBottom: 8,
  },
  errorMessage: {
    fontSize: 15,
    color: Colors.secondaryText,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 22,
  },
  retryCount: {
    marginTop: 16,
    fontSize: 12,
    color: Colors.tertiaryText,
    textAlign: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.primaryText,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 15,
    color: Colors.secondaryText,
    marginBottom: 16,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  modeButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  modeButtonActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  modeButtonText: {
    color: Colors.primaryText,
    fontWeight: '600',
  },
  modeButtonTextActive: {
    color: Colors.background,
  },
  camera: {
    flex: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  zoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 12,
  },
  zoomButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomButtonDisabled: {
    opacity: 0.4,
  },
  zoomButtonText: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.primaryText,
  },
  zoomLabel: {
    minWidth: 56,
    textAlign: 'center',
    color: Colors.primaryText,
    fontWeight: '600',
  },
  controlsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  torchButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  torchButtonActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  torchButtonDisabled: {
    opacity: 0.5,
  },
  torchButtonText: {
    color: Colors.primaryText,
    fontWeight: '600',
  },
  message: {
    marginTop: 12,
    color: Colors.secondaryText,
    textAlign: 'center',
  },
  manualPanel: {
    marginTop: 12,
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Colors.primaryText,
  },
});