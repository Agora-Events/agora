# Mobile-to-Backend API Endpoint Map

This document links mobile service modules and user-facing flows to backend routes and the canonical API specification. Use this map to:

- Understand which backend endpoint a mobile feature depends on
- Validate mobile/backend changes together
- Identify missing or unsupported routes
- Cross-reference with the [API Reference](./API_REFERENCE.md)

## Overview

The mobile app (`apps/mobile`) communicates with the backend through service modules in `apps/mobile/services/`. Each service calls one or more backend endpoints. This map shows the relationship between user flows, service modules, HTTP methods/paths, and backend routes.

### Key Conventions

- **Service Module:** TypeScript file in `apps/mobile/services/`
- **User Flow:** High-level feature or screen (e.g., "Scan Ticket", "Purchase Event")
- **Method/Path:** HTTP method and route pattern (e.g., `POST /api/v1/tickets/scan`)
- **Auth:** Authentication requirement: `Bearer Token` (requires JWT), `Implicit` (device-based), `None` (public), or `❌ Unsupported`
- **API Reference:** Link to documented specification or status (e.g., "Documented", "Not yet in API_REFERENCE.md", "Deprecated")

---

## Ticket Management & Scanning

### Service: `ticketService.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Fetch user tickets | `GET` | `/api/v1/tickets` | Bearer Token | Documented | Returns all tickets issued to the authenticated user |
| Fetch ticket by ID | `GET` | `/api/v1/tickets/{id}` | Bearer Token | Documented | Retrieve a single ticket with full details and current QR state |
| Resale: List available tickets | `GET` | `/api/v1/tickets?resale=true` | Bearer Token | Not in API_REFERENCE.md | Filters tickets eligible for resale |
| Resale: Initiate transfer | `POST` | `/api/v1/tickets/{id}/resale` | Bearer Token | ❌ Unsupported | Currently routed through Soroban contract directly (see `resaleCrypto.ts`) |

### Service: `organizerApi.ts` (Scanning)

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Scan ticket (verify & mark used) | `POST` | `/api/v1/tickets/{id}/scan` | Bearer Token | Not in API_REFERENCE.md | Validates QR signature and returns: `VALID`, `EXPIRED`, `INVALID`, `DUPLICATE`, or `UNKNOWN` |
| Fetch scan history (organizer dashboard) | `GET` | `/api/v1/events/{eventId}/scans` | Bearer Token (organizer) | Not in API_REFERENCE.md | Returns all scan records for an event |
| Revert a scan (admin) | `POST` | `/api/v1/tickets/{id}/scan/revert` | Bearer Token (organizer/admin) | ❌ Unsupported | Mechanism to undo a scan; not yet implemented |

---

## Event & Organizer Management

### Service: `organizerApi.ts` (Events)

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Fetch user's events | `GET` | `/api/v1/events` | Bearer Token | Documented | Returns events where user is organizer |
| Fetch event details | `GET` | `/api/v1/events/{id}` | Bearer Token or None | Documented | Public for attendees (None), detailed for organizers (Bearer) |
| Create event | `POST` | `/api/v1/events` | Bearer Token | Documented | Organizer creates a new event with basic details |
| Update event | `PUT` | `/api/v1/events/{id}` | Bearer Token | Documented | Organizer edits event title, description, dates, location |
| Publish event (make searchable) | `POST` | `/api/v1/events/{id}/publish` | Bearer Token | Not in API_REFERENCE.md | Marks event as discoverable in search/browse |
| Delete event | `DELETE` | `/api/v1/events/{id}` | Bearer Token | Not in API_REFERENCE.md | Remove unpublished event (cascades to tickets if no sales) |

### Service: `organizerMetrics.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Dashboard stats (attendance, revenue) | `GET` | `/api/v1/events/{eventId}/metrics` | Bearer Token (organizer) | Not in API_REFERENCE.md | Aggregate data: tickets sold, revenue, check-ins, avg ticket price |
| Hourly attendance chart | `GET` | `/api/v1/events/{eventId}/metrics/attendance` | Bearer Token (organizer) | Not in API_REFERENCE.md | Time-series data for real-time dashboard |

---

## Tickets: Purchasing & Checkout

### Service: `paymentsApi.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Initiate checkout session | `POST` | `/api/v1/checkout/session` | Bearer Token | Documented | Creates a payment intent; returns session ID and payment details |
| Get checkout session | `GET` | `/api/v1/checkout/session/{sessionId}` | Bearer Token | Not in API_REFERENCE.md | Retrieve session state (pending, complete, failed) |
| Complete checkout (issue ticket) | `POST` | `/api/v1/checkout/session/{sessionId}/complete` | Bearer Token | Documented | Finalizes payment and issues ticket(s) |
| Confirm Stripe payment webhook | `POST` | `/api/v1/payments/webhook` | None (signature-verified) | Documented | Backend receives Stripe event; issues ticket asynchronously |

### Service: `checkoutDraft.ts` (Local Draft Management)

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Save draft order locally | Local storage only | N/A | N/A | Documented | No backend call; persisted on device via `AsyncStorage` |
| Resume draft checkout | Local storage only | N/A | N/A | Documented | Re-hydrate from device storage before `POST /checkout/session` |

---

## Ticket: Waiting Room & Queue Management

### Service: `waitingRoom.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Join waiting room | `POST` | `/api/v1/events/{eventId}/waiting-room/join` | Bearer Token or Implicit | Not in API_REFERENCE.md | Registers device in queue; returns queue position |
| Get queue position | `GET` | `/api/v1/events/{eventId}/waiting-room/position` | Implicit | Not in API_REFERENCE.md | Long-poll or WebSocket (channel TBD) for queue updates |
| Admit from queue | `POST` | `/api/v1/events/{eventId}/waiting-room/admit` | Implicit | Not in API_REFERENCE.md | Server pushes or device polls to know when queue entry is ready |

---

## Saved Events (Wishlist)

### Service: `savedEventsApi.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Save event to wishlist | `POST` | `/api/v1/saved-events` | Bearer Token | Not in API_REFERENCE.md | Adds event to user's saved list |
| Remove from wishlist | `DELETE` | `/api/v1/saved-events/{eventId}` | Bearer Token | Not in API_REFERENCE.md | Removes saved event |
| Fetch saved events | `GET` | `/api/v1/saved-events` | Bearer Token | Not in API_REFERENCE.md | List all events on user's wishlist |
| Check if event is saved | `GET` | `/api/v1/saved-events/{eventId}/status` | Bearer Token | ❌ Unsupported | Workaround: fetch full list and filter locally |

---

## Marketplace & Resale

### Service: `marketplaceApi.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| List resale tickets | `GET` | `/api/v1/marketplace/listings` | None | Documented | Public endpoint; filters by event, price range, etc. |
| Get listing details | `GET` | `/api/v1/marketplace/listings/{id}` | None | Documented | Retrieve single listing with seller info (anonymized) |
| Purchase resale ticket | `POST` | `/api/v1/marketplace/listings/{id}/purchase` | Bearer Token | Documented | Buyer initiates purchase through escrow/contract |
| Create resale listing | `POST` | `/api/v1/marketplace/listings` | Bearer Token | Documented | Seller lists a ticket for resale |
| Update listing | `PUT` | `/api/v1/marketplace/listings/{id}` | Bearer Token (seller) | Not in API_REFERENCE.md | Seller edits price or status |
| Cancel resale listing | `DELETE` | `/api/v1/marketplace/listings/{id}` | Bearer Token (seller) | Not in API_REFERENCE.md | Remove listing before purchase |

### Service: `resaleCrypto.ts` (Contract Interaction)

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Initiate resale transfer (blockchain) | `POST` | `/api/v1/marketplace/listings/{id}/transfer` | Bearer Token | ❌ Unsupported | Currently calls Soroban contract directly (not routed through backend) |
| Get escrow status | `GET` | `/api/v1/marketplace/listings/{id}/escrow` | None | ❌ Unsupported | Query contract state directly; backend does not currently expose this |

---

## Staking & Rewards

### Service: `staking.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Fetch staking balance | `GET` | `/api/v1/staking/balance` | Bearer Token | Not in API_REFERENCE.md | Returns user's staked token amount and locked schedule |
| Initiate stake | `POST` | `/api/v1/staking/stake` | Bearer Token | Not in API_REFERENCE.md | Sends tokens to staking contract; returns tx ID |
| Claim rewards | `POST` | `/api/v1/staking/claim-rewards` | Bearer Token | Not in API_REFERENCE.md | Withdraws earned rewards to wallet |
| Get reward schedule | `GET` | `/api/v1/staking/schedule` | None | Not in API_REFERENCE.md | Public; shows reward vesting timeline |

---

## Blockchain & Wallets

### Service: `stellar.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Get Stellar account balance | `Soroban RPC` | N/A (direct RPC call) | None | External | No backend call; calls Stellar RPC directly |
| Get account history (payments) | `Soroban RPC` | N/A (direct RPC call) | None | External | No backend call; queries blockchain directly |

### Service: `sorobanClient.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Read contract state (allowance, balance) | `Soroban RPC` | N/A (direct RPC call) | None | External | Direct contract query; no backend involved |
| Submit contract invocation (transfer, stake) | `Soroban RPC` | N/A (direct RPC call) | None | External | Signed by device wallet; broadcast to blockchain network |

### Service: `walletAdapter/` (Wallet integration)

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Generate or restore secret key | Local storage only | N/A | N/A | Documented | No backend call; stored securely on device via `expo-secure-store` |
| Sign transaction | Local operation | N/A | N/A | Documented | Signing happens on-device; no backend involvement |
| Submit signed transaction to blockchain | `Soroban RPC` | N/A (direct RPC call) | None | External | Device broadcasts to network; not routed through backend |

---

## User & Authentication

### Service: `organizerApi.ts` (Auth & Profile)

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Sign up / Create account | `POST` | `/api/v1/auth/register` | None | Documented | Email + password; returns JWT token |
| Log in | `POST` | `/api/v1/auth/login` | None | Documented | Email + password; returns JWT token and refresh token |
| Refresh token | `POST` | `/api/v1/auth/refresh` | Refresh Token | Documented | Exchanges refresh token for new access token |
| Get user profile | `GET` | `/api/v1/users/me` | Bearer Token | Documented | Returns authenticated user's profile data |
| Update profile | `PUT` | `/api/v1/users/me` | Bearer Token | Documented | Edit name, email, avatar, bio |
| Log out | `POST` | `/api/v1/auth/logout` | Bearer Token | Documented | Invalidates refresh token on backend |

---

## Notifications

### Service: `notificationScheduler.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Register device for push (FCM/APNs token) | `POST` | `/api/v1/notifications/register` | Bearer Token | Not in API_REFERENCE.md | Sends device token to backend for push notifications |
| Get notification inbox | `GET` | `/api/v1/notifications/inbox` | Bearer Token | ❌ Unsupported | Currently no inbox endpoint; notifications sent via push only |
| Mark notification as read | `POST` | `/api/v1/notifications/{id}/read` | Bearer Token | ❌ Unsupported | Inbox not implemented; feature blocked |

---

## QR Code & Offline Scanning

### Service: `offlineScanner.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Validate QR (online) | `POST` | `/api/v1/tickets/{id}/qr/validate` | Bearer Token | Not in API_REFERENCE.md | Backend verifies current QR signature (called by organizer app) |
| Get QR rotation schedule | `GET` | `/api/v1/tickets/{id}/qr/schedule` | Bearer Token | ❌ Unsupported | Frontend handles rotation client-side; no backend query needed |
| Offline signature cache | Local storage | N/A | N/A | Documented | Last-known signature stored on device; no backend sync required unless refresh needed |

### Service: `ticketVault.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Cache ticket & QR locally | Local Secure Storage | N/A | N/A | Documented | Encrypted on device; not sent to backend |
| Refresh ticket from cache | Local operation | N/A | N/A | Documented | No backend call; uses stored signature until expiry |
| Auto-sync when online | `GET` | `/api/v1/tickets/{id}` | Bearer Token | Documented | Fetches latest ticket state and QR (if cache expired or stale) |

---

## NFC & Location Services

### Service: `nfcService.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Write NFC tag with ticket | Local operation | N/A | N/A | Documented | NFC write happens on device; no backend involved |
| Read NFC tag | Local operation | N/A | N/A | Documented | Tag contains QR or ticket ID; parsed locally |

### Service: `locationService.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Check-in with geolocation | `POST` | `/api/v1/events/{eventId}/checkin` | Bearer Token | Not in API_REFERENCE.md | Marks attendee as present; optionally validates location bounds |
| Get event location details | `GET` | `/api/v1/events/{eventId}/location` | None | Documented | Returns venue name, address, and coordinates |

---

## Feedback & Support

### Service: `feedback.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Submit feedback / Report issue | `POST` | `/api/v1/feedback` | Bearer Token or None | Not in API_REFERENCE.md | In-app bug report or feature request |
| Get help documentation | `GET` | `/api/v1/help/documents` | None | ❌ Unsupported | Currently served as static files or deeplinks; no dynamic backend endpoint |

---

## Ticket Passes & Mobile Wallet

### Service: `ticketPasses.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Generate Apple Wallet pass | `POST` | `/api/v1/tickets/{id}/passes/apple` | Bearer Token | Not in API_REFERENCE.md | Generates `.pkpass` bundle with dynamic QR |
| Generate Google Wallet pass | `POST` | `/api/v1/tickets/{id}/passes/google` | Bearer Token | Not in API_REFERENCE.md | Generates Google Pay JWT for ticket |
| Update pass dynamically | `POST` | `/api/v1/tickets/{id}/passes/update` | Bearer Token or Webhook | Not in API_REFERENCE.md | Backend sends pass update to Apple/Google; triggered by QR rotation or status change |

---

## BLE Mesh (Gate Scanner Network)

### Service: `bleMeshService.ts`

| User Flow | Method | Path | Auth | Status | Notes |
|-----------|--------|------|------|--------|-------|
| Peer-to-peer scan relay | Mesh protocol (non-HTTP) | N/A | Implicit | Not in API_REFERENCE.md | Scanners sync locally via Bluetooth; reduces backend load during high traffic |
| Sync mesh results to backend | `POST` | `/api/v1/events/{eventId}/scans/batch` | Bearer Token | Not in API_REFERENCE.md | Batch upload of offline scans when backend is reachable |

---

## Missing or Unsupported Routes

The following flows have no documented backend route. They are either:
- **Planned but not yet implemented** (marked as ❌ Unsupported)
- **Handled entirely on-device** (marked as Local operation)
- **Routed directly through smart contracts** (marked as External)

| Feature | Current Status | Recommendation |
|---------|---|---|
| Resale listing transfers (blockchain) | Calls Soroban contract directly | Add `/api/v1/marketplace/listings/{id}/transfer` to backend for transaction signing/tracking |
| Waiting room queue (WebSocket) | Unclear if backend supports WebSocket or only HTTP long-poll | Document subscription mechanism in API_REFERENCE.md |
| Notification inbox | No backend endpoint | Implement `/api/v1/notifications/inbox` to persist notifications |
| Revoke/rescan support | No endpoint to revert a scan | Add `/api/v1/tickets/{id}/scan/revert` for admin use |
| Saved events bulk operations | No batch endpoint | Consider `/api/v1/saved-events/batch` for bulk add/remove |
| Pass update hooks | Partially implemented | Clarify when and how Apple/Google pass updates are triggered |

---

## How to Use This Map

**For mobile developers:**
- Before implementing a new feature, check this map for existing service modules and backend routes
- If a route is marked ❌ Unsupported, coordinate with backend to implement it
- If a route is marked Not in API_REFERENCE.md, add it to the [API Reference](./API_REFERENCE.md) with examples

**For backend developers:**
- When adding a new endpoint, update this map with the service module, method, path, and auth requirement
- Clearly mark deprecated routes so mobile developers know to migrate
- Use this map as a checklist when reviewing mobile PRs

**For cross-team validation:**
- When a mobile PR adds a new service call, check this map to confirm the endpoint exists
- When a backend PR adds a new endpoint, update this map so mobile developers know it's available
- When either side changes an endpoint, update both this map and the API_REFERENCE.md in lockstep

---

## Example: Adding a New Endpoint

Suppose you need to add a new backend endpoint to fetch event recommendations. Here's how you'd update this map:

1. **Backend PR:** Add `GET /api/v1/events/recommended` to the backend with Bearer Token auth
2. **This map:** Add a new row to the "Event & Organizer Management" section:
   ```
   | Fetch recommended events | GET | /api/v1/events/recommended | Bearer Token | Added in PR #XXX | Returns personalized event suggestions based on user history |
   ```
3. **API_REFERENCE.md:** Add full endpoint documentation with request/response examples
4. **Mobile PR:** Create `apps/mobile/services/recommendedEventsApi.ts` and call the new endpoint

---

## Maintaining This Document

- Update this map whenever a new backend endpoint is added or deprecated
- Run a quarterly audit of this map against `apps/mobile/services/` to ensure completeness
- Link to this map from PR templates so reviewers remember to update it
- If a route is marked ❌ Unsupported but is frequently requested, prioritize it in the roadmap

---

## Glossary & Legend

| Symbol | Meaning |
|--------|---------|
| `Bearer Token` | Requires JWT authentication via `Authorization: Bearer <token>` header |
| `Implicit` | Device-based or session-based auth (not JWT) |
| `Webhook` | Backend verifies request signature (e.g., Stripe webhook) |
| `None` | Public endpoint; no authentication required |
| `❌ Unsupported` | Route does not exist in backend; feature is not yet implemented |
| `Not in API_REFERENCE.md` | Endpoint exists but is not documented in the canonical API reference |
| `Documented` | Endpoint is fully documented in [API_REFERENCE.md](./API_REFERENCE.md) |
| `Local operation` | No backend call; operation occurs on device only |
| `External` | Calls external service (Stellar RPC, Soroban, Firebase, etc.) directly |

---

## Related Documentation

- [API Reference](./API_REFERENCE.md) — Canonical specification for all backend endpoints
- [Mobile Setup](./MOBILE_SETUP.md) — How to run the mobile app locally
- [Contributing Guide](./CONTRIBUTING.md) — General contribution workflow
- [Architecture](../ARCHITECTURE.md) — System-level design

