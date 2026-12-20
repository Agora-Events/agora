/**
 * preview.tsx — Issue #2028
 *
 * Read-only attendee-style preview of the current event draft before
 * publishing. Reads strictly from `useEventCreationForm` without mutating,
 * publishing, or creating ticket inventory, and provides clear routes back
 * to edit any section of the draft.
 */
import React, { useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, Image, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import { useEventCreationForm, type TicketTier } from '@/hooks/useEventCreationForm';

function formatDraftDateTime(dateStr: string, timeStr: string): string {
  if (!dateStr) return 'Date not set';
  const iso = timeStr ? `${dateStr}T${timeStr}:00` : `${dateStr}T00:00:00`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return timeStr ? `${dateStr} • ${timeStr}` : dateStr;
  }
  const formattedDate = parsed.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return timeStr ? `${formattedDate} • ${timeStr}` : formattedDate;
}

function computeStartingPriceLabel(tiers: TicketTier[]): string {
  const numericPrices = tiers
    .map((t) => Number.parseFloat(t.priceUsdc))
    .filter((n) => Number.isFinite(n) && n >= 0);

  if (numericPrices.length === 0) return 'Pricing not set';
  const minPrice = Math.min(...numericPrices);
  if (minPrice === 0) return 'Free';
  return `From ${minPrice.toFixed(2)} USDC`;
}

function computeTotalCapacity(tiers: TicketTier[]): number {
  return tiers.reduce((sum, t) => {
    const qty = Number.parseInt(t.quantity, 10);
    return Number.isFinite(qty) && qty > 0 ? sum + qty : sum;
  }, 0);
}

export default function EventDraftPreviewScreen() {
  const router = useRouter();
  const form = useEventCreationForm();

  const previewImageUri = form.coverImageUri || form.coverImageUrl;
  const startingPrice = useMemo(() => computeStartingPriceLabel(form.tiers), [form.tiers]);
  const totalCapacity = useMemo(() => computeTotalCapacity(form.tiers), [form.tiers]);

  const locationDisplay =
    form.locationType === 'physical'
      ? [form.venueName.trim(), form.venueAddress.trim()].filter(Boolean).join(', ') ||
        'Venue not set'
      : form.virtualLink.trim() || 'Online event link not set';

  const handleBackToReview = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/create-event/step-4-review');
    }
  };

  const navigateToEditStep = (step: 1 | 2 | 3) => {
    form.goToStep(step);
    const route =
      step === 1
        ? '/create-event/step-1-basics'
        : step === 2
        ? '/create-event/step-2-location'
        : '/create-event/step-3-tickets';
    router.push(route);
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      testID="draft-preview-screen"
    >
      {/* ── Read-only draft notice banner ──────────────────────────────── */}
      <View
        style={styles.previewBanner}
        testID="draft-preview-banner"
        accessibilityRole="header"
      >
        <Text style={styles.previewBannerBadge}>DRAFT PREVIEW · NOT PUBLISHED</Text>
        <Text style={styles.previewBannerText}>
          This is how your event will look to attendees. No event or ticket inventory has been
          created yet.
        </Text>
      </View>

      {/* ── Hero cover image or placeholder ────────────────────────────── */}
      {previewImageUri ? (
        <Image
          testID="draft-preview-cover-image"
          source={{ uri: previewImageUri }}
          style={styles.heroImage}
          accessibilityLabel="Event cover image preview"
        />
      ) : (
        <View style={styles.heroPlaceholder} testID="draft-preview-cover-placeholder">
          <Text style={styles.heroPlaceholderText}>AGORA EVENTS</Text>
          <Text style={styles.heroPlaceholderSubtext}>No cover image selected</Text>
        </View>
      )}

      {/* ── Attendee-style event details ───────────────────────────────── */}
      <View style={styles.detailsContainer}>
        {form.category ? (
          <View style={styles.categoryPill}>
            <Text style={styles.categoryPillText}>{form.category}</Text>
          </View>
        ) : null}

        <Text style={styles.title} testID="draft-preview-title">
          {form.title.trim() || 'Untitled Event'}
        </Text>

        <Text style={styles.price} testID="draft-preview-price">
          {startingPrice}
        </Text>

        {totalCapacity > 0 ? (
          <Text style={styles.availability} testID="draft-preview-capacity">
            {totalCapacity} {totalCapacity === 1 ? 'ticket' : 'tickets'} planned across{' '}
            {form.tiers.length} {form.tiers.length === 1 ? 'tier' : 'tiers'}
          </Text>
        ) : null}

        <View style={styles.infoBlock}>
          <Text style={styles.label}>Date & Time</Text>
          <Text style={styles.value} testID="draft-preview-datetime">
            {formatDraftDateTime(form.eventDate, form.eventTime)}
          </Text>
        </View>

        <View style={styles.infoBlock}>
          <Text style={styles.label}>
            {form.locationType === 'physical' ? 'Location' : 'Online Event'}
          </Text>
          <Text style={styles.value} testID="draft-preview-location">
            {locationDisplay}
          </Text>
        </View>

        {form.description.trim() ? (
          <View style={styles.infoBlock}>
            <Text style={styles.label}>About the Event</Text>
            <Text style={styles.description} testID="draft-preview-description">
              {form.description.trim()}
            </Text>
          </View>
        ) : null}

        {/* ── Read-only ticket tiers ──────────────────────────────────── */}
        <View style={styles.infoBlock} testID="draft-preview-tiers">
          <Text style={styles.label}>Ticket Tiers</Text>
          {form.tiers.map((tier, idx) => {
            const parsedPrice = Number.parseFloat(tier.priceUsdc);
            const priceText =
              Number.isFinite(parsedPrice) && parsedPrice === 0
                ? 'Free'
                : tier.priceUsdc
                ? `${tier.priceUsdc} USDC`
                : 'Price TBD';
            return (
              <View key={tier.id} style={styles.tierCard} testID={`draft-preview-tier-${idx}`}>
                <View style={styles.tierHeader}>
                  <Text style={styles.tierName}>{tier.name.trim() || `Tier ${idx + 1}`}</Text>
                  <Text style={styles.tierPrice}>{priceText}</Text>
                </View>
                <Text style={styles.tierMeta}>
                  {tier.quantity ? `${tier.quantity} available` : 'Quantity TBD'}
                  {tier.saleStart && tier.saleEnd
                    ? ` · Sale: ${tier.saleStart} → ${tier.saleEnd}`
                    : ''}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Disabled attendee CTA so organizers clearly see preview is read-only */}
        <Button
          testID="draft-preview-disabled-cta"
          title="Buy Tickets (Disabled in Preview)"
          disabled={true}
          onPress={() => {}}
          style={styles.disabledCta}
        />

        {/* ── Clear routes back to edit the draft ─────────────────────── */}
        <View style={styles.editSection}>
          <Text style={styles.label}>Edit Draft</Text>
          <View style={styles.editChipsRow}>
            <Pressable
              testID="draft-preview-edit-basics"
              style={styles.editChip}
              onPress={() => navigateToEditStep(1)}
              accessibilityRole="button"
              accessibilityLabel="Edit basic details"
            >
              <Text style={styles.editChipText}>Edit Details</Text>
            </Pressable>
            <Pressable
              testID="draft-preview-edit-location"
              style={styles.editChip}
              onPress={() => navigateToEditStep(2)}
              accessibilityRole="button"
              accessibilityLabel="Edit location"
            >
              <Text style={styles.editChipText}>Edit Location</Text>
            </Pressable>
            <Pressable
              testID="draft-preview-edit-tickets"
              style={styles.editChip}
              onPress={() => navigateToEditStep(3)}
              accessibilityRole="button"
              accessibilityLabel="Edit ticket tiers"
            >
              <Text style={styles.editChipText}>Edit Tiers</Text>
            </Pressable>
          </View>

          <Button
            testID="draft-preview-back-button"
            title="← Back to Review & Publish"
            variant="secondary"
            onPress={handleBackToReview}
            style={styles.backButton}
          />
        </View>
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
    paddingBottom: 48,
  },
  previewBanner: {
    backgroundColor: '#2B2410',
    borderBottomWidth: 1,
    borderBottomColor: Colors.primaryYellow,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  previewBannerBadge: {
    color: Colors.primaryYellow,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  previewBannerText: {
    color: Colors.primaryText,
    fontSize: 13,
    lineHeight: 18,
  },
  heroImage: {
    width: '100%',
    height: 220,
    resizeMode: 'cover',
  },
  heroPlaceholder: {
    height: 200,
    backgroundColor: '#1E1E20',
    justifyContent: 'center',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#2C2C2E',
  },
  heroPlaceholderText: {
    fontSize: 22,
    color: Colors.primaryYellow,
    fontWeight: '900',
    letterSpacing: 2,
  },
  heroPlaceholderSubtext: {
    marginTop: 6,
    fontSize: 12,
    color: Colors.secondaryText,
  },
  detailsContainer: {
    padding: 20,
  },
  categoryPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#2C2C2E',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 10,
  },
  categoryPillText: {
    color: Colors.primaryYellow,
    fontSize: 12,
    fontWeight: '600',
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.primaryText,
    marginBottom: 8,
  },
  price: {
    fontSize: 20,
    fontWeight: 'bold',
    color: Colors.primaryYellow,
    marginBottom: 6,
  },
  availability: {
    fontSize: 13,
    color: Colors.secondaryText,
    marginBottom: 20,
  },
  infoBlock: {
    marginBottom: 20,
  },
  label: {
    fontSize: 12,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    color: Colors.secondaryText,
    marginBottom: 6,
  },
  value: {
    fontSize: 16,
    color: Colors.primaryText,
    fontWeight: '500',
  },
  description: {
    fontSize: 14,
    color: Colors.secondaryText,
    lineHeight: 20,
  },
  tierCard: {
    backgroundColor: '#1E1E20',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    padding: 12,
    marginBottom: 10,
  },
  tierHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  tierName: {
    color: Colors.primaryText,
    fontSize: 15,
    fontWeight: '600',
  },
  tierPrice: {
    color: Colors.primaryYellow,
    fontSize: 14,
    fontWeight: '700',
  },
  tierMeta: {
    color: Colors.secondaryText,
    fontSize: 12,
  },
  disabledCta: {
    marginTop: 8,
    marginBottom: 24,
  },
  editSection: {
    borderTopWidth: 1,
    borderTopColor: '#2C2C2E',
    paddingTop: 20,
  },
  editChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  editChip: {
    borderWidth: 1,
    borderColor: Colors.primaryYellow,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#1E1E20',
  },
  editChipText: {
    color: Colors.primaryYellow,
    fontSize: 13,
    fontWeight: '600',
  },
  backButton: {
    marginTop: 4,
  },
});
