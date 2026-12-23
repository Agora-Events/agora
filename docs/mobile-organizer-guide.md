# Mobile Organizer Guide

This guide describes the organizer workflows in the Agora Expo mobile app.
It covers event access, the organizer dashboard, ticket scanning, offline gate
checks, and organizer staking.

## Before you begin

- Install and start the mobile app using the
  [Mobile Development Contributing Guide](mobile-contributing.md).
- Set `EXPO_PUBLIC_API_URL` to a reachable Agora API, including `/api/v1`
  if the API URL requires it.
- Sign in with the wallet that owns or manages the events you need to operate.
- Configure camera permission for QR scanning.
- For NFC gate scanning, use a supported device and keep NFC enabled.
- Keep the device, app, and backend running while the gate is active.

Only events owned by the authenticated organizer wallet are returned in the
mobile event switcher. A wallet that does not own an event cannot manage that
event from the dashboard.

## Organizer staking

Open **Profile**, then select **Organizer Staking Dashboard**.

The staking screen shows:

- verification status;
- staked USDC collateral;
- pending rewards;
- staking, unstaking, and reward history.

Enter an amount to stake or unstake, review your USDC balance, and confirm the
wallet transaction. Organizer verification and reward states depend on the
backend and Stellar network responding successfully. If a transaction is
missing or appears outdated, refresh the staking screen and inspect the
transaction in the linked block explorer.

Never share a Stellar secret key or screen that displays it. Use a dedicated
organizer wallet and a supported wallet provider for live events.

## Organizer dashboard

The organizer dashboard is available at the Expo Router route
`/organizer/dashboard`.

### Select an event

The event switcher lists events associated with the signed-in organizer wallet.
When only one event is available, the app selects it automatically. Switching
events clears metrics, staff state, and dialogs from the previous event so data
cannot leak across events.

If no events are shown:

1. Confirm that the wallet public key is connected to your organizer account.
2. Confirm that the event was created by that wallet.
3. Pull the dashboard to refresh.
4. Restart the app and sign in again if the wallet or API session changed.

### View live metrics

The dashboard can show live scan velocity, gate wait times, throughput, staff
count, and congestion level. Use the time window control to display the last
5 minutes, 15 minutes, 60 minutes, or all available telemetry.

Time-window filtering is performed on the mobile device. An empty window means
that no matching telemetry was received; it does not necessarily mean the gate
is closed.

Use pull-to-refresh to reload initial gate and staff data. The dashboard also
connects to the organizer WebSocket for live scan and gate updates.

### Search an attendee roster

Staff can search a selected event's roster by name or ticket reference.
Roster search is read-only: opening or viewing a result does not check an
attendee in or out. Use the QR or NFC scanner to perform an actual admission
check.

Never ask staff to admit an attendee based only on an unsynced local match.
The mobile app requires server verification for ticket admission.

## Scan tickets

### QR camera scanning

Open `/organizer/qrScanner` and allow camera access when prompted.

The scanner supports:

- **Check-in** mode for entering attendees;
- **Check-out** mode for leaving attendees;
- optional torch and zoom controls;
- manual ticket reference lookup;
- duplicate, invalid, expired, and replay rejection.

Point the camera at the attendee's signed QR code. Keep the code centered and
allow at least the replay interval to pass between presenting the same code.
The result screen shows whether the ticket was accepted or rejected and why.

For a damaged or unavailable QR code, open the manual lookup, enter the ticket
reference, and submit it for server verification. A manual match is not enough
to admit an attendee; only a successful API response does that.

If camera access is denied:

1. Open the device system settings.
2. Enable Camera permission for Expo Go or the installed Agora app.
3. Return to the scanner and grant or retry permission.
4. If the camera remains unavailable, close apps that may be using it and
   restart the Agora app.

### NFC gate scanning

Open `/organizer/gateScanner` with a supported NFC device.

The gate scanner waits for an NFC ticket tap, validates the signed ticket
payload, and sends the result to the organizer API. Approved scans give
immediate success feedback; invalid or expired tickets are denied.

The scanner also maintains:

- an offline check-in queue;
- queued versus server-confirmed scan history;
- last successful sync time;
- sync errors and retry controls;
- event-scoped roster search;
- searchable scan history with result and confirmation filters.

Keep the device locked to the selected event and gate. A staff member should
not switch event context while a scan or manual lookup is in progress.

## Offline operation

The NFC gate scanner can queue check-ins when the network is unavailable and
later synchronize them through the BLE mesh/offline queue implementation.
Network-independent local checks must not be treated as final admission: scan
history distinguishes **queued** entries from **server-confirmed** entries.

Before opening gates:

1. Test that the app can reach `EXPO_PUBLIC_API_URL`.
2. Confirm that the selected event and gate IDs are correct.
3. Record the initial offline queue count and last sync time.
4. Use the same organizer/staff wallet and access rules throughout the event.
5. Reconnect and wait for queued entries to confirm before relying on an
   attendance export.

If queued entries remain unsynced, do not reset the queue or delete app data.
Resolve the network or API issue, then use the scanner's retry/sync controls.
Clearing app storage can remove the local queue.

## Feature availability

Some dashboard actions are displayed as coming-soon states until matching
server endpoints are implemented:

- staff delegation QR generation and verification;
- door ticket sales;
- checked-in attendee broadcasts;
- gate metrics;
- staff authorizations and revocation;
- event roster search.

A 404 from one of these features should produce a coming-soon state, not a
successful transaction. Check the backend release and API logs before testing
again.

## Troubleshooting

### The event list is empty

- Verify that the signed-in wallet owns or manages the event.
- Check that `EXPO_PUBLIC_API_URL` points to the correct backend.
- Check the server logs for authentication or authorization errors.
- Pull to refresh or sign out and sign in again.

### A scan is rejected

- Verify that the code belongs to the selected event.
- Check whether the QR code is expired or has been reused.
- Confirm that the ticket has not already been checked in.
- Retry with a manual ticket reference if the camera or NFC read failed.
- Inspect the server response for duplicate, invalid, or permission errors.

### Live metrics do not update

- Check the device's network connection.
- Confirm that the API and WebSocket endpoint are reachable.
- Re-select or refresh the event.
- Check that the backend is emitting organizer WebSocket telemetry.

### The offline queue will not sync

- Confirm the API URL and authentication token.
- Retry the queued entries after the network returns.
- Compare pending and server-confirmed counts.
- Check backend logs for scan-validation or authorization failures.
- Use the queue status last-sync and last-error values for incident reports.

For Metro, environment, Expo, and network setup issues, also see the
[Troubleshooting FAQ](TROUBLESHOOTING.md).
