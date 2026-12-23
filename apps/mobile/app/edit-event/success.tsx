/**
 * edit-event/success.tsx
 *
 * Issue #2029 — edit published event details.
 *
 * Confirmation screen shown after a successful PATCH. Displays which fields
 * the organizer changed and offers two navigation options:
 *   • View the updated event details page.
 *   • Return to the organizer dashboard.
 */
import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { useEditEventForm } from '@/hooks/useEditEventForm';

/** Human-readable labels for the tracked field keys. */
const FIELD_LABELS: Record<string, string> = {
  title: 'Event title',
  description: 'Description',
  category: 'Category',
  eventDate: 'Event date',
  eventTime: 'Start time',
  locationType: 'Location type',
  venueName: 'Venue name',
  venueAddress: 'Venue address',
  virtualLink: 'Virtual link',
  coverImageUrl: 'Cover image',
};

export default function EditEventSuccess() {
  const router = useRouter();
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const { changedFields, resetEdit } = useEditEventForm();

  const changedList = Array.from(changedFields)
    .map((f) => FIELD_LABELS[f] ?? f)
    .filter(Boolean);

  const handleViewEvent = () => {
    resetEdit();
    router.replace(`/event/${eventId}`);
  };

  const handleDashboard = () => {
    resetEdit();
    router.replace('/organizer/dashboard');
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.iconRow}>
        <Text style={styles.icon}>✅</Text>
      </View>

      <Text style={styles.heading}>Event updated</Text>
      <Text style={styles.subheading}>
        Your changes are live. Attendees will see the updated details immediately.
      </Text>

      {changedList.length > 0 && (
        <View style={styles.changedCard}>
          <Text style={styles.changedTitle}>What changed</Text>
          {changedList.map((label) => (
            <View key={label} style={styles.changedRow}>
              <Text style={styles.bullet}>•</Text>
              <Text style={styles.changedLabel}>{label}</Text>
            </View>
          ))}
        </View>
      )}

      <Button
        title="View Updated Event"
        onPress={handleViewEvent}
        style={styles.primaryBtn}
      />
      <Button
        title="Organizer Dashboard"
        variant="secondary"
        onPress={handleDashboard}
        style={styles.secondaryBtn}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
  },
  content: {
    padding: 24,
    paddingBottom: 60,
    alignItems: 'center',
  },
  iconRow: {
    marginTop: 32,
    marginBottom: 20,
  },
  icon: {
    fontSize: 56,
  },
  heading: {
    fontSize: 24,
    fontWeight: '700',
    color: Colors.primaryText,
    marginBottom: 10,
    textAlign: 'center',
  },
  subheading: {
    fontSize: 14,
    color: Colors.secondaryText,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 32,
  },
  changedCard: {
    width: '100%',
    backgroundColor: '#1E1E20',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    padding: 16,
    marginBottom: 32,
  },
  changedTitle: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    color: Colors.primaryYellow,
    letterSpacing: 1,
    marginBottom: 12,
  },
  changedRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 6,
    gap: 8,
  },
  bullet: {
    color: Colors.primaryYellow,
    fontSize: 14,
    lineHeight: 20,
  },
  changedLabel: {
    fontSize: 14,
    color: Colors.primaryText,
    lineHeight: 20,
  },
  primaryBtn: {
    width: '100%',
    marginBottom: 12,
  },
  secondaryBtn: {
    width: '100%',
  },
});
