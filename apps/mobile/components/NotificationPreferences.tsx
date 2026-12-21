import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Colors from '@/constants/Colors';
import { useNotificationPreferences } from '@/hooks/useNotificationPreferences';
import {
  NOTIFICATION_PREFERENCE_DEFINITIONS,
  type NotificationPermissionStatus,
} from '@/lib/notificationPreferences';
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
} from '@/services/notificationScheduler';

const PERMISSION_COPY: Record<NotificationPermissionStatus, string> = {
  granted: 'Device notifications are allowed.',
  denied: 'Device notifications are blocked in system settings. Your choices below are still saved.',
  undetermined: 'Device notifications have not been allowed yet.',
  unavailable: 'Device notifications are unavailable on this platform.',
};

/** Issue #1909 — notification preferences, independent of OS permission. */
export default function NotificationPreferencesPanel() {
  const { preferences, setPreference, loading, error } = useNotificationPreferences();
  const [permission, setPermission] = useState<NotificationPermissionStatus>('undetermined');
  const [checkingPermission, setCheckingPermission] = useState(true);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const refreshPermission = useCallback(async () => {
    setCheckingPermission(true);
    try {
      setPermission(await getNotificationPermissionStatus());
      setPermissionError(null);
    } catch {
      setPermission('unavailable');
      setPermissionError('Could not check notification permission.');
    } finally {
      setCheckingPermission(false);
    }
  }, []);

  useEffect(() => {
    void refreshPermission();
  }, [refreshPermission]);

  const handleRequestPermission = async () => {
    setCheckingPermission(true);
    try {
      const next = await requestNotificationPermission();
      setPermission(next);
      setPermissionError(null);
    } catch {
      setPermissionError('Could not request notification permission.');
    } finally {
      setCheckingPermission(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.loadingRow}>
        <ActivityIndicator size="small" color={Colors.primaryYellow} />
        <Text style={styles.loadingText}>Loading notification preferences…</Text>
      </View>
    );
  }

  return (
    <View>
      <Text style={styles.description}>
        Choose which updates you want. Preferences are saved on this device and work offline.
      </Text>

      {NOTIFICATION_PREFERENCE_DEFINITIONS.map((definition) => {
        const enabled = preferences[definition.key];
        return (
          <Pressable
            key={definition.key}
            testID={`notification-toggle-${definition.key}`}
            accessibilityRole="switch"
            accessibilityState={{ checked: enabled }}
            accessibilityLabel={definition.title}
            accessibilityHint={definition.description}
            onPress={() => void setPreference(definition.key, !enabled)}
            style={styles.option}
          >
            <View style={styles.optionBody}>
              <Text style={styles.optionTitle}>{definition.title}</Text>
              <Text style={styles.optionDescription}>{definition.description}</Text>
            </View>
            <View style={[styles.switchTrack, enabled && styles.switchTrackOn]}>
              <View style={[styles.switchThumb, enabled && styles.switchThumbOn]} />
            </View>
          </Pressable>
        );
      })}

      {error && (
        <Text testID="notification-preferences-error" style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}

      <View style={styles.permissionCard}>
        <Text style={styles.permissionTitle}>Device permission</Text>
        {checkingPermission ? (
          <ActivityIndicator size="small" color={Colors.primaryYellow} />
        ) : (
          <>
            <Text testID="notification-permission-status" style={styles.permissionStatus}>
              {PERMISSION_COPY[permission]}
            </Text>
            {(permission === 'undetermined' || permission === 'denied') && (
              <Pressable
                testID="request-notification-permission"
                accessibilityRole="button"
                accessibilityLabel="Allow device notifications"
                onPress={() => void handleRequestPermission()}
                style={styles.permissionButton}
              >
                <Text style={styles.permissionButtonText}>Allow device notifications</Text>
              </Pressable>
            )}
            {permissionError && (
              <Text style={styles.error} accessibilityRole="alert">
                {permissionError}
              </Text>
            )}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  description: {
    fontSize: 13,
    color: Colors.secondaryText,
    marginBottom: 12,
  },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  loadingText: { fontSize: 13, color: Colors.secondaryText },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    marginTop: 8,
    gap: 12,
  },
  optionBody: { flex: 1 },
  optionTitle: { fontSize: 15, fontWeight: 'bold', color: Colors.primaryText },
  optionDescription: { fontSize: 12, color: Colors.secondaryText, marginTop: 2 },
  switchTrack: {
    width: 42,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#3A3A3C',
    padding: 2,
    justifyContent: 'center',
  },
  switchTrackOn: { backgroundColor: Colors.primaryYellow },
  switchThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
  },
  switchThumbOn: { alignSelf: 'flex-end', backgroundColor: '#000000' },
  error: { fontSize: 12, color: '#FF3B30', marginTop: 8 },
  permissionCard: {
    marginTop: 16,
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#151517',
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  permissionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primaryText,
    marginBottom: 6,
  },
  permissionStatus: { fontSize: 12, color: Colors.secondaryText, lineHeight: 18 },
  permissionButton: {
    alignSelf: 'flex-start',
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.primaryYellow,
  },
  permissionButtonText: { fontSize: 12, color: Colors.primaryYellow, fontWeight: '700' },
});
