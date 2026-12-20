/**
 * organizer/edit-event/[id].tsx — Issue #2029
 *
 * Allows the owning organizer (or an explicitly authorized staff member) to
 * edit published event details (title, description, venue/location, category,
 * and schedule).
 *
 * - Enforces organizer/authorized-staff authorization before showing edit actions.
 * - Loads existing event details before editing.
 * - Preserves all unsaved edits when a save error occurs so nothing is lost.
 * - Refreshes event details on save and clearly indicates which fields changed.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Pressable,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Colors from '@/constants/Colors';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import {
  canEditEvent,
  computeChangedEventFields,
  organizerApi,
  type EditableEventDetails,
  type EventEditPatch,
} from '@/services/organizerApi';

const CATEGORIES = [
  'Technology',
  'Music',
  'Art',
  'Finance',
  'Sports',
  'Education',
  'Networking',
  'Other',
];

function splitIsoDateTime(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return { date: '', time: '' };
  const date = parsed.toISOString().slice(0, 10);
  const time = parsed.toISOString().slice(11, 16);
  return { date, time };
}

interface ValidationErrors {
  title?: string;
  location?: string;
  startDate?: string;
  startTime?: string;
  endDate?: string;
  endTime?: string;
}

export default function EditPublishedEventScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const eventId = Array.isArray(id) ? id[0] : id ?? '';
  const router = useRouter();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [event, setEvent] = useState<EditableEventDetails | null>(null);

  // Form fields (preserved across save errors)
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [category, setCategory] = useState('');
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('');

  const [validationErrors, setValidationErrors] = useState<ValidationErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedChangedFields, setSavedChangedFields] = useState<string[] | null>(null);

  const populateForm = useCallback((details: EditableEventDetails) => {
    setTitle(details.title);
    setDescription(details.description);
    setLocation(details.location);
    setCategory(details.category);
    const startParts = splitIsoDateTime(details.start_time);
    setStartDate(startParts.date);
    setStartTime(startParts.time);
    const endParts = splitIsoDateTime(details.end_time);
    setEndDate(endParts.date);
    setEndTime(endParts.time);
  }, []);

  const loadEvent = useCallback(async () => {
    if (!eventId) {
      setLoadError('No event ID was provided.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const details = await organizerApi.getEditableEvent(eventId);
      setEvent(details);
      populateForm(details);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load event details.');
    } finally {
      setLoading(false);
    }
  }, [eventId, populateForm]);

  useEffect(() => {
    void loadEvent();
  }, [loadEvent]);

  const isAuthorized = useMemo(
    () => (event ? canEditEvent(event, user?.walletAddress) : false),
    [event, user?.walletAddress]
  );

  const buildPatch = (): { patch: EventEditPatch | null; errors: ValidationErrors } => {
    const errors: ValidationErrors = {};

    if (!title.trim() || title.trim().length < 3) {
      errors.title = 'Title must be at least 3 characters.';
    }
    if (!location.trim()) {
      errors.location = 'Venue or virtual location is required.';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate.trim())) {
      errors.startDate = 'Enter start date as YYYY-MM-DD.';
    }
    if (!/^\d{2}:\d{2}$/.test(startTime.trim())) {
      errors.startTime = 'Enter start time as HH:MM.';
    }

    let startIso = '';
    if (!errors.startDate && !errors.startTime) {
      const parsedStart = new Date(`${startDate.trim()}T${startTime.trim()}:00.000Z`);
      if (Number.isNaN(parsedStart.getTime())) {
        errors.startDate = 'Invalid start date or time.';
      } else {
        startIso = parsedStart.toISOString();
      }
    }

    let endIso: string | null = null;
    if (endDate.trim() || endTime.trim()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate.trim())) {
        errors.endDate = 'Enter end date as YYYY-MM-DD.';
      }
      if (!/^\d{2}:\d{2}$/.test(endTime.trim())) {
        errors.endTime = 'Enter end time as HH:MM.';
      }
      if (!errors.endDate && !errors.endTime) {
        const parsedEnd = new Date(`${endDate.trim()}T${endTime.trim()}:00.000Z`);
        if (Number.isNaN(parsedEnd.getTime())) {
          errors.endDate = 'Invalid end date or time.';
        } else if (startIso && parsedEnd.getTime() <= new Date(startIso).getTime()) {
          errors.endTime = 'End time must be after start time.';
        } else {
          endIso = parsedEnd.toISOString();
        }
      }
    }

    if (Object.keys(errors).length > 0) {
      return { patch: null, errors };
    }

    return {
      patch: {
        title: title.trim(),
        description: description.trim(),
        location: location.trim(),
        start_time: startIso,
        end_time: endIso,
        category: category.trim(),
      },
      errors: {},
    };
  };

  const handleSave = async () => {
    if (!event || !isAuthorized || saving) return;

    setSaveError(null);
    setSavedChangedFields(null);

    const { patch, errors } = buildPatch();
    setValidationErrors(errors);
    if (!patch) return;

    const changedFields = computeChangedEventFields(
      {
        title: event.title,
        description: event.description,
        location: event.location,
        start_time: event.start_time,
        end_time: event.end_time,
        category: event.category,
      },
      patch
    );

    if (changedFields.length === 0) {
      setSavedChangedFields([]);
      return;
    }

    setSaving(true);
    try {
      const updated = await organizerApi.updateEventDetails(event.id, patch);
      const merged: EditableEventDetails = {
        ...event,
        ...updated,
        organizer_wallet: updated.organizer_wallet ?? event.organizer_wallet,
        authorized_staff_wallets:
          updated.authorized_staff_wallets.length > 0
            ? updated.authorized_staff_wallets
            : event.authorized_staff_wallets,
      };
      setEvent(merged);
      populateForm(merged);
      setSavedChangedFields(changedFields);
    } catch (err: unknown) {
      // Preserve unsaved form inputs so the organizer can fix or retry
      setSaveError(
        err instanceof Error ? err.message : 'Unable to save event changes. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.container, styles.centerState]} testID="edit-event-loading">
        <ActivityIndicator size="large" color={Colors.primaryYellow} />
        <Text style={styles.stateText}>Loading event details…</Text>
      </View>
    );
  }

  if (loadError || !event) {
    return (
      <View style={[styles.container, styles.centerState]} testID="edit-event-load-error">
        <Text style={styles.errorText}>{loadError ?? 'Event not found.'}</Text>
        <Button title="Retry" onPress={loadEvent} style={styles.actionBtn} />
      </View>
    );
  }

  if (!isAuthorized) {
    return (
      <View
        style={[styles.container, styles.centerState]}
        testID="edit-event-unauthorized"
        accessibilityRole="alert"
      >
        <Text style={styles.heading}>Not Authorized to Edit</Text>
        <Text style={styles.stateText}>
          Only the owning organizer or an explicitly authorized staff member can edit this
          published event.
        </Text>
        <Button
          title="Back to Dashboard"
          variant="outline"
          onPress={() => router.back()}
          style={styles.actionBtn}
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      testID="edit-event-form"
    >
      <Text style={styles.heading}>Edit Published Event</Text>
      <Text style={styles.subheading}>
        Update your event title, venue, description, or schedule. Attendees will see the latest
        details after you save.
      </Text>

      {saveError ? (
        <View
          style={styles.errorBanner}
          testID="edit-event-save-error"
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          <Text style={styles.errorBannerTitle}>Could not save changes</Text>
          <Text style={styles.errorBannerText}>
            {saveError} Your unsaved edits have been kept so you can retry.
          </Text>
        </View>
      ) : null}

      {savedChangedFields !== null ? (
        <View
          style={styles.successBanner}
          testID="edit-event-save-success"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.successBannerTitle}>
            {savedChangedFields.length > 0 ? 'Event Updated' : 'No Changes to Save'}
          </Text>
          {savedChangedFields.length > 0 ? (
            <Text style={styles.successBannerText}>
              Updated fields: {savedChangedFields.join(', ')}
            </Text>
          ) : (
            <Text style={styles.successBannerText}>
              All fields already match the published event.
            </Text>
          )}
        </View>
      ) : null}

      <Input
        testID="edit-event-title-input"
        label="Event Title *"
        value={title}
        onChangeText={setTitle}
        error={validationErrors.title}
        maxLength={120}
      />

      <Input
        testID="edit-event-location-input"
        label="Venue / Location *"
        value={location}
        onChangeText={setLocation}
        error={validationErrors.location}
        maxLength={500}
      />

      <Input
        testID="edit-event-description-input"
        label="Description"
        value={description}
        onChangeText={setDescription}
        multiline
        numberOfLines={4}
        style={styles.textArea}
      />

      <Text style={styles.fieldLabel}>Category</Text>
      <View style={styles.categoryGrid}>
        {CATEGORIES.map((cat) => (
          <Pressable
            key={cat}
            style={[styles.categoryChip, category === cat && styles.categoryChipActive]}
            onPress={() => setCategory(cat)}
            accessibilityRole="button"
            accessibilityState={{ selected: category === cat }}
          >
            <Text
              style={[
                styles.categoryChipText,
                category === cat && styles.categoryChipTextActive,
              ]}
            >
              {cat}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.dateRow}>
        <Input
          testID="edit-event-start-date-input"
          label="Start Date (UTC) *"
          placeholder="YYYY-MM-DD"
          value={startDate}
          onChangeText={setStartDate}
          error={validationErrors.startDate}
          containerStyle={styles.halfInput}
        />
        <Input
          testID="edit-event-start-time-input"
          label="Start Time (UTC) *"
          placeholder="HH:MM"
          value={startTime}
          onChangeText={setStartTime}
          error={validationErrors.startTime}
          containerStyle={styles.halfInput}
        />
      </View>

      <View style={styles.dateRow}>
        <Input
          testID="edit-event-end-date-input"
          label="End Date (Optional)"
          placeholder="YYYY-MM-DD"
          value={endDate}
          onChangeText={setEndDate}
          error={validationErrors.endDate}
          containerStyle={styles.halfInput}
        />
        <Input
          testID="edit-event-end-time-input"
          label="End Time (Optional)"
          placeholder="HH:MM"
          value={endTime}
          onChangeText={setEndTime}
          error={validationErrors.endTime}
          containerStyle={styles.halfInput}
        />
      </View>

      <View style={styles.actionsRow}>
        <Button
          testID="edit-event-cancel-button"
          title="Cancel"
          variant="secondary"
          onPress={() => router.back()}
          disabled={saving}
          style={styles.cancelBtn}
        />
        <Button
          testID="edit-event-save-button"
          title={saving ? 'Saving…' : 'Save Changes'}
          onPress={handleSave}
          loading={saving}
          disabled={saving}
          style={styles.saveBtn}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
  },
  content: {
    padding: 20,
    paddingBottom: 48,
  },
  centerState: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.primaryText,
    marginBottom: 8,
  },
  subheading: {
    fontSize: 14,
    color: Colors.secondaryText,
    marginBottom: 20,
    lineHeight: 20,
  },
  stateText: {
    marginTop: 10,
    fontSize: 14,
    color: Colors.secondaryText,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorText: {
    fontSize: 15,
    color: '#FF3B30',
    textAlign: 'center',
    marginBottom: 16,
  },
  actionBtn: {
    marginTop: 16,
    minWidth: 160,
  },
  errorBanner: {
    backgroundColor: '#FF3B3022',
    borderWidth: 1,
    borderColor: '#FF3B3066',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  errorBannerTitle: {
    color: '#FF3B30',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  errorBannerText: {
    color: Colors.primaryText,
    fontSize: 13,
    lineHeight: 19,
  },
  successBanner: {
    backgroundColor: '#34C75922',
    borderWidth: 1,
    borderColor: '#34C75966',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  successBannerTitle: {
    color: '#34C759',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  successBannerText: {
    color: Colors.primaryText,
    fontSize: 13,
    lineHeight: 19,
  },
  textArea: {
    height: 100,
    textAlignVertical: 'top',
    paddingTop: 10,
  },
  fieldLabel: {
    color: Colors.primaryText,
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 8,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  categoryChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#1E1E20',
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  categoryChipActive: {
    backgroundColor: Colors.primaryYellow,
    borderColor: Colors.primaryYellow,
  },
  categoryChipText: {
    fontSize: 13,
    color: Colors.secondaryText,
    fontWeight: '500',
  },
  categoryChipTextActive: {
    color: Colors.darkBackground,
    fontWeight: '700',
  },
  dateRow: {
    flexDirection: 'row',
    gap: 10,
  },
  halfInput: {
    flex: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 24,
  },
  cancelBtn: {
    flex: 1,
  },
  saveBtn: {
    flex: 2,
  },
});
