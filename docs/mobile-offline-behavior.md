# Mobile offline and cached-data behavior

## Scope

The working copy for this guide is an older fork snapshot without `apps/mobile`.
The upstream repository has since added the mobile flows described below; the
guide is based on those upstream implementations, including the
[offline ticket vault change](https://github.com/Agora-Events/agora/pull/1195).
Check that a branch contains these changes before claiming the behavior is
available in a particular build.

An offline display is not the same as a live server read. A cache can be useful
for continuity, but unless a screen explicitly confirms synchronization, its
contents must not be presented as current account, ticket, inventory, or
revocation status.

## Screen-by-screen behavior

| Screen or flow | What can be read or done offline | Cache scope and freshness signal | Requires a connection |
| --- | --- | --- | --- |
| **Attendee — Discover** ([screen](https://github.com/Agora-Events/agora/blob/main/apps/mobile/app/%28tabs%29/discover.tsx), [hook](https://github.com/Agora-Events/agora/blob/main/apps/mobile/hooks/useDiscoverEvents.ts)) | Shows the last fetched event list when available, otherwise bundled sample events. | The event list is an in-memory module cache. A five-minute freshness window suppresses refetching while the cache is fresh; this is not a hard expiry. A failed refetch can show an older cache. The screen shows “Offline — showing cached events” after a failed load, without an age or last-updated time; that fallback can also be sample data, not server data. A fresh cache can render without checking connectivity or showing the offline banner. Filter/sort preferences are persisted separately; search text is session-only. | Fetching/revalidating the event list. |
| **Attendee — Event details** ([screen](https://github.com/Agora-Events/agora/blob/main/apps/mobile/app/event/%5Bid%5D.tsx)) | The screen has locally defined event/tier content; do not treat it as a fresh server snapshot. A saved-event choice can remain on-device if its sync fails. | Live inventory updates depend on a WebSocket connection. The saved-event UI distinguishes “Saved on this device. Sync failed,” but local event copy and a displayed saved choice do not prove current server state. No general offline freshness timestamp is shown. | Live inventory, waitlist status/join/leave, purchase, and cross-device saved-event synchronization. |
| **Attendee — Ticket list** ([screen](https://github.com/Agora-Events/agora/blob/main/apps/mobile/app/%28tabs%29/tickets.tsx), [service](https://github.com/Agora-Events/agora/blob/main/apps/mobile/services/ticketService.ts)) | The screen attempts to show a previously fetched ticket list if a refresh fails. | Non-empty fetched lists are stored in AsyncStorage. On fetch failure, cached tickets are retained and a network-error/offline banner with Retry is shown. The cache has no TTL or displayed last-updated time, so statuses in it are not verified current server state. An empty server response does not clear an older cached list, so those old cards may appear again after a later failed refresh. Sample fallback tickets may also appear during initial loading; they are not proof of ownership. | Refreshing or verifying the current ticket list and its statuses. |
| **Attendee — Ticket details and entry QR** ([screen](https://github.com/Agora-Events/agora/blob/main/apps/mobile/app/ticket/%5Bid%5D.tsx), [vault](https://github.com/Agora-Events/agora/blob/main/apps/mobile/services/ticketVault.ts)) | After ticket details have loaded, a locally stored ticket secret can generate a rotating signed QR without a server call. Reading the secret requires the biometric flow. | The signing secret and derived public key are stored per ticket in SecureStore. The ticket-details screen still fetches the ticket from the API on open and has no cached-detail fallback; a cold open while offline therefore cannot be relied on to show the ticket, even if its secret is on-device. A valid rotating QR proves its signature and time window, not that the ticket remains unrefunded, untransferred, or otherwise valid now. | Opening/loading ticket details, transfer history and other server-backed ticket actions, and confirming current ticket status. |
| **Organizer — Event creation** ([draft hook](https://github.com/Agora-Events/agora/blob/main/apps/mobile/hooks/useEventDraft.ts), [draft storage](https://github.com/Agora-Events/agora/blob/main/apps/mobile/utils/draftStorage.ts)) | An authenticated organizer can edit and restore a locally saved event draft. | Draft fields are stored in AsyncStorage under an organizer-scoped key and saved after a 1.5-second debounce. There is no freshness status or automatic expiry. The explicit Clear Draft action removes it. | Publishing requires the event API and wallet/contract submission; an offline draft is not a created or active event. |
| **Organizer — Dashboard** ([screen](https://github.com/Agora-Events/agora/blob/main/apps/mobile/app/organizer/dashboard.tsx)) | No durable offline snapshot of organizer events, roster, or live metrics is established by this screen. | Event, gate, and staff data are fetched from organizer APIs; live telemetry uses a WebSocket. Loading and request errors are not evidence that previously displayed values are current. Pull-to-refresh retries the requests. | Loading/refreshing event and staff data, roster search, and live metrics/telemetry. |
| **Organizer — NFC gate scanner / BLE queue** ([screen](https://github.com/Agora-Events/agora/blob/main/apps/mobile/app/organizer/gateScanner.tsx), [queue](https://github.com/Agora-Events/agora/blob/main/apps/mobile/services/bleMeshService.ts)) | The gate flow can record locally handled NFC check-ins, exchange queued records with nearby scanners, and defer server submission. | The UI shows queued count, queue-sync status, and the last successful server flush. Queue records are held in memory and can be lost if every scanner holding them exits before a successful flush. “Last Synced” describes check-in queue delivery; it is **not** proof that ticket keys or revocations were freshly synchronized. A queued entry is not server-confirmed until acknowledged. A no-network manual flush can also report a success status without updating the last-successful timestamp; do not treat the status label alone as server confirmation. | Flushing the queue to the server. |
| **Organizer — QR scanner** ([screen](https://github.com/Agora-Events/agora/blob/main/apps/mobile/app/organizer/qrScanner.tsx)) | It parses the QR and checks its replay-time window locally, but it does not make an offline admission decision. | The screen sends scans to the server for final validation and duplicate prevention. It displays a connection error when the request cannot reach the server. | Every scan's server validation and manual ticket lookup. |
| **Offline QR verifier service** ([service](https://github.com/Agora-Events/agora/blob/main/apps/mobile/services/offlineScanner.ts)) | The service can validate a rotating Ed25519 QR against a supplied, pre-synced public-key map and a local scan log without contacting the server. | The default key map and duplicate-scan log are in memory; a caller may inject a persistent scan store. The service does not itself establish when keys were last synchronized or whether the ticket was subsequently revoked. Do not assume the online QR-scanner screen uses this service. | Syncing ticket public keys/revocations and confirming the current ticket state. |

## Offline verification and revocation limits

See the upstream
[offline-vault revocation design](https://github.com/Agora-Events/agora/blob/main/docs/offline-vault-revocation.md)
for the threat scenario and mitigations. An offline signature and acceptable
timestamp do not reveal a refund, cancellation, or transfer that happened
after the scanner's last relevant sync. Such a ticket may still pass local
verification until the scanner receives updated keys or a revocation list.

The queued-check-in screen's server-flush timestamp is not the missing
public-key/revocation freshness signal. The separate
[scanner freshness issue](https://github.com/Agora-Events/agora/issues/2018)
requests that staff be shown whether scanner data is current, stale, or has
never been synced. Until that distinction is implemented for the relevant
offline verification flow, do not treat a locally accepted scan as proof of
current ticket ownership or server-confirmed admission.
