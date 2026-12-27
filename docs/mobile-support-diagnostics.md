# Safe mobile support diagnostics

When reporting a mobile issue, share only the minimum information needed to
reproduce and diagnose it. Review screenshots, logs, and network traces before
sharing; they can contain account, ticket, or wallet data even when the issue
seems unrelated.

## Useful details to include

- App name and exact version/build number.
- Device model and OS name/version.
- When the problem occurred, including time zone, and whether it is still
  happening.
- A short title and the screen or action where it occurred.
- Numbered steps to reproduce the issue, starting from a fresh app launch if
  relevant.
- What you expected and what actually happened.
- Relevant non-sensitive error text, error code, and request/correlation ID
  shown by the app.
- Whether it happens consistently, and whether the device was on Wi-Fi or
  mobile data.

Use a sanitized screenshot or a short, relevant log excerpt if it adds useful
context. Do not attach full device logs or raw network captures.

## Never share these values

- Secret/private keys, wallet recovery phrases, seed phrases, signing
  material, or wallet backup files.
- Authentication or refresh tokens, session cookies, passwords, API keys, or
  authorization headers.
- A full ticket QR code or its decoded payload.
- Unredacted personal information, including names, email addresses, phone
  numbers, account identifiers, or precise location data.
- Wallet addresses, ticket/order identifiers, transaction identifiers, or
  other unique values unless a trusted support channel specifically asks for
  a redacted or partial value.

## Redact before sharing

- Crop screenshots to the relevant screen. Remove names, contact details,
  wallet and account identifiers, QR codes, notifications, and unrelated
  screens. Apply redactions to the exported image itself; do not rely on a
  movable overlay or blur that can be reversed.
- For logs, remove credentials and personal or unique identifiers from both
  the message and surrounding context. Keep only the relevant error and
  timestamp.
- Never share a raw network trace. If a trace is needed, export only the
  relevant request/response after removing authorization and cookie headers,
  tokens in URLs or query strings, and identifying fields in request and
  response bodies. Check the sanitized export before attaching it.
- Before submitting, reopen each attachment and check that the redactions
  are permanent and that no sensitive values remain in the visible content
  or file metadata.

## Security vulnerabilities

Do not report a suspected vulnerability in a public issue or include
exploitation details in a general support report. Use the upstream
repository's [GitHub private vulnerability reporting form](https://github.com/Agora-Events/agora/security/advisories/new).
Private vulnerability reporting is currently disabled for the upstream
repository, so this form will only be available after an upstream
administrator enables the feature. Until then, do not disclose the
vulnerability publicly; contact an upstream repository maintainer through an
already trusted private channel and ask them to enable private reporting.
