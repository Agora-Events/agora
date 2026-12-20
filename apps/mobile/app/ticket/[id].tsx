/**
 * ticket/[id].tsx — Issue #1179: Offline Ticket Vault
 *
 * Ticket detail screen with:
 *   - Biometric authentication gate before any vault decryption (issue #1179)
 *   - Rotating QR display via DynamicQrView (replaces the old ad-hoc approach)
 *   - Explicit biometric-unavailable and biometric-failure states
 *
 * Biometric flow:
 *   1. Screen mounts → useBiometricAuth checks hardware availability.
 *   2. If unavailable (no hardware / not enrolled): show an error banner;
 *      the QR section is never shown. Do NOT silently unlock.
 *   3. User taps "Show Ticket QR" → OS biometric prompt appears.
 *   4. On success: vault secret is read, keypair derived in memory, passed
 *      to DynamicQrView. The secretKey is held only in React state for the
 *      lifetime of the screen — it is cleared on unmount.
 *   5. On failure / cancel: explicit error message shown; QR stays hidden.
 *
 * Android note: expo-secure-store on Android does not self-prompt for
 * biometrics. We call useBiometricAuth().authenticate() first, and only call
 * getTicketSecret() after it resolves with success. On iOS the Keychain item
 * itself requires authentication, so the OS prompts automatically — the
 * explicit authenticate() call before reading is belt-and-suspenders.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Modal,
  Alert,
  ActivityIndicator,
  TouchableOpacity,
  Linking,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import Colors from '@/constants/Colors';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { Keypair, Networks, TransactionBuilder, Horizon } from '@stellar/stellar-sdk';
import { StellarWalletManager } from '@/services/stellar';
import { useBiometricAuth } from '@/hooks/useBiometricAuth';
import { getTicketSecret } from '@/services/ticketVault';
import { getTicket, type TicketDetails } from '@/services/paymentsApi';
import { deriveTicketKeyPair } from '@/lib/crypto';
import DynamicQrView from '@/components/ticket/DynamicQrView';
import { createTicketPass, type TicketPassPlatform } from '@/services/ticketPasses';
import {
  fetchTransferHistory,
  type TicketTransfer,
  type TransferState,
} from '@/services/ticketService';

function formatTicketDate(value: string | null): string {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTicketStatus(status: string): string {
  if (status.toLowerCase() === 'unused' || status.toLowerCase() === 'active') {
    return 'Active';
  }
  return status ? status[0].toUpperCase() + status.slice(1).toLowerCase() : 'Unknown';
}

/**
 * Validates if the provided string is a valid UUID
 * Accepts UUIDs in standard format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 */
function isValidUUID(id: string | string[]): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const idValue = Array.isArray(id) ? id[0] : id;
  return uuidRegex.test(idValue || '');
}

export default function TicketDetailsScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const ticketId = typeof id === 'string' ? id : undefined;

  // Validate ticket ID format
  if (!isValidUUID(id)) {
    console.warn('Invalid ticket ID format:', id);
    // Return null to show the +not-found route
    return null;
  }

  const [ticketStatus, setTicketStatus] = useState('Active');
  const [ticket, setTicket] = useState<TicketDetails | null>(null);
  const [ticketLoading, setTicketLoading] = useState(true);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  // Modals state
  const [isTransferModalOpen, setTransferModalOpen] = useState(false);
  const [isSellModalOpen, setSellModalOpen] = useState(false);

  // Form states
  const [recipientAddress, setRecipientAddress] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [sellError, setSellError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  // Vault state — secretKey held in memory only, never persisted to state storage.
  // Cleared when the screen unmounts.
  const [vaultSecretKey, setVaultSecretKey] = useState<Uint8Array | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [walletPassLoading, setWalletPassLoading] = useState(false);
  const [walletPassError, setWalletPassError] = useState<string | null>(null);

  const biometric = useBiometricAuth();

  // ── Transfer history state — Issue #1918 ─────────────────────────────────
  const [transfers, setTransfers] = useState<TicketTransfer[] | null>(null);
  const [transfersLoading, setTransfersLoading] = useState(false);
  const [transfersUnavailable, setTransfersUnavailable] = useState(false);

  const loadTransferHistory = useCallback(async () => {
    if (!ticketId) return;
    setTransfersLoading(true);
    try {
      const history = await fetchTransferHistory(ticketId);
      // null means the endpoint is not available yet — display nothing rather
      // than implying a transfer succeeded or erroring the whole screen.
      if (history === null) {
        setTransfersUnavailable(true);
      } else {
        setTransfers(history);
        setTransfersUnavailable(false);
      }
    } catch {
      // Network failure — leave existing state; the ticket detail is still usable.
    } finally {
      setTransfersLoading(false);
    }
  }, [ticketId]);

  // Reload history each time the screen comes into focus so a just-initiated
  // transfer appears as pending without requiring a manual refresh.
  useFocusEffect(
    useCallback(() => {
      void loadTransferHistory();
    }, [loadTransferHistory])
  );

  useEffect(() => {
    let isCurrent = true;
    setTicket(null);
    setTicketError(null);
    setTicketLoading(true);
    setTicketStatus('Active');
    setVaultSecretKey(null);

    if (!ticketId) {
      setTicketError('No ticket was specified.');
      setTicketLoading(false);
      return () => {
        isCurrent = false;
      };
    }

    getTicket(ticketId)
      .then((result) => {
        if (!isCurrent) return;
        setTicket(result);
        setTicketStatus(formatTicketStatus(result.status));
      })
      .catch((error: unknown) => {
        if (!isCurrent) return;
        setTicketError(
          error instanceof Error ? error.message : 'Failed to load your ticket.'
        );
      })
      .finally(() => {
        if (isCurrent) setTicketLoading(false);
      });

    return () => {
      isCurrent = false;
    };
  }, [ticketId, loadAttempt]);

  // Clear the in-memory key when the screen unmounts to minimise the window
  // during which the key is resident in JS heap.
  useEffect(() => {
    return () => {
      setVaultSecretKey(null);
    };
  }, []);

  /**
   * Gate: authenticate with biometrics, then read the vault.
   *
   * Called when the user taps "Show Ticket QR". Never called automatically
   * on mount — we require explicit user intent before prompting biometrics.
   */
  const handleShowQr = useCallback(async () => {
    if (!ticket) return;
    if (biometric.state === 'unavailable') {
      // Already shown the banner — no point prompting again.
      return;
    }

    setVaultError(null);
    setVaultLoading(true);

    try {
      // Step 1: authenticate (required on Android; belt-and-suspenders on iOS).
      await biometric.authenticate();

      // If authentication failed, biometric.state will be 'failed' or 'error'.
      // We check after awaiting because authenticate() does not throw on failure.
      if (biometric.state !== 'success') {
        setVaultLoading(false);
        return;
      }

      // Step 2: read vault (OS may re-prompt on iOS if required).
      const secretBytes = await getTicketSecret(ticket.paymentId);
      if (!secretBytes) {
        setVaultError(
          'No ticket secret found for this ticket. This device may not be the original ' +
          'purchase device, or the ticket was purchased on a different account.'
        );
        setVaultLoading(false);
        return;
      }

      // Step 3: derive the signing keypair in memory.
      const { secretKey } = deriveTicketKeyPair(secretBytes);
      setVaultSecretKey(secretKey);
    } catch (err) {
      setVaultError(
        err instanceof Error ? err.message : 'Failed to access the ticket vault.'
      );
    } finally {
      setVaultLoading(false);
    }
  }, [biometric, ticket]);

  /** Hide the QR and clear the in-memory key. */
  const handleHideQr = useCallback(() => {
    setVaultSecretKey(null);
    biometric.reset();
  }, [biometric]);

  const handleAddToWallet = async () => {
    if (!ticket) return;
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
      setWalletPassError(
        'Wallet passes are available in the iOS or Android app. You can still show your entry QR code here.'
      );
      return;
    }

    setWalletPassError(null);
    setWalletPassLoading(true);
    try {
      const platform: TicketPassPlatform = Platform.OS === 'ios' ? 'apple' : 'google';
      const saveUrl = await createTicketPass(ticket.id, platform);
      await Linking.openURL(saveUrl);
    } catch (error) {
      setWalletPassError(
        error instanceof Error
          ? error.message
          : 'Wallet pass could not be created. Please try again.'
      );
    } finally {
      setWalletPassLoading(false);
    }
  };

  const handleTransferSubmit = async () => {
    // Validate target string against Stellar public key constraints or email
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientAddress);
    const isStellarKey = recipientAddress.startsWith('G') && recipientAddress.length === 56;

    if (!isStellarKey && !isEmail) {
      setRecipientError('Invalid input. Must be a valid Stellar Public Key (starts with "G", 56 chars) or email.');
      return;
    }
    setRecipientError('');
    setIsProcessing(true);

    try {
      // Build transaction calling transfer_ticket
      const secretKey = await StellarWalletManager.getSecretKey();
      if (!secretKey) {
        throw new Error('No local Stellar wallet found.');
      }

      const keypair = Keypair.fromSecret(secretKey);
      const server = new Horizon.Server('https://horizon-testnet.stellar.org');

      const account = await server.loadAccount(keypair.publicKey());
      const fee = await server.fetchBaseFee();

      // Mocking the contract call to `ticket_payment` / `transfer_ticket`
      const tx = new TransactionBuilder(account, {
        fee: fee.toString(),
        networkPassphrase: Networks.TESTNET,
      })
        .addMemo({ type: 'text', value: 'transfer_ticket' } as any)
        .setTimeout(30)
        .build();

      tx.sign(keypair);
      await server.submitTransaction(tx);

      setTicketStatus('Transferred');
      setTransferModalOpen(false);
      Alert.alert('Success', 'Ticket successfully transferred!');
      void loadTransferHistory();
    } catch (error: any) {
      Alert.alert('Transfer Failed', error?.message || 'Unknown error occurred.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSellSubmit = async () => {
    const priceNum = parseFloat(sellPrice);
    if (isNaN(priceNum) || priceNum <= 0) {
      setSellError('Please enter a valid price greater than 0.');
      return;
    }
    setSellError('');
    setIsProcessing(true);

    try {
      const secretKey = await StellarWalletManager.getSecretKey();
      if (!secretKey) {
        throw new Error('No local Stellar wallet found.');
      }

      const keypair = Keypair.fromSecret(secretKey);
      const server = new Horizon.Server('https://horizon-testnet.stellar.org');

      const account = await server.loadAccount(keypair.publicKey());
      const fee = await server.fetchBaseFee();

      // Mocking the contract call to `ticket_payment` escrow listing
      const tx = new TransactionBuilder(account, {
        fee: fee.toString(),
        networkPassphrase: Networks.TESTNET,
      })
        .addMemo({ type: 'text', value: `list_ticket:${priceNum}` } as any)
        .setTimeout(30)
        .build();

      tx.sign(keypair);
      await server.submitTransaction(tx);

      setTicketStatus('Listed');
      setSellModalOpen(false);
      Alert.alert('Success', 'Ticket successfully listed for secondary sale!');
    } catch (error: any) {
      Alert.alert('Listing Failed', error?.message || 'Unknown error occurred.');
    } finally {
      setIsProcessing(false);
    }
  };

  if (ticketLoading) {
    return (
      <View style={[styles.container, styles.lookupState]}>
        <ActivityIndicator size="large" color={Colors.primaryYellow} />
        <Text style={styles.lookupText}>Loading ticket…</Text>
      </View>
    );
  }

  if (ticketError || !ticket) {
    return (
      <View style={[styles.container, styles.lookupState]}>
        <Text style={styles.lookupError}>{ticketError ?? 'Ticket not found.'}</Text>
        {ticketId && (
          <Button
            title="Try Again"
            onPress={() => setLoadAttempt((attempt) => attempt + 1)}
            style={styles.actionButton}
          />
        )}
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.header}>Ticket Details</Text>

      <View style={styles.ticketCard}>
        <View style={styles.ticketHeader}>
          <Text style={styles.ticketId}>{ticket.id}</Text>
          <Text
            style={styles.statusBadge}
            accessible={true}
            accessibilityRole="text"
            accessibilityLabel={`Ticket status: ${ticketStatus}`}
          >
            {ticketStatus}
          </Text>
        </View>
        <Text style={styles.eventTitle}>
          {ticket.eventTitle ?? 'Event details unavailable'}
        </Text>
        <View style={styles.detailsRow}>
          <View style={styles.detailItem}>
            <Text style={styles.label}>Date</Text>
            <Text style={styles.value}>{formatTicketDate(ticket.eventStartTime)}</Text>
          </View>
          {ticket.ticketTierName ? (
            <View style={styles.detailItem} testID="ticket-detail-tier">
              <Text style={styles.label}>Ticket Tier</Text>
              <Text style={styles.value}>{ticket.ticketTierName}</Text>
            </View>
          ) : null}
          {ticket.seat ? (
            <View style={styles.detailItem} testID="ticket-detail-seat">
              <Text style={styles.label}>Section/Seat</Text>
              <Text style={styles.value}>{ticket.seat}</Text>
            </View>
          ) : null}
        </View>
        {(ticket.entryGate || ticket.admissionWindow || ticket.admissionNotes) ? (
          <View
            style={styles.admissionBox}
            testID="ticket-detail-admission"
            accessible={true}
            accessibilityLabel={[
              'Admission details',
              ticket.entryGate ? `Gate ${ticket.entryGate}` : null,
              ticket.admissionWindow ? `Entry ${ticket.admissionWindow}` : null,
              ticket.admissionNotes ? ticket.admissionNotes : null,
            ]
              .filter(Boolean)
              .join(', ')}
          >
            <Text style={styles.label}>Admission Details</Text>
            {ticket.entryGate ? (
              <Text style={styles.admissionLine}>Gate: {ticket.entryGate}</Text>
            ) : null}
            {ticket.admissionWindow ? (
              <Text style={styles.admissionLine}>Entry: {ticket.admissionWindow}</Text>
            ) : null}
            {ticket.admissionNotes ? (
              <Text style={styles.admissionNotes}>{ticket.admissionNotes}</Text>
            ) : null}
          </View>
        ) : null}
        <View style={styles.txContainer}>
          <Text style={styles.txLabel}>Transaction Hash</Text>
          <Text style={styles.txValue}>Unavailable</Text>
        </View>
      </View>

      {/* ── Biometric gate + Rotating QR ──────────────────────────────────── */}
      <View style={styles.qrSection}>
        <Text style={styles.sectionTitle}>Entry QR Code</Text>

        {/* Biometric unavailable — explicit error, no silent passthrough */}
        {biometric.state === 'unavailable' && (
          <View style={styles.warningBox} accessibilityRole="alert">
            <Text style={styles.warningText}>
              ⚠️ Biometric authentication is not available on this device.{'\n'}
              {biometric.errorMessage ?? 'Please enroll Face ID or Touch ID to display your ticket QR.'}
            </Text>
          </View>
        )}

        {/* Biometric failed — explicit error, no silent passthrough */}
        {(biometric.state === 'failed' || biometric.state === 'error') && !vaultSecretKey && (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>
              {biometric.errorMessage ?? 'Authentication failed. Please try again.'}
            </Text>
            <TouchableOpacity
              onPress={handleShowQr}
              style={styles.retryButton}
              accessibilityRole="button"
              accessibilityLabel="Try Again"
              accessibilityHint="Retries biometric authentication to display your ticket QR code"
            >
              <Text style={styles.retryButtonText}>Try Again</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Vault error */}
        {vaultError && (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>{vaultError}</Text>
          </View>
        )}

        {/* Loading */}
        {vaultLoading && (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color={Colors.primaryYellow} accessible={false} />
            <Text style={styles.loadingText}>Verifying…</Text>
          </View>
        )}

        {/* QR unlocked and visible */}
        {vaultSecretKey && !vaultLoading && (
          <>
            <DynamicQrView
              ticketId={ticket.paymentId}
              secretKey={vaultSecretKey}
            />
            <TouchableOpacity
              onPress={handleHideQr}
              style={styles.hideButton}
              accessibilityRole="button"
              accessibilityLabel="Hide QR Code"
              accessibilityHint="Hides the entry QR code and locks the vault"
            >
              <Text style={styles.hideButtonText}>Hide QR</Text>
            </TouchableOpacity>
          </>
        )}

        {/* Prompt to authenticate */}
        {!vaultSecretKey && !vaultLoading && biometric.state !== 'unavailable' && !vaultError && (
          <Button
            title="Show Ticket QR"
            onPress={handleShowQr}
            accessibilityRole="button"
            accessibilityLabel="Show Ticket QR"
            accessibilityHint="Prompts for biometric authentication to display your ticket entry QR code"
            accessibilityState={{ disabled: vaultLoading }}
            style={styles.actionButton}
          />
        )}
      </View>

      <View style={styles.walletSection}>
        <Text style={styles.sectionTitle}>Device Wallet</Text>
        {walletPassError ? (
          <View style={styles.errorBox} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <Text style={styles.errorText}>{walletPassError}</Text>
          </View>
        ) : null}
        <Button
          testID="ticket-add-to-wallet"
          title={
            Platform.OS === 'ios'
              ? 'Add to Apple Wallet'
              : Platform.OS === 'android'
                ? 'Add to Google Wallet'
                : 'Add to Device Wallet'
          }
          onPress={handleAddToWallet}
          loading={walletPassLoading}
          disabled={walletPassLoading}
          accessibilityRole="button"
          accessibilityHint="Requests a secure wallet pass for this ticket"
          accessibilityState={{ disabled: walletPassLoading }}
          style={styles.actionButton}
        />
        <Text style={styles.walletFallback}>
          If wallet passes are unavailable, use the entry QR code above.
        </Text>
      </View>

      <View style={styles.actionsContainer}>
        <Button
          title="Transfer Ticket"
          onPress={() => setTransferModalOpen(true)}
          disabled={ticketStatus !== 'Active'}
          accessibilityRole="button"
          accessibilityLabel="Transfer Ticket"
          accessibilityHint="Opens dialog to transfer this ticket to another recipient"
          accessibilityState={{ disabled: ticketStatus !== 'Active' }}
          style={styles.actionButton}
        />
        <Button
          title="Sell Ticket"
          onPress={() => setSellModalOpen(true)}
          disabled={ticketStatus !== 'Active'}
          accessibilityRole="button"
          accessibilityLabel="Sell Ticket"
          accessibilityHint="Opens dialog to list this ticket for secondary resale"
          accessibilityState={{ disabled: ticketStatus !== 'Active' }}
          style={styles.actionButton}
        />
      </View>

      {/* ── Transfer history — Issue #1918 ──────────────────────────────── */}
      <View style={styles.transferSection}>
        <Text style={styles.sectionTitle}>Transfer History</Text>
        {transfersLoading ? (
          <ActivityIndicator size="small" color={Colors.primaryYellow} accessible={false} />
        ) : transfersUnavailable ? (
          <Text style={styles.transferUnavailable}>
            Transfer history is not available for this ticket yet.
          </Text>
        ) : !transfers || transfers.length === 0 ? (
          <Text style={styles.transferEmpty}>No transfers on record.</Text>
        ) : (
          transfers.map((transfer) => (
            <View key={transfer.id} style={styles.transferRow}>
              <View style={styles.transferRowBody}>
                <Text style={styles.transferRecipient} numberOfLines={1}>
                  To: {transfer.recipient || 'Unknown recipient'}
                </Text>
                {transfer.initiatedAt ? (
                  <Text style={styles.transferDate}>
                    Initiated: {new Date(transfer.initiatedAt).toLocaleString()}
                  </Text>
                ) : null}
                {transfer.completedAt ? (
                  <Text style={styles.transferDate}>
                    Completed: {new Date(transfer.completedAt).toLocaleString()}
                  </Text>
                ) : null}
              </View>
              <View style={[
                styles.transferStateBadge,
                transfer.state === 'completed' && styles.transferStateCompleted,
                transfer.state === 'rejected' && styles.transferStateRejected,
              ]}>
                <Text style={styles.transferStateText}>
                  {transfer.state === 'completed'
                    ? 'Completed'
                    : transfer.state === 'rejected'
                    ? 'Rejected'
                    : 'Pending'}
                </Text>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Transfer Modal */}
      <Modal visible={isTransferModalOpen} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Transfer Ticket</Text>
            <Input
              label="Recipient Stellar Public Key or Email"
              placeholder="G... or user@example.com"
              value={recipientAddress}
              onChangeText={setRecipientAddress}
              error={recipientError}
              autoCapitalize="none"
              accessibilityLabel="Recipient Stellar Public Key or Email"
              accessibilityHint="Enter the 56-character Stellar public key starting with G or recipient email address"
            />
            <View style={styles.warningBox} accessibilityRole="alert">
              <Text style={styles.warningText}>
                Estimated Gas Fee: ~0.01 USDC{'\n'}
                Secondary Transfer Fee: 2.50 USDC
              </Text>
            </View>
            {isProcessing ? (
              <ActivityIndicator size="large" color={Colors.primaryYellow} accessible={false} />
            ) : (
              <View style={styles.modalActions}>
                <Button
                  title="Cancel"
                  onPress={() => setTransferModalOpen(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel Transfer"
                  accessibilityHint="Closes the transfer dialog without transferring"
                  style={[styles.modalButton, styles.cancelButton]}
                />
                <Button
                  title="Confirm Transfer"
                  onPress={handleTransferSubmit}
                  disabled={isProcessing}
                  loading={isProcessing}
                  accessibilityRole="button"
                  accessibilityLabel="Confirm Transfer"
                  accessibilityHint="Confirms and transfers this ticket to the specified recipient"
                  accessibilityState={{ disabled: isProcessing }}
                  style={styles.modalButton}
                />
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Sell Modal */}
      <Modal visible={isSellModalOpen} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>List Ticket for Sale</Text>
            <Input
              label="Listing Price (USDC)"
              placeholder="e.g. 50"
              keyboardType="numeric"
              value={sellPrice}
              onChangeText={setSellPrice}
              error={sellError}
              accessibilityLabel="Listing Price in USDC"
              accessibilityHint="Enter ticket resale price in USDC"
            />
            <View style={styles.warningBox} accessibilityRole="alert">
              <Text style={styles.warningText}>
                Warning: Organizers may levy contract-level secondary fees (e.g. 10% royalty) on resale transactions.
              </Text>
            </View>
            {isProcessing ? (
              <ActivityIndicator size="large" color={Colors.primaryYellow} accessible={false} />
            ) : (
              <View style={styles.modalActions}>
                <Button
                  title="Cancel"
                  onPress={() => setSellModalOpen(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel Listing"
                  accessibilityHint="Closes the listing dialog without listing ticket"
                  style={[styles.modalButton, styles.cancelButton]}
                />
                <Button
                  title="Confirm Listing"
                  onPress={handleSellSubmit}
                  disabled={isProcessing}
                  loading={isProcessing}
                  accessibilityRole="button"
                  accessibilityLabel="Confirm Listing"
                  accessibilityHint="Confirms and lists this ticket for sale on the secondary marketplace"
                  accessibilityState={{ disabled: isProcessing }}
                  style={styles.modalButton}
                />
              </View>
            )}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.darkBackground,
  },
  lookupState: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  lookupText: {
    color: Colors.secondaryText,
    marginTop: 12,
  },
  lookupError: {
    color: Colors.secondaryText,
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 20,
  },
  content: {
    padding: 16,
  },
  header: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.primaryText,
    marginBottom: 20,
  },
  ticketCard: {
    backgroundColor: '#1E1E20',
    borderRadius: 12,
    padding: 16,
    marginBottom: 24,
    borderLeftWidth: 4,
    borderLeftColor: Colors.primaryYellow,
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  ticketHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  ticketId: {
    color: Colors.secondaryText,
    fontSize: 12,
    fontWeight: 'bold',
  },
  statusBadge: {
    backgroundColor: '#34C75922',
    color: '#34C759',
    fontSize: 10,
    fontWeight: 'bold',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    overflow: 'hidden',
  },
  eventTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: Colors.primaryText,
    marginBottom: 16,
  },
  detailsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 16,
  },
  detailItem: {
    minWidth: 110,
    flexShrink: 1,
  },
  label: {
    fontSize: 12,
    color: Colors.secondaryText,
    marginBottom: 4,
  },
  value: {
    fontSize: 14,
    color: Colors.primaryText,
    fontWeight: '500',
    flexShrink: 1,
  },
  admissionBox: {
    borderTopWidth: 1,
    borderTopColor: '#2C2C2E',
    paddingTop: 12,
    marginBottom: 12,
    gap: 4,
  },
  admissionLine: {
    fontSize: 14,
    color: Colors.primaryText,
    fontWeight: '600',
    lineHeight: 20,
  },
  admissionNotes: {
    fontSize: 13,
    color: Colors.secondaryText,
    lineHeight: 20,
  },
  txContainer: {
    borderTopWidth: 1,
    borderTopColor: '#2C2C2E',
    paddingTop: 12,
  },
  txLabel: {
    fontSize: 11,
    color: Colors.secondaryText,
    marginBottom: 2,
  },
  txValue: {
    fontSize: 12,
    color: Colors.primaryYellow,
    fontFamily: 'SpaceMono',
  },
  actionsContainer: {
    flexDirection: 'column',
  },
  actionButton: {
    width: '100%',
    marginBottom: 12,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: 16,
  },
  modalContent: {
    backgroundColor: '#1E1E20',
    borderRadius: 12,
    padding: 24,
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: Colors.primaryText,
    marginBottom: 20,
    textAlign: 'center',
  },
  warningBox: {
    backgroundColor: '#FF950022',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FF950055',
    marginBottom: 20,
  },
  warningText: {
    color: '#FF9500',
    fontSize: 13,
    lineHeight: 20,
  },
  modalActions: {
    flexDirection: 'column',
  },
  modalButton: {
    width: '100%',
    marginBottom: 12,
  },
  cancelButton: {
    backgroundColor: '#2C2C2E',
  },
  // ── QR / biometric gate section ──────────────────────────────────────────
  qrSection: {
    marginBottom: 24,
  },
  walletSection: {
    marginBottom: 24,
  },
  walletFallback: {
    color: Colors.secondaryText,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 2,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.primaryText,
    marginBottom: 12,
  },
  loadingBox: {
    alignItems: 'center',
    padding: 20,
  },
  loadingText: {
    color: Colors.secondaryText,
    marginTop: 8,
    fontSize: 13,
  },
  errorBox: {
    backgroundColor: '#FF3B3022',
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FF3B3055',
    marginBottom: 12,
  },
  errorText: {
    color: '#FF3B30',
    fontSize: 13,
    lineHeight: 20,
  },
  retryButton: {
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  retryButtonText: {
    color: Colors.primaryYellow,
    fontWeight: '600',
    fontSize: 13,
  },
  hideButton: {
    marginTop: 12,
    alignSelf: 'center',
  },
  hideButtonText: {
    color: Colors.secondaryText,
    fontSize: 13,
    textDecorationLine: 'underline',
  },
  // ── Transfer history — Issue #1918 ────────────────────────────────────────
  transferSection: {
    marginTop: 8,
    marginBottom: 24,
  },
  transferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E1E20',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  transferRowBody: {
    flex: 1,
    marginRight: 10,
  },
  transferRecipient: {
    fontSize: 13,
    color: Colors.primaryText,
    fontFamily: 'SpaceMono',
    marginBottom: 3,
  },
  transferDate: {
    fontSize: 11,
    color: Colors.secondaryText,
    marginBottom: 1,
  },
  transferStateBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    backgroundColor: '#FF950022',
    borderWidth: 1,
    borderColor: '#FF950055',
  },
  transferStateCompleted: {
    backgroundColor: '#34C75922',
    borderColor: '#34C75944',
  },
  transferStateRejected: {
    backgroundColor: '#FF3B3022',
    borderColor: '#FF3B3055',
  },
  transferStateText: {
    fontSize: 10,
    fontWeight: 'bold',
    color: Colors.primaryText,
  },
  transferEmpty: {
    fontSize: 13,
    color: Colors.secondaryText,
  },
  transferUnavailable: {
    fontSize: 13,
    color: Colors.secondaryText,
    fontStyle: 'italic',
  },
});
