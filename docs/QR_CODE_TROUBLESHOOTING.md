# Rotating Ticket QR Code Troubleshooting Guide

This guide helps both attendees and gate staff diagnose and recover from issues when rotating ticket QR codes fail to display or scan.

## Background: Why QR Codes Rotate

Ticket QR codes rotate periodically as a security measure. Each rotation contains:
- A timestamp for expiration validation
- A cryptographic signature that proves ticket authenticity
- Ticket metadata encoded in the QR pattern

Failures can occur due to device time drift, screen brightness, network connectivity, ticket expiration, or offline signature validation issues. This guide provides safe, user-facing recovery steps without exposing secret keys or backend secrets.

---

## For Attendees: Troubleshooting Your Ticket Display

### Issue: QR Code Won't Appear

**Safe recovery actions (in order):**

1. **Refresh the ticket view**
   - Swipe down to refresh the app screen
   - Close the ticket detail view and reopen it
   - Restart the Agora app completely (swipe it away from recent apps)

2. **Check device date and time**
   - Open your device Settings
   - Go to Date & Time
   - Ensure **Automatic date & time** is enabled
   - If disabled, turn it on; this syncs your device with official time servers
   - Return to Agora and refresh the ticket

3. **Check internet connection**
   - Confirm Wi-Fi or cellular data is active
   - Open any browser to verify internet access (e.g., visit `example.com`)
   - If offline, the QR code will update once reconnected; refresh after regaining connection

4. **Verify the ticket is still valid**
   - Open the ticket details view
   - Confirm the event date/time has not passed
   - Check that the ticket status shows "Active" (not "Used" or "Expired")
   - If the event is in the past, the ticket cannot be scanned

### Issue: QR Code Appears But Won't Scan

**At entry, tell staff:**

1. **"Let me refresh my ticket"** — swipe down and wait a few seconds
2. **"Let me move closer to your scanner"** — QR codes require clear line-of-sight
3. **"Try scanning again"** — the QR rotates every 30 seconds; wait for the next rotation cycle

**If still not working, escalate to staff with:**

- Your ticket number (found in Agora under ticket details)
- Event name and date
- **Do not share your secret key or any authentication credentials**

Staff can verify your ticket is legitimate and admit you manually.

### Issue: "Offline Mode" or "Sync Failed" Message

This may appear if the app cannot reach the backend to verify the latest QR rotation.

**Recovery steps:**

1. Confirm internet connection is active (see above)
2. Wait 10–15 seconds for the app to auto-retry
3. Force-refresh by pulling down on the ticket view
4. If still unavailable, offline ticket validation will use the last known signature (see below)

**Important:** You will only be admitted if the offline signature is valid **and** event staff confirms your ticket is legitimate. An offline signature alone does not guarantee admission.

### Issue: Ticket Shows "Invalid Signature" When Scanned Offline

This occurs when the device's stored signature has become too old or the ticket has been revoked.

**What to do:**

1. Reconnect to the internet
2. Open Agora and refresh the ticket (swipe down)
3. Wait for the app to fetch the latest signature
4. Return to entry with the refreshed ticket

**If you cannot reconnect before the event:**

- Notify event staff immediately at the gate
- Provide your ticket number and event name
- Staff can manually verify your purchase and admit you if confirmed

---

## For Gate Staff: Scanning and Validating Tickets

### Understanding Scan Outcomes

When you scan a rotating QR code, the ticket vault returns one of the following states. Each requires a different action.

#### ✓ Scan Result: "VALID"

- The QR code is current, the signature is fresh, and the ticket has not been used
- **Action:** Admit the ticket holder and mark the ticket as used

#### ✗ Scan Result: "EXPIRED"

- The QR code's timestamp has passed the expiration window (typically 24–48 hours old)
- The ticket may be legitimate, but the signature is too old to trust online

**Before rejecting:**

1. Ask the attendee: "Can you refresh your ticket in the app? Pull down to sync."
2. Have them walk through the refresh process (see attendee section)
3. Scan again after refresh
4. If it refreshes successfully, **admit the ticket**

**If refresh fails (no internet, app error):**

1. Check the ticket holder's name on the app screen against their ID
2. Look up their ticket in your organizer dashboard (if available)
3. Confirm purchase and event attendance manually
4. If confirmed, **admit the ticket** and mark it as used in your dashboard
5. Document: "Admitted via manual verification after app refresh failure"

#### ⚠ Scan Result: "INVALID"

- The QR code's signature does not match expected values
- The ticket has been tampered with, forged, or revoked
- **Action:** Do not admit. Politely decline and offer to involve event organizers.

**Before final rejection:**

1. Ask: "May I see your Agora app to confirm the ticket is genuine?"
2. Check if the app displays the ticket as "Active" with correct event details
3. If the app shows "Invalid Signature" or "Cannot Verify," escalate to an organizer
4. If the app shows the ticket as valid but scanning fails, the QR data may be corrupt (proceed to "DUPLICATE" guidance below)

#### ⚠ Scan Result: "DUPLICATE"

- This ticket has already been scanned and used at this event
- **Action:** Do not admit a second time. Notify event staff.

**Recovery:**

1. Check your scan log for the original scan time
2. Explain to the attendee: "This ticket was already admitted at [time]"
3. If the attendee claims they have not entered yet:
   - Verify they are not a duplicate account holder
   - Ask organizers to review access logs
   - Escalate if fraud is suspected

#### ❓ Scan Result: "UNKNOWN"

- The QR code is not recognized in the ticket system
- Possible causes: counterfeit, test QR, or system error

**Before rejecting:**

1. Ask for the ticket number from the Agora app (not from the QR)
2. Use the organizer dashboard to look up the ticket by ID
3. If found and valid, attempt to rescan the app screen (brightness or angle may affect QR quality)
4. If still unknown, escalate to organizers

---

## Offline Ticket Validation

**Important reminder:** An offline QR signature is **not** automatic admission.

Offline mode occurs when:
- The device has no internet connection
- The app cache is stale or unavailable

**Offline signature validation rules:**

1. **Only use offline validation at the gate if necessary** — always try online scanning first
2. **A valid offline signature confirms the ticket was genuine when last synced** — it does NOT confirm:
   - The ticket has not been reported as lost or stolen
   - The ticket has not been double-scanned elsewhere
   - The ticket has not been revoked by the organizer
3. **Always cross-check with the organizer** before admitting a ticket on offline signature alone:
   - Look up the ticket ID in the organizer dashboard
   - Check the attendee's name and ID
   - Verify the event date/time matches

---

## Common Scenarios

### Scenario 1: Attendee at Gate, App Shows QR, But Scan Fails

1. Ask: "Is your app showing the ticket as 'Active'?"
2. Attempt one rescan (QR rotates every 30 seconds)
3. If still fails, ask attendee to refresh the app (pull down)
4. Rescan after refresh
5. If still fails and internet is available, escalate to organizers for manual lookup

### Scenario 2: Attendee Says "Device Got Too Hot" or "App Crashed"

1. Have them restart the app
2. Navigate back to the ticket detail page
3. Wait 5–10 seconds for the QR to re-render
4. Rescan
5. If the QR re-appears and validates, **admit the ticket**

### Scenario 3: "My Phone Ran Out of Battery Yesterday"

1. Check the ticket in the app after they power it back on
2. App will auto-refresh the ticket when internet is regained
3. Wait for the refresh (10–30 seconds)
4. Scan the refreshed QR
5. If valid, **admit the ticket**

### Scenario 4: Multiple Staff Scanning the Same Ticket

1. Coordinate via organizer dashboard (if available) to prevent double-scans
2. If a duplicate scan is attempted, the system will return "DUPLICATE"
3. Document the timestamp and scanner ID in your logs

---

## When to Escalate

**Escalate to event organizers immediately if:**

- The attendee's ticket shows "Invalid" or "Unknown" despite matching event details
- The same ticket is scanned twice at different gates (possible duplicate account or fraud)
- The attendee claims they haven't entered, but the system shows the ticket was already used
- The QR code on the app screen is damaged, unreadable, or won't re-render after multiple app restarts
- An attendee disputes that their ticket was already scanned

---

## Reference: QR Rotation Cadence

- QR codes rotate every **30 seconds** (default)
- Each rotation generates a new QR pattern with an updated signature
- Signatures are valid for **24–48 hours** after generation (configure per event)
- Offline cache expires after **24 hours** without internet sync

---

## Glossary

| Term | Definition |
|------|-----------|
| **Rotating QR Code** | A QR code that changes every 30 seconds as a security measure |
| **Signature** | Cryptographic proof that the QR code is authentic and was issued by Agora |
| **Offline Mode** | The app is using a cached, previously-synced signature because internet is unavailable |
| **Ticket Expiration** | The QR signature becomes too old to trust (typically 24–48 hours) |
| **Revocation** | The organizer has disabled a ticket (marked as stolen, refunded, or fraudulent) |
| **Double-Scan** | The same ticket is scanned twice; the system returns "DUPLICATE" on the second scan |

---

## Questions or Feedback?

For contributors or organizers updating this guide:

- Reference the **Ticket Vault** service (`apps/mobile/services/ticketVault.ts`) for offline signature cache logic
- Reference the **Organizer API** (`apps/mobile/services/organizerApi.ts`) for scan result handling
- See the backend **QR rotation** contract in `contract/src/lib.rs` for cryptographic details

