# Mobile wallet passes

The ticket detail screen requests a pass from the authenticated backend; the mobile app never signs a pass or stores issuer credentials.

## Backend contract

Implement `POST /api/v1/tickets/{ticketId}/wallet-pass`.

- Require authentication and verify that the authenticated account owns the ticket.
- Accept `{"platform":"apple"}` on iOS or `{"platform":"google"}` on Android.
- Generate and sign the pass on the server, or through a trusted signing service. Never return signing keys or wallet issuer credentials.
- Return `{"saveUrl":"https://..."}`. For Apple, this URL must deliver a valid signed `.pkpass` to iOS. For Google, it must be a Google Wallet save link.
- Return a useful JSON `error` and appropriate HTTP status on failure. The app allows the attendee to retry.
- Pass links should be short-lived, ticket-scoped, and served over HTTPS. Do not put authorization tokens or pass-signing material in the URL.

## Required server configuration

- **Apple Wallet:** Pass Type ID, Apple Developer Team ID, Pass Type certificate and private key, and the Apple WWDR certificate. Keep certificate/private-key material in a server secret manager or KMS.
- **Google Wallet:** issuer ID, service-account issuer identity, and signing credentials with permission to create/save event tickets. Keep service-account credentials in a server secret manager or KMS.

The app currently reports pass endpoint errors and retains the entry QR as the fallback. Configure the backend endpoint and provider credentials before enabling this action in production.
