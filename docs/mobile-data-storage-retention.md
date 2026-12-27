# Mobile data storage and retention inventory

## Scope

The checked-out fork snapshot for this inventory contains a Next.js web app,
a Rust server/schema, and Soroban contracts, but predates the current upstream
mobile implementation. Its findings describe that snapshot; they must not be
read as a statement about current upstream mobile behavior. For the upstream
screen-by-screen cache and offline behavior, see the
[mobile offline and cached-data guide](mobile-offline-behavior.md). This
inventory does not promise deletion that the code does not perform.

## Mobile storage categories

| Data category | Owning mobile module | Storage and retention in this checkout | Documented deletion trigger |
| --- | --- | --- | --- |
| Wallet secrets, signing keys, or recovery phrases | None; no mobile wallet-secret storage module is present | No mobile secure-storage implementation or retention period is defined here. Do not infer that secrets are stored by Agora or cleared on logout. | None implemented or documented in this checkout. |
| Authentication credentials or session tokens | None; no mobile auth/session storage module is present | The web app has an auth page, but this checkout does not show a mobile token store, session-retention policy, or logout cleanup flow. | None implemented or documented for mobile. |
| Discovery preferences (filters, favorites, locale, currency) | None; no mobile preferences store is present | No mobile persistence or retention period is defined. | None implemented or documented for mobile. |
| Cached tickets or ticket QR payloads on a device | None; no mobile ticket cache is present | Mobile local caching and retention are not defined. The server schema has an optional `tickets.qr_code` field, but this is not evidence of a mobile cache. | No mobile cache-clear or event-completion cleanup is implemented here. See server-side rows below. |
| Local scanner history | None; no mobile scanner-history module is present | Mobile scan-history storage and retention are not defined. On-chain ticket status is separate from a local history. | No mobile history-clear or event-completion cleanup is implemented here. |

## Related storage that is implemented

| Data and owner | Storage | Deletion, expiry, or cleanup behavior |
| --- | --- | --- |
| Map geocoding results — `EventLocationMap` in `apps/web/components/events/event-location-map.tsx` | Module-level JavaScript `Map`, keyed by the location string and holding coordinates or a failed lookup. It is in-memory web state, not mobile or browser-persistent storage. | No explicit clear or TTL is implemented. It is limited to the lifetime of the JavaScript runtime; unmounting the map does not clear this module-level map. |
| User, event, ticket-tier, ticket, and transaction records — server SQL schema and models | Relational database tables. `tickets.qr_code` is an optional server-side field; transaction rows include amount, currency, status, and optional Stellar transaction hash. | The schema defines cascades: deleting a user removes their tickets and those tickets' transactions; deleting a ticket tier removes its tickets and their transactions; deleting an event removes its tiers and dependent tickets/transactions; deleting an organizer cascades through its events. These are database foreign-key effects only. No application deletion endpoint, retention schedule, or event-completion cleanup is present in this checkout. |
| Ticket payments and check-in status — `ticket_payment` Soroban contract | Contract persistent storage keyed by payment ID; a payment includes buyer address, amount, transaction hash, status, and timestamps. Check-in updates the payment status to `CheckedIn` and sets `confirmed_at`. | No application-level expiry or explicit payment-record removal is implemented in the inspected contract. Logout, event completion, or a local cache clear does not delete contract state. Protocol-level archival/retention is outside this repository's defined behavior. |
| Authorized scanner addresses — `event_registry` Soroban contract | Persistent contract storage keyed by event and scanner address. | `remove_scanner` explicitly removes an authorization. This is revocation, not deletion of check-in history or payment records. No automatic event-completion cleanup is shown. |

## Logout, event completion, and deletion

This repository does not document or implement a mobile logout flow that
clears secure storage, AsyncStorage, in-memory ticket data, or scanner
history. It also does not show automatic data cleanup when an event ends.
Do not tell users that either action deletes their data.

The database cascades above run only when the corresponding parent row is
actually deleted in the database. They do not remove matching blockchain
records, and this checkout does not expose an application-level account or
event deletion flow that invokes them. Scanner authorization is removed only
through the contract's explicit revoke operation. Treat all other retention
durations as unspecified unless a verified implementation or policy is
added.
