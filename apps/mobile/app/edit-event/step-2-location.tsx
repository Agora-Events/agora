/**
 * edit-event/step-2-location.tsx
 *
 * Issue #2029 — edit published event details.
 *
 * Step 2: location (physical venue or virtual link) plus cover image,
 * followed by a review summary and the Save button.
 *
 * Saving strategy:
 *  1. Upload a new cover image if the organizer changed it.
 *  2. PATCH only the fields that differ from the loaded values.
 *  3. On success, navigate to the confirmation screen and refresh the event.
 *  4. On error, surface the message inline — no form state is discarded.
 */
import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  Image,
  Animated,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Colors from '@/constants/Colors';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import { useEditEventForm } from '@/hooks/useEditEventForm';
import { useAuth } from '@/hooks/useAuth';
import { organizerApi } from '@/services/organizerApi';
import { EditProgressBar } from './step-1-basics';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8080';

// ─── Validation ───────────────────────────────────────────────────────────────

interface Errors {
  venue?: string;
  address?: string;
  link?: string;
}

function validate(
  type: 'physical' | 'virtual',
  venueName: string,
  venueAddress: string,
  virtualLink: string,
): Errors {
  const errors: Errors = {};

  if (type === 'physical') {
    if (!venueName.trim()) {
      errors.venue = 'Venue name is required.';
    } else if (venueName.trim().length > 200) {
      errors.venue = 'Venue name must be at most 200 characters.';
    }
    if (!venueAddress.trim()) {
      errors.address = 'Venue address is required.';
    } else if (venueAddress.trim().length > 500) {
      errors.address = 'Address must be at most 500 characters.';
    }
  } else {
    if (!virtualLink.trim()) {
      errors.link = 'Virtual link is required.';
    } else if (
      !virtualLink.startsWith('https://') &&
      !virtualLink.startsWith('http://')
    ) {
      errors.link = 'Please enter a valid URL (starting with https://).';
    }
  }

  return errors;
}

// ─── Image Upload ─────────────────────────────────────────────────────────────

async function uploadImageBinary(
  fileUri: string,
  mimeType: string,
  token: string,
  onProgress: (pct: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}/api/v1/upload/image`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const body = JSON.parse(xhr.responseText);
          resolve(body.data?.url ?? body.url);
        } catch {
          reject(new Error('Invalid JSON from upload endpoint'));
        }
      } else {
        reject(new Error(`Upload failed: ${xhr.status} ${xhr.responseText}`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.ontimeout = () => reject(new Error('Upload timed out'));
    xhr.timeout = 60_000;

    const formData = new FormData();
    formData.append('file', {
      uri: fileUri,
      type: mimeType,
      name: `cover.${mimeType === 'image/png' ? 'png' : 'jpg'}`,
    } as unknown as Blob);

    xhr.send(formData);
  });
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function EditStep2Location() {
  const router = useRouter();
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const form = useEditEventForm();
  const { token } = useAuth();

  const [locationType, setLocationType] = React.useState<'physical' | 'virtual'>(
    form.locationType,
  );
  const [venueName, setVenueName] = React.useState(form.venueName);
  const [venueAddress, setVenueAddress] = React.useState(form.venueAddress);
  const [virtualLink, setVirtualLink] = React.useState(form.virtualLink);
  const [errors, setErrors] = React.useState<Errors>({});

  const [uploadProgress, setUploadProgress] = React.useState(0);
  const progressAnim = React.useRef(new Animated.Value(0)).current;

  React.useEffect(() => {
    Animated.timing(progressAnim, {
      toValue: uploadProgress,
      duration: 200,
      useNativeDriver: false,
    }).start();
  }, [uploadProgress, progressAnim]);

  const isSaving = form.saveStatus === 'uploading' || form.saveStatus === 'saving';

  // ── Image picker ─────────────────────────────────────────────────────────

  const pickImage = async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ImagePicker = require('expo-image-picker');
      const { status: permStatus } =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (permStatus !== 'granted') {
        Alert.alert('Permission required', 'Please allow access to your photo library.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.6,
      });
      if (!result.canceled && result.assets?.[0]) {
        form.setCoverImageUri(result.assets[0].uri);
        form.setCoverImageUrl(null);
      }
    } catch {
      Alert.alert('Error', 'Failed to open image library.');
    }
  };

  // ── Save ──────────────────────────────────────────────────────────────────

  const handleSave = async () => {
    const errs = validate(locationType, venueName, venueAddress, virtualLink);
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    // Persist location fields into the store before saving
    form.setStep2({ locationType, venueName, venueAddress, virtualLink });

    if (!token) {
      Alert.alert('Not logged in', 'Please log in to save changes.');
      return;
    }

    form.setSaveStatus('idle');

    try {
      // 1. Upload cover image if the organizer selected a new one
      let finalImageUrl = form.coverImageUrl;
      if (form.coverImageUri && !finalImageUrl) {
        form.setSaveStatus('uploading');
        setUploadProgress(0);
        const mimeType = form.coverImageUri.endsWith('.png') ? 'image/png' : 'image/jpeg';
        finalImageUrl = await uploadImageBinary(
          form.coverImageUri,
          mimeType,
          token,
          (pct) => setUploadProgress(pct),
        );
        form.setCoverImageUrl(finalImageUrl);
        setUploadProgress(100);
      }

      // 2. Build only the changed fields
      const location =
        locationType === 'physical'
          ? `${venueName.trim()}, ${venueAddress.trim()}`
          : virtualLink.trim();

      const startTime = new Date(
        `${form.eventDate}T${form.eventTime}:00.000Z`,
      ).toISOString();

      type Patch = {
        title?: string;
        description?: string | null;
        category?: string;
        location?: string;
        start_time?: string;
        image_url?: string | null;
      };
      const patch: Patch = {};

      if (form.changedFields.has('title')) patch.title = form.title;
      if (form.changedFields.has('description')) patch.description = form.description || null;
      if (form.changedFields.has('category')) patch.category = form.category;
      if (
        form.changedFields.has('eventDate') ||
        form.changedFields.has('eventTime')
      ) {
        patch.start_time = startTime;
      }
      if (
        form.changedFields.has('locationType') ||
        form.changedFields.has('venueName') ||
        form.changedFields.has('venueAddress') ||
        form.changedFields.has('virtualLink')
      ) {
        patch.location = location;
      }
      if (form.changedFields.has('coverImageUrl') || finalImageUrl !== form.coverImageUrl) {
        patch.image_url = finalImageUrl ?? null;
      }

      // If nothing changed don't hit the network
      if (Object.keys(patch).length === 0) {
        Alert.alert('No changes', 'You have not changed any event details.');
        return;
      }

      // 3. PATCH the event
      form.setSaveStatus('saving');
      await organizerApi.updateEvent(form.eventId!, patch);

      form.setSaveStatus('done');
      router.replace(`/edit-event/success?eventId=${eventId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      form.setSaveStatus('error', msg);
      // Stay on this screen so the organizer can try again without losing input
    }
  };

  // ── Back ──────────────────────────────────────────────────────────────────

  const handleBack = () => {
    form.setStep2({ locationType, venueName, venueAddress, virtualLink });
    form.goToStep(1);
    router.back();
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <EditProgressBar current={2} total={2} />

      <Text style={styles.heading}>Location &amp; Cover Image</Text>
      <Text style={styles.subheading}>
        Update the venue or virtual link, and optionally replace the cover image.
      </Text>

      {/* Type toggle */}
      <View style={styles.typeToggle}>
        <Pressable
          style={[styles.toggleOption, locationType === 'physical' && styles.toggleActive]}
          onPress={() => setLocationType('physical')}
        >
          <Text style={[styles.toggleText, locationType === 'physical' && styles.toggleTextActive]}>
            🏟  Physical
          </Text>
        </Pressable>
        <Pressable
          style={[styles.toggleOption, locationType === 'virtual' && styles.toggleActive]}
          onPress={() => setLocationType('virtual')}
        >
          <Text style={[styles.toggleText, locationType === 'virtual' && styles.toggleTextActive]}>
            💻  Virtual
          </Text>
        </Pressable>
      </View>

      {locationType === 'physical' ? (
        <>
          <Input
            label="Venue Name *"
            placeholder="e.g. London Science Center"
            value={venueName}
            onChangeText={setVenueName}
            error={errors.venue}
            maxLength={200}
          />
          <Input
            label="Venue Address *"
            placeholder="Street, City, Country"
            value={venueAddress}
            onChangeText={setVenueAddress}
            error={errors.address}
            multiline
            numberOfLines={3}
            containerStyle={styles.multiLineContainer}
          />
        </>
      ) : (
        <Input
          label="Virtual Link *"
          placeholder="https://meet.google.com/..."
          value={virtualLink}
          onChangeText={setVirtualLink}
          error={errors.link}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
        />
      )}

      {/* Cover image */}
      <Text style={styles.fieldLabel}>Cover Image</Text>
      <Pressable style={styles.imagePicker} onPress={pickImage} disabled={isSaving}>
        {form.coverImageUri ? (
          <Image source={{ uri: form.coverImageUri }} style={styles.coverImage} />
        ) : form.coverImageUrl ? (
          <Image source={{ uri: form.coverImageUrl }} style={styles.coverImage} />
        ) : (
          <View style={styles.imagePlaceholder}>
            <Text style={styles.imagePlaceholderIcon}>🖼</Text>
            <Text style={styles.imagePlaceholderLabel}>Tap to replace cover image</Text>
          </View>
        )}
      </Pressable>

      {/* Upload progress */}
      {form.saveStatus === 'uploading' && (
        <View style={styles.progressContainer}>
          <View style={styles.progressTrack}>
            <Animated.View
              style={[
                styles.progressFill,
                {
                  width: progressAnim.interpolate({
                    inputRange: [0, 100],
                    outputRange: ['0%', '100%'],
                  }),
                },
              ]}
            />
          </View>
          <Text style={styles.progressLabel}>Uploading… {uploadProgress}%</Text>
        </View>
      )}

      {/* Changed fields summary */}
      {form.changedFields.size > 0 && (
        <View style={styles.changedBanner}>
          <Text style={styles.changedBannerText}>
            ✏️ {form.changedFields.size} field{form.changedFields.size > 1 ? 's' : ''} changed
          </Text>
        </View>
      )}

      {/* Save error (stays visible so organizer can retry) */}
      {form.saveStatus === 'error' && form.saveError && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>❌ {form.saveError}</Text>
        </View>
      )}

      {form.saveStatus === 'saving' && (
        <View style={styles.savingBanner}>
          <Text style={styles.savingBannerText}>⏳ Saving changes…</Text>
        </View>
      )}

      <View style={styles.navRow}>
        <Button
          title="← Back"
          variant="secondary"
          onPress={handleBack}
          disabled={isSaving}
          style={styles.backBtn}
        />
        <Button
          title={isSaving ? 'Saving…' : '💾 Save Changes'}
          onPress={handleSave}
          loading={isSaving}
          disabled={isSaving || form.saveStatus === 'done'}
          style={styles.saveBtn}
        />
      </View>
    </ScrollView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
  },
  content: {
    padding: 20,
    paddingBottom: 48,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.primaryText,
    marginBottom: 6,
  },
  subheading: {
    fontSize: 14,
    color: Colors.secondaryText,
    marginBottom: 24,
  },
  typeToggle: {
    flexDirection: 'row',
    backgroundColor: '#1E1E20',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    marginBottom: 24,
    overflow: 'hidden',
  },
  toggleOption: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 9,
  },
  toggleActive: {
    backgroundColor: Colors.primaryYellow,
  },
  toggleText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.secondaryText,
  },
  toggleTextActive: {
    color: Colors.darkBackground,
  },
  multiLineContainer: {
    marginBottom: 16,
  },
  fieldLabel: {
    color: Colors.primaryText,
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 8,
  },
  imagePicker: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#2C2C2E',
    borderStyle: 'dashed',
    marginBottom: 20,
    minHeight: 160,
  },
  imagePlaceholder: {
    minHeight: 160,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#1E1E20',
  },
  imagePlaceholderIcon: { fontSize: 36 },
  imagePlaceholderLabel: { fontSize: 14, color: Colors.secondaryText },
  coverImage: { width: '100%', height: 180, resizeMode: 'cover' },
  progressContainer: { marginBottom: 16 },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#2C2C2E',
    overflow: 'hidden',
    marginBottom: 6,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: Colors.primaryYellow,
  },
  progressLabel: {
    fontSize: 12,
    color: Colors.primaryYellow,
    textAlign: 'center',
  },
  changedBanner: {
    backgroundColor: '#1E1E20',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.primaryYellow + '44',
    padding: 10,
    marginBottom: 12,
  },
  changedBannerText: {
    color: Colors.primaryYellow,
    fontSize: 13,
    fontWeight: '500',
  },
  errorBanner: {
    backgroundColor: '#FF3B3022',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FF3B3055',
    padding: 12,
    marginBottom: 12,
  },
  errorBannerText: {
    color: Colors.accentRed,
    fontSize: 13,
    lineHeight: 18,
  },
  savingBanner: {
    backgroundColor: '#5E9AFF22',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#5E9AFF44',
    padding: 10,
    marginBottom: 12,
  },
  savingBannerText: {
    color: '#5E9AFF',
    fontSize: 13,
  },
  navRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 24,
  },
  backBtn: { flex: 1 },
  saveBtn: { flex: 2 },
});
