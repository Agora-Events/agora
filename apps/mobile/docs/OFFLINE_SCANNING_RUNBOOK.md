# Gate-Staff Runbook: Offline Ticket Scanning

This runbook covers what gate staff need to do before doors open, how to handle
connectivity loss during the event, and how to reconcile scan data afterward.

---

## Before doors open

1. **Sync the scanner.** Open the Agora scanner app and trigger a full sync
   while connected to Wi-Fi. The sync pulls the event's public-key map and
   revocation list from the server. Wait for the app to show **"Sync complete"**
   with a timestamp before closing Wi-Fi.

2. **Record the last-sync time.** Note the timestamp shown after sync. This is
   the cutoff after which any refunded or transferred ticket will not be
   reflected in offline checks. Inform staff of this window so they can make
   informed admission decisions for edge cases.

3. **Verify clock accuracy.** The scanner enforces a ±60 s timestamp window
   against the attendee's QR code. Confirm the device clock is set to
   auto-sync. A clock that drifts more than 60 s will reject valid tickets.

4. **Test scan a known-good ticket** to confirm the scanner reads **VALID**
   before the first attendee arrives.

---

## When connectivity is unavailable

| QR scan result | Meaning | Staff action |
|---|---|---|
| **VALID** | Signature verified, ticket not previously scanned | Admit |
| **ALREADY_SCANNED** | Duplicate scan detected locally | Do not re-admit; show original scan time |
| **INVALID_SIGNATURE** | Signature did not verify | Do not admit; escalate to supervisor |
| **EXPIRED_TIMESTAMP** | QR code timestamp outside ±60 s window | Ask attendee to refresh their QR code and retry |
| **UNKNOWN_TICKET** | Ticket ID not in the pre-synced key map | Do not admit; this ticket was issued or transferred after last sync — escalate |
| **BAD_PAYLOAD** | Unreadable QR code | Ask attendee to show a different format (PDF, wallet pass) or retry |

**Important:** An offline signature check cannot reflect a refund or transfer
that happened after the last sync. If an attendee presents a receipt for a
recently transferred ticket that shows UNKNOWN_TICKET, escalate to a supervisor
who can verify via the organizer dashboard on a connected device.

---

## Queued check-ins and post-event reconciliation

The scanner stores every scan record locally (ticket ID, scan time, payload
timestamp) even when offline. These records must be uploaded to the server
after the event to reconcile the official attendance log.

**Do not delete scan records** before reconciliation is confirmed. Deleting
unresolved data makes duplicate-entry detection impossible for any tickets
scanned only offline.

### Reconciliation steps

1. After the event, reconnect the scanner device to Wi-Fi or mobile data.
2. Open the Agora scanner app and select **Upload scan log**.
3. Wait for the confirmation screen showing the number of records uploaded
   and any conflicts flagged by the server (for example, a ticket that was
   refunded before it was scanned).
4. Download the reconciled attendance report from the organizer dashboard.
5. Only clear the local scan log from the device after the reconciled report
   is confirmed correct.

---

## Stale data decisions

If you are midway through an event and suspect the revocation list is stale
(for example, an organizer reports a fraudulent ticket is in circulation):

1. Find a device with connectivity and open the organizer dashboard to look
   up the ticket ID directly.
2. If you can restore connectivity on the scanner device, re-sync immediately
   to pull the updated revocation list.
3. If you cannot re-sync, treat UNKNOWN_TICKET results for suspicious tickets
   as not admitted and escalate to a supervisor.

Do not make wide admission policy changes based on stale-data suspicion alone.
Isolate the specific ticket IDs reported and handle them individually.
