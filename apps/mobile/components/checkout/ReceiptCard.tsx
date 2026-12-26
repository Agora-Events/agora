import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Colors from '@/constants/Colors';
import { formatUsdc } from '@/services/ticketPaymentContract';
import { STELLAR_EXPERT_BASE } from '@/services/staking';
import type { CheckoutReceipt } from '@/types/checkout';

interface ReceiptCardProps {
  receipt: CheckoutReceipt;
}

export default function ReceiptCard({ receipt }: ReceiptCardProps) {
  const orderReference = receipt.paymentId || receipt.ticketId;
  const completedAtLabel = receipt.completedAt ? formatTimestamp(receipt.completedAt) : null;

  return (
    <View style={styles.card} accessibilityLabel="Purchase receipt">
      <View style={styles.successBadge}>
        <Text style={styles.successBadgeText}>✓ Purchase Confirmed</Text>
      </View>

      <Text style={styles.eventTitle}>{receipt.eventTitle || 'Event details unavailable'}</Text>
      <Text style={styles.tierName}>
        {receipt.tierName || 'Ticket tier unavailable'} × {receipt.quantity ?? 1}
      </Text>

      <View style={styles.divider} />

      <Row label="Ticket ID" value={receipt.ticketId} monospace />
      <OrderReferenceRow value={orderReference} />
      {completedAtLabel ? <Row label="Purchased" value={completedAtLabel} /> : null}

      {receipt.unitPriceUsdc != null ||
      receipt.platformFeeUsdc != null ||
      receipt.totalPaidUsdc != null ? (
        <>
          <View style={styles.divider} />

          {receipt.unitPriceUsdc != null ? (
            <Row
              label={`Unit price × ${receipt.quantity ?? 1}`}
              value={`${formatUsdc(receipt.unitPriceUsdc)} USDC`}
            />
          ) : null}
          {receipt.platformFeeUsdc != null ? (
            <Row
              label="Est. platform fee (from organizer payout)"
              value={`${formatUsdc(receipt.platformFeeUsdc)} USDC`}
              muted
            />
          ) : null}
          {receipt.totalPaidUsdc != null ? (
            <Row label="Total paid" value={`${formatUsdc(receipt.totalPaidUsdc)} USDC`} emphasize />
          ) : null}
        </>
      ) : null}

      {receipt.approvalTxHash || receipt.paymentTxHash ? (
        <>
          <View style={styles.divider} />
          {receipt.approvalTxHash ? (
            <TxHashRow label="Approval tx" hash={receipt.approvalTxHash} />
          ) : null}
          {receipt.paymentTxHash ? (
            <TxHashRow label="Payment tx" hash={receipt.paymentTxHash} />
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function useCopyFeedback(): [boolean, () => void] {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const showCopied = () => {
    if (timer.current) clearTimeout(timer.current);
    setCopied(true);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };

  return [copied, showCopied];
}

function OrderReferenceRow({ value }: { value: string }) {
  const [copied, showCopied] = useCopyFeedback();

  const handleCopy = async () => {
    await Clipboard.setStringAsync(value);
    showCopied();
  };

  return (
    <Pressable
      testID="order-reference"
      onPress={handleCopy}
      style={styles.txRow}
      accessibilityRole="button"
      accessibilityLabel={`Order reference ${value}`}
      accessibilityHint="Copies the order reference to the clipboard"
    >
      <View style={styles.txTextContainer}>
        <Text style={styles.rowLabel}>Order reference</Text>
        <Text style={styles.txHash} numberOfLines={2}>
          {value}
        </Text>
      </View>
      <Text style={styles.copyLabel}>{copied ? 'Copied!' : 'Copy'}</Text>
    </Pressable>
  );
}

function Row({
  label,
  value,
  monospace,
  emphasize,
  muted,
}: {
  label: string;
  value: string;
  monospace?: boolean;
  emphasize?: boolean;
  muted?: boolean;
}) {
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, muted && styles.rowLabelMuted]}>{label}</Text>
      <Text
        style={[
          styles.rowValue,
          monospace && styles.monospace,
          emphasize && styles.rowValueEmphasis,
          muted && styles.rowValueMuted,
        ]}
        numberOfLines={1}
      >
        {value}
      </Text>
    </View>
  );
}

function TxHashRow({ label, hash }: { label: string; hash: string }) {
  const [copied, showCopied] = useCopyFeedback();

  const handleCopy = async () => {
    await Clipboard.setStringAsync(hash);
    showCopied();
  };

  return (
    <Pressable
      testID={`tx-row-${label.toLowerCase().replace(/\s+/g, '-')}`}
      onPress={handleCopy}
      style={styles.txRow}
      accessibilityRole="button"
    >
      <View style={styles.txTextContainer}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.txHash} numberOfLines={1}>
          {truncateHash(hash)}
        </Text>
        <Text style={styles.explorerLink}>{`${STELLAR_EXPERT_BASE}/${hash}`}</Text>
      </View>
      <Text style={styles.copyLabel}>{copied ? 'Copied!' : 'Copy'}</Text>
    </Pressable>
  );
}

function truncateHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}...${hash.slice(-8)}`;
}

function formatTimestamp(iso: string): string {
  try {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
  } catch {
    return iso;
  }
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#1E1E20',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#2C2C2E',
    padding: 20,
  },
  successBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#34C75922',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 14,
  },
  successBadgeText: {
    color: '#34C759',
    fontSize: 12,
    fontWeight: '700',
  },
  eventTitle: {
    color: Colors.primaryText,
    fontSize: 19,
    fontWeight: '800',
  },
  tierName: {
    color: Colors.secondaryText,
    fontSize: 13,
    marginTop: 4,
  },
  divider: {
    height: 1,
    backgroundColor: '#2C2C2E',
    marginVertical: 16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 12,
  },
  rowLabel: {
    color: Colors.secondaryText,
    fontSize: 12,
    flexShrink: 1,
  },
  rowLabelMuted: {
    fontSize: 11,
  },
  rowValue: {
    color: Colors.primaryText,
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  rowValueMuted: {
    color: Colors.secondaryText,
    fontWeight: '500',
  },
  rowValueEmphasis: {
    color: Colors.primaryYellow,
    fontSize: 17,
    fontWeight: '800',
  },
  monospace: {
    fontFamily: 'SpaceMono',
    fontSize: 12,
  },
  txRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 12,
  },
  txTextContainer: {
    flex: 1,
  },
  txHash: {
    color: Colors.primaryText,
    fontFamily: 'SpaceMono',
    fontSize: 12,
    marginTop: 2,
  },
  explorerLink: {
    color: Colors.primaryYellow,
    fontSize: 10,
    marginTop: 2,
  },
  copyLabel: {
    color: Colors.primaryYellow,
    fontSize: 12,
    fontWeight: '700',
  },
});
