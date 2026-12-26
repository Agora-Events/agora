/**
 * offlineScanner.ts — Issue #1179: Offline Ticket Vault
 *
 * Offline ticket scanner verification module. Runs entirely on the gate
 * device with no network calls required.
 *
 * ## Responsibilities
 *
 *   1. Parse a rotating QR binary payload from `lib/crypto.ts`.
 *   2. Verify the Ed25519 signature against the event's pre-synced public key.
 *   3. Enforce a ±60s timestamp window (SCANNER_CLOCK_DRIFT_S) to tolerate
 *      clock drift between the attendee's phone and the scanner device.
 *   4. Check the ticket ID against a local scan log for double-scan prevention.
 *   5. Record valid scans to the local scan log (in-memory + optional persist).
 *
 * ## Double-scan prevention
 *
 * Scanned ticket IDs are stored in a Map<ticketId, ScanRecord> in memory and
 * optionally persisted to a compact on-device store (see ScanStore interface).
 * A second scan of the same ticketId returns ScanResult.ALREADY_SCANNED with
 * the original scan timestamp, which is a distinct result from
 * INVALID_SIGNATURE or EXPIRED_TIMESTAMP — the gate staff UI must show the
 * right message for each.
 *
 * ## Event public key management
 *
 * The scanner holds one Ed25519 public key per ticket. In the simplest
 * deployment model, the organizer exports a map of { paymentId → publicKeyB64 }
 * at event setup and loads it into the scanner app. The scanner only looks up
 * the public key by the ticketId field embedded in the payload.
 *
 * ## Staleness / revocation
 *
 * See docs/offline-vault-revocation.md. If a ticket is cancelled server-side
 * after the scanner's last sync, it will still scan as VALID here until the
 * scanner pulls a fresh key/revocation list. Scanners should display their
 * last-sync time prominently so staff can make informed decisions.
 *
 * ## Schema (in-memory scan log)
 *
 *   ScanRecord {
 *     ticketId:   string   — ticket identifier from the payload
 *     scannedAtS: number   — Unix seconds when first scanned
 *     payloadTs:  number   — payload's own timestamp (window boundary)
 *   }
 */

import {
  verifyPayload,
  parsePayload,
  fromBase64Url,
  VerifyResult,
} from '../lib/crypto';

// ── Scan result enum ──────────────────────────────────────────────────────────

export enum ScanResult {
  /** Signature valid, timestamp in window, not a duplicate. */
  VALID = 'VALID',
  /** Ed25519 signature did not verify against the event public key. */
  INVALID_SIGNATURE = 'INVALID_SIGNATURE',
  /** Payload timestamp is outside the ±SCANNER_CLOCK_DRIFT_S window. */
  EXPIRED_TIMESTAMP = 'EXPIRED_TIMESTAMP',
  /** This ticket ID has already been scanned at this event. */
  ALREADY_SCANNED = 'ALREADY_SCANNED',
  /** Payload could not be parsed (wrong format, wrong length, unsupported version). */
  BAD_PAYLOAD = 'BAD_PAYLOAD',
  /** No public key registered for this ticketId in the event key map. */
  UNKNOWN_TICKET = 'UNKNOWN_TICKET',
}

// ── Data types ────────────────────────────────────────────────────────────────

export interface ScanRecord {
  ticketId: string;
  /** Unix seconds when this ticket was first scanned. */
  scannedAtS: number;
  /** The payload's own window-boundary timestamp. */
  payloadTimestampS: number;
}

export interface ScanOutcome {
  result: ScanResult;
  /** Populated for all results where the ticketId could be parsed. */
  ticketId: string | null;
  /** Populated for VALID and ALREADY_SCANNED. */
  record: ScanRecord | null;
  /** Human-readable message for gate staff UI. */
  message: string;
}

/**
 * Issue #1925: event-scoped scan history for gate staff.
 *
 * A history entry is either server-confirmed (the backend accepted the scan)
 * or locally queued (the device verified the QR offline and will sync later).
 * Queued entries are NEVER treated as server-confirmed.
 */
export type ScanHistoryStatus = 'confirmed' | 'queued';

export interface ScanHistoryEntry {
  /** Event this entry belongs to — history is always scoped to one event. */
  eventId: string;
  ticketId: string;
  /** Server-confirmed result (e.g. 'VALID', 'ALREADY_SCANNED') or local result. */
  result: string;
  /** Unix milliseconds when the scan happened on the device. */
  scannedAtMs: number;
  /** Whether the backend has confirmed this scan. */
  status: ScanHistoryStatus;
  /** Unix milliseconds when the server confirmed the scan (confirmed only). */
  confirmedAtMs?: number;
}

/**
 * Interface for persisting the scan log between app restarts.
 * A concrete implementation using AsyncStorage or SQLite can be injected
 * by the scanner app. If omitted, the scanner uses in-memory storage only.
 */
export interface ScanStore {
  has(ticketId: string): Promise<boolean>;
  get(ticketId: string): Promise<ScanRecord | null>;
  set(ticketId: string, record: ScanRecord): Promise<void>;
  /** Returns all scanned records, ordered by scannedAtS ascending. */
  getAll(): Promise<ScanRecord[]>;
  /** Removes all records (for post-event cleanup). */
  clear(): Promise<void>;
}

// ── In-memory scan store ──────────────────────────────────────────────────────

/**
 * Default in-memory scan store. Records are lost when the app restarts.
 * Suitable for short-duration events or when the scanner app is restarted
 * between events. For multi-session events, inject a persistent ScanStore.
 */
export class InMemoryScanStore implements ScanStore {
  private readonly records = new Map<string, ScanRecord>();

  async has(ticketId: string): Promise<boolean> {
    return this.records.has(ticketId);
  }

  async get(ticketId: string): Promise<ScanRecord | null> {
    return this.records.get(ticketId) ?? null;
  }

  async set(ticketId: string, record: ScanRecord): Promise<void> {
    this.records.set(ticketId, record);
  }

  async getAll(): Promise<ScanRecord[]> {
    return Array.from(this.records.values()).sort(
      (a, b) => a.scannedAtS - b.scannedAtS
    );
  }

  async clear(): Promise<void> {
    this.records.clear();
  }

  /** Exposed for testing only. */
  get size(): number {
    return this.records.size;
  }
}

// ── Event-scoped scan history (Issue #1925) ───────────────────────────────────

/**
 * In-memory, event-scoped scan history for gate staff.
 *
 * Stores only the minimal fields needed to review recent check-ins
 * (eventId, ticketId, result, scan time, confirmation status) — no attendee
 * personal data is retained. Entries are keyed by eventId so switching the
 * selected event never leaks another event's history.
 */
export class ScanHistoryStore {
  private readonly entriesByEvent = new Map<string, ScanHistoryEntry[]>();

  /**
   * Record a locally verified scan. It starts as 'queued' and is never
   * treated as server-confirmed until `confirm` is called.
   */
  recordQueued(
    eventId: string,
    ticketId: string,
    result: string,
    scannedAtMs: number = Date.now()
  ): ScanHistoryEntry {
    const entry: ScanHistoryEntry = {
      eventId,
      ticketId,
      result,
      scannedAtMs,
      status: 'queued',
    };
    this.append(eventId, entry);
    return entry;
  }

  /**
   * Mark a previously queued entry as server-confirmed. Returns the updated
   * entry, or null if no matching queued entry exists for this event.
   */
  confirm(
    eventId: string,
    ticketId: string,
    confirmedAtMs: number = Date.now()
  ): ScanHistoryEntry | null {
    const list = this.entriesByEvent.get(eventId);
    if (!list) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i];
      if (entry.ticketId === ticketId && entry.status === 'queued') {
        const updated: ScanHistoryEntry = {
          ...entry,
          status: 'confirmed',
          confirmedAtMs,
        };
        list[i] = updated;
        return updated;
      }
    }
    return null;
  }

  /**
   * Record a scan that the server confirmed directly (e.g. online scan).
   */
  recordConfirmed(
    eventId: string,
    ticketId: string,
    result: string,
    scannedAtMs: number = Date.now(),
    confirmedAtMs: number = scannedAtMs
  ): ScanHistoryEntry {
    const entry: ScanHistoryEntry = {
      eventId,
      ticketId,
      result,
      scannedAtMs,
      status: 'confirmed',
      confirmedAtMs,
    };
    this.append(eventId, entry);
    return entry;
  }

  /**
   * Returns history for the given event, newest first. Empty array when the
   * event has no scans yet (drives the empty state in the UI).
   */
  getHistory(eventId: string): ScanHistoryEntry[] {
    const list = this.entriesByEvent.get(eventId) ?? [];
    return [...list].sort((a, b) => b.scannedAtMs - a.scannedAtMs);
  }

  /** Returns queued (not yet server-confirmed) entries for an event. */
  getQueued(eventId: string): ScanHistoryEntry[] {
    return this.getHistory(eventId).filter((e) => e.status === 'queued');
  }

  /** Clears history for a single event (e.g. when switching events). */
  clearEvent(eventId: string): void {
    this.entriesByEvent.delete(eventId);
  }

  private append(eventId: string, entry: ScanHistoryEntry): void {
    const list = this.entriesByEvent.get(eventId);
    if (list) {
      list.push(entry);
    } else {
      this.entriesByEvent.set(eventId, [entry]);
    }
  }
}

// ── Scanner class ─────────────────────────────────────────────────────────────

/**
 * OfflineScanner manages an event's public key map and scan log.
 *
 * Usage:
 *   const scanner = new OfflineScanner(publicKeyMap);
 *   const outcome = await scanner.scan(qrPayloadString);
 *   switch (outcome.result) { ... }
 */
export class OfflineScanner {
  /**
   * Map from ticketId (string) to 32-byte Ed25519 public key.
   * Pre-synced from the organizer's key export before the event.
   */
  private readonly publicKeys: Map<string, Uint8Array>;
  private readonly store: ScanStore;

  /**
   * @param publicKeyMap  Map<ticketId, publicKeyBase64> — the event's key export.
   *   Keys are base64url-encoded 32-byte Ed25519 public keys.
   * @param store         Optional persistent scan store. Defaults to in-memory.
   */
  constructor(
    publicKeyMap: Map<string, string>,
    store: ScanStore = new InMemoryScanStore()
  ) {
    this.store = store;
    this.publicKeys = new Map();
    for (const [ticketId, pubKeyB64] of publicKeyMap) {
      this.publicKeys.set(ticketId, fromBase64Url(pubKeyB64));
    }
  }

  /**
   * Scans a QR payload string and returns a ScanOutcome.
   *
   * @param encoded   Base64url payload from the QR code.
   * @param nowMs     Current scanner time (defaults to Date.now()).
   */
  async scan(encoded: string, nowMs: number = Date.now()): Promise<ScanOutcome> {
    // Step 1: parse the payload
    let parsed: ReturnType<typeof parsePayload>;
    try {
      parsed = parsePayload(encoded);
    } catch {
      return {
        result: ScanResult.BAD_PAYLOAD,
        ticketId: null,
        record: null,
        message: 'This QR code is not a valid Agora ticket payload.',
      };
    }

    const { ticketId, timestampS } = parsed;

    // Step 2: look up the public key for this ticket
    const publicKey = this.publicKeys.get(ticketId);
    if (!publicKey) {
      return {
        result: ScanResult.UNKNOWN_TICKET,
        ticketId,
        record: null,
        message: `Ticket ${ticketId} is not registered for this event. Sync the scanner before the event.`,
      };
    }

    // Step 3: verify the Ed25519 signature
    const verifyResult: VerifyResult = verifyPayload(encoded, publicKey, nowMs);
    if (!verifyResult.ok) {
      if (verifyResult.reason === 'invalid_signature') {
        return {
          result: ScanResult.INVALID_SIGNATURE,
          ticketId,
          record: null,
          message: `INVALID TICKET: The signature on ticket ${ticketId} could not be verified. Do not admit.`,
        };
      }
      if (verifyResult.reason === 'expired_timestamp') {
        return {
          result: ScanResult.EXPIRED_TIMESTAMP,
          ticketId,
          record: null,
          message: `EXPIRED QR CODE: The QR code for ticket ${ticketId} has expired. Ask the attendee

/* … truncated 2097 chars — edit only what you need near the top … */
