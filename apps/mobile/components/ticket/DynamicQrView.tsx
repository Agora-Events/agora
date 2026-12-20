/**
 * DynamicQrView.tsx — Issue #1179 & Issue #2031
 *
 * Renders a rotating QR code for offline ticket verification. The payload is
 * regenerated every PAYLOAD_WINDOW_S seconds via `generateRotatingPayload()`
 * from `lib/crypto.ts`.
 *
 * Error & recovery behavior (Issue #2031):
 * - On any QR generation error, any previously generated payload is cleared
 *   immediately and rotation pauses so a stale QR is never presented as valid.
 * - A clear, user-friendly error state marks the ticket as not currently
 *   scannable and explains whether retrying, reconnecting, or contacting
 *   support is appropriate.
 * - Tapping Retry resumes rotation cleanly and announces the active QR state
 *   for assistive technologies.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  AccessibilityInfo,
  Linking,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { generateRotatingPayload, PAYLOAD_WINDOW_S } from '../../lib/crypto';
import Colors from '@/constants/Colors';

// Refresh slightly more often than the window so the display never lags
// behind by a full window when a window boundary is crossed.
const REFRESH_INTERVAL_MS = (PAYLOAD_WINDOW_S * 1000) / 2; // every 7.5s
const SUPPORT_EMAIL_URL = 'mailto:support@agora.events?subject=Ticket%20QR%20Code%20Issue';

export type QrErrorCategory = 'retry' | 'reconnect' | 'contact_support';

export interface QrErrorGuidance {
  category: QrErrorCategory;
  title: string;
  guidance: string;
  actionHint: string;
  rawMessage: string;
}

/**
 * Classifies a QR generation failure into actionable user guidance explaining
 * whether retrying, reconnecting, or contacting support is appropriate.
 */
export function classifyQrGenerationError(err: unknown): QrErrorGuidance {
  const rawMessage = err instanceof Error ? err.message : 'Failed to generate payload.';
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('secret') ||
    lower.includes('key') ||
    lower.includes('64 byte') ||
    lower.includes('corrupt') ||
    lower.includes('vault') ||
    lower.includes('invalid ticket') ||
    lower.includes('signature')
  ) {
    return {
      category: 'contact_support',
      title: 'Ticket credentials could not be verified',
      guidance:
        'This device could not sign your entry QR code. Try retrying once; if the issue persists, contact Agora support with your ticket ID.',
      actionHint: 'Retry or contact support',
      rawMessage,
    };
  }

  if (
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('connect') ||
    lower.includes('timeout') ||
    lower.includes('clock') ||
    lower.includes('time') ||
    lower.includes('sync')
  ) {
    return {
      category: 'reconnect',
      title: 'Connection or clock sync required',
      guidance:
        'Check your network connection and make sure automatic device time is enabled, then reconnect and retry generating your QR code.',
      actionHint: 'Reconnect and retry',
      rawMessage,
    };
  }

  return {
    category: 'retry',
    title: 'Unable to generate entry QR code',
    guidance:
      'A temporary problem stopped your ticket QR code from refreshing. Tap Retry QR Code to generate a new scannable code.',
    actionHint: 'Retry generating QR code',
    rawMessage,
  };
}

export interface DynamicQrViewProps {
  /**
   * Ticket identifier to embed in the payload (max 16 UTF-8 bytes).
   * Longer strings are truncated at the crypto layer.
   */
  ticketId: string;
  /**
   * 64-byte Ed25519 secret key derived from the purchase secret.
   * The parent is responsible for biometric-gating access to this value.
   */
  secretKey: Uint8Array;
  /**
   * Called each time a new payload is generated. Useful for testing and for
   * parent screens that want to display the payload text alongside the QR.
   */
  onPayloadChange?: (payload: string) => void;
  /**
   * Optional callback invoked when the user taps Contact Support in an error state.
   */
  onContactSupport?: () => void;
}

export default function DynamicQrView({
  ticketId,
  secretKey,
  onPayloadChange,
  onContactSupport,
}: DynamicQrViewProps) {
  const [payload, setPayload] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<QrErrorGuidance | null>(null);
  const [recoveredAnnouncement, setRecoveredAnnouncement] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hadErrorRef = useRef(false);

  const stopRotation = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const regenerate = useCallback((): boolean => {
    try {
      const next = generateRotatingPayload(ticketId, secretKey, Date.now());
      const wasRecovering = hadErrorRef.current;
      hadErrorRef.current = false;
      setPayload(next);
      setErrorInfo(null);
      onPayloadChange?.(next);

      if (wasRecovering) {
        setRecoveredAnnouncement(true);
        AccessibilityInfo.announceForAccessibility?.(
          'Ticket QR code is active and ready to scan.'
        );
      }
      return true;
    } catch (err) {
      // Never leave a stale payload visible after generation fails
      hadErrorRef.current = true;
      setPayload(null);
      setRecoveredAnnouncement(false);
      setErrorInfo(classifyQrGenerationError(err));
      stopRotation();
      AccessibilityInfo.announceForAccessibility?.(
        'Ticket QR code failed to generate and is not currently scannable.'
      );
      return false;
    }
  }, [onPayloadChange, secretKey, stopRotation, ticketId]);

  const startRotation = useCallback(() => {
    stopRotation();
    const ok = regenerate();
    if (ok) {
      intervalRef.current = setInterval(() => {
        regenerate();
      }, REFRESH_INTERVAL_MS);
    }
  }, [regenerate, stopRotation]);

  useEffect(() => {
    startRotation();
    return () => {
      stopRotation();
    };
  }, [startRotation, stopRotation]);

  const handleContactSupport = useCallback(() => {
    if (onContactSupport) {
      onContactSupport();
      return;
    }
    Linking.openURL(SUPPORT_EMAIL_URL).catch(() => {});
  }, [onContactSupport]);

  if (errorInfo) {
    return (
      <View
        style={[styles.container, styles.errorContainer]}
        testID="qr-error-state"
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
      >
        <View style={styles.notScannableBadge} testID="qr-not-scannable-badge">
          <Text style={styles.notScannableText}>NOT CURRENTLY SCANNABLE</Text>
        </View>

        <Text style={styles.errorTitle}>{errorInfo.title}</Text>
        <Text style={styles.errorGuidance}>{errorInfo.guidance}</Text>
        <Text style={styles.errorNextStep} testID="qr-error-category">
          Recommended step: {errorInfo.actionHint}
        </Text>

        <TouchableOpacity
          testID="qr-retry-button"
          onPress={startRotation}
          style={styles.retryButton}
          accessibilityRole="button"
          accessibilityLabel="Retry QR Code"
          accessibilityHint="Attempts to generate a fresh scannable ticket QR code"
        >
          <Text style={styles.retryButtonText}>Retry QR Code</Text>
        </TouchableOpacity>

        {errorInfo.category === 'contact_support' ? (
          <TouchableOpacity
            testID="qr-contact-support-button"
            onPress={handleContactSupport}
            style={styles.supportButton}
            accessibilityRole="button"
            accessibilityLabel="Contact Support"
            accessibilityHint="Opens support contact options for help with your ticket QR code"
          >
            <Text style={styles.supportButtonText}>Contact Support</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  if (!payload) {
    return (
      <View style={styles.container} testID="qr-loading-state">
        <ActivityIndicator
          size="large"
          color={Colors.primaryYellow}
          accessibilityLabel="Generating QR code…"
        />
      </View>
    );
  }

  return (
    <View
      style={styles.container}
      testID="qr-active-container"
      accessible={true}
      accessibilityRole="image"
      accessibilityLabel="Active ticket QR code, ready to scan"
      accessibilityLiveRegion="polite"
    >
      <View style={styles.activeBadge} testID="qr-active-status">
        <Text style={styles.activeBadgeText}>
          {recoveredAnnouncement ? 'QR Restored · Ready to Scan' : 'Ready to Scan'}
        </Text>
      </View>

      <View style={styles.qrWrapper}>
        <QRCode
          value={payload}
          size={240}
          backgroundColor="#FFFFFF"
          color="#000000"
          // Medium error correction (M = ~15% data recovery) balances density
          // and scan reliability; the ~140-char payload fits comfortably.
          ecl="M"
        />
      </View>

      <Text style={styles.refreshHint} accessibilityLiveRegion="polite">
        Active · Refreshes every {PAYLOAD_WINDOW_S}s
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    padding: 20,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    borderRadius: 12,
    backgroundColor: '#1E1E20',
  },
  errorContainer: {
    borderColor: '#FF3B3066',
  },
  notScannableBadge: {
    backgroundColor: '#FF3B3022',
    borderColor: '#FF3B30',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 12,
  },
  notScannableText: {
    color: '#FF3B30',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  errorTitle: {
    color: Colors.primaryText,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 6,
  },
  errorGuidance: {
    color: Colors.secondaryText,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 10,
  },
  errorNextStep: {
    color: Colors.primaryYellow,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 14,
  },
  retryButton: {
    backgroundColor: Colors.primaryYellow,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
    minWidth: 160,
    alignItems: 'center',
  },
  retryButtonText: {
    color: Colors.darkBackground,
    fontSize: 14,
    fontWeight: '700',
  },
  supportButton: {
    marginTop: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3C3C3E',
    minWidth: 160,
    alignItems: 'center',
  },
  supportButtonText: {
    color: Colors.primaryText,
    fontSize: 13,
    fontWeight: '600',
  },
  activeBadge: {
    backgroundColor: '#34C75922',
    borderColor: '#34C75966',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 12,
  },
  activeBadgeText: {
    color: '#34C759',
    fontSize: 11,
    fontWeight: '700',
  },
  qrWrapper: {
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    marginBottom: 12,
  },
  refreshHint: {
    fontSize: 11,
    color: Colors.secondaryText,
    marginTop: 4,
    opacity: 0.8,
  },
});
