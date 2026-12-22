# Receiving and Verifying Agora Webhooks

Organizers can register HTTPS endpoints that Agora calls with a signed `POST`
whenever a subscribed event happens. This guide describes the behavior of
`server/src/services/webhook_dispatcher.rs`, `server/src/handlers/webhooks.rs`
and `server/src/models/webhook.rs` as of this writing.

## Managing endpoints

All routes are under `/api/v1/webhooks` and act on the authenticated organizer.
Authenticate with `Authorization: Bearer <token>` like the other organizer
endpoints. The organizer is looked up by the wallet address in the token.

| Method & path                              | Purpose                                                        |
| ------------------------------------------ | -------------------------------------------------------------- |
| `POST /api/v1/webhooks`                    | Register an endpoint                                           |
| `GET /api/v1/webhooks`                     | List your endpoints. The secret is never returned              |
| `DELETE /api/v1/webhooks/:id`              | Deactivate an endpoint (`is_active = false`)                   |
| `POST /api/v1/webhooks/:id/test`           | Send a signed `Ping` delivery right away and return the result |
| `GET /api/v1/webhooks/failures`            | List deliveries that failed every retry (dead-letter queue)    |
| `POST /api/v1/webhooks/failures/:id/retry` | Redeliver one failed message                                   |

### Register

```bash
curl -X POST https://<host>/api/v1/webhooks \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://example.com/agora/webhooks",
    "secret": "whsec_choose_a_long_random_value",
    "events": ["EventCreated", "TicketScanned"]
  }'
```

Rules enforced on registration:

- `url` must start with `https://`, be at most 2048 characters long and have a
  host. `localhost` and loopback, private, link-local, multicast or unspecified
  IP literals are rejected.
- `secret` must be 1–512 characters long. You choose it. The create response
  echoes it once, and it can't be retrieved later.
- `events` must contain at least one supported event name. Duplicates are
  removed.
- **An organizer can have at most 5 active endpoints.** A sixth registration is
  rejected. Delete (deactivate) an endpoint to free a slot.

### Test

`POST /api/v1/webhooks/:id/test` sends a real, signed delivery with event
`Ping` and `data: {"message": "Test webhook delivery"}`. It waits up to
5 seconds and returns `status_code`, `latency_ms`, `success` and `error`. Test
deliveries are not retried and are not written to the failure queue.

## Events

| Event              | When it fires                                                    | `data` fields                                         |
| ------------------ | ---------------------------------------------------------------- | ----------------------------------------------------- |
| `EventCreated`     | An organizer creates an event                                    | `event_id`, `title`, `description`, `created_at`      |
| `TicketScanned`    | A ticket QR scan is verified                                     | `ticket_id`, `event_id`, `owner_wallet`, `scanned_at` |
| `PaymentProcessed` | Accepted on registration, but **no code path dispatches it yet** | —                                                     |
| `Ping`             | Only from the test endpoint. You can't subscribe to it           | `message`                                             |

## Payload envelope

Every delivery is a JSON body with this shape:

```json
{
  "id": "3f2b8c1e-9a4d-4e6b-8f0a-2c5d7e9b1a34",
  "event": "EventCreated",
  "timestamp": "2026-01-15T10:30:00+00:00",
  "data": { "event_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7", "title": "Launch Party" }
}
```

- `id`: a UUID generated once per dispatched event. Every endpoint, every retry
  and every manual redelivery of that event carries the same `id`.
- `event`: the event name, also sent in the `X-Agora-Event` header.
- `timestamp`: when the event was dispatched (RFC 3339, UTC).
- `data`: event-specific fields (see the table above).

Request headers:

| Header                 | Value                                                                             |
| ---------------------- | --------------------------------------------------------------------------------- |
| `Content-Type`         | `application/json`                                                                |
| `X-Agora-Event`        | Event name                                                                        |
| `X-Agora-Signature`    | `sha256=` followed by the lowercase hex HMAC-SHA256 of the raw body               |
| `X-Agora-Timestamp`    | Unix time in seconds of this delivery attempt                                     |
| `X-Agora-Signature-V2` | `sha256=` followed by the lowercase hex HMAC-SHA256 of `"{timestamp}.{raw_body}"` |

## Verifying the signature

`X-Agora-Signature` is `sha256=<hex>`. `<hex>` is the HMAC-SHA256 of the
**exact raw request body bytes**, keyed with the endpoint secret (UTF-8). It's
the same value `sign_payload(secret, body)` produces on the server.

1. Read the raw body **before** any JSON parsing. Re-serializing parsed JSON can
   reorder keys or change whitespace, and the signature will no longer match.
2. Compute `sha256=` + hex(HMAC-SHA256(secret, raw_body)).
3. Compare it to the header with a **constant-time** comparison.
4. Reject the request with `401` if it doesn't match. Parse the JSON only after it
   matches.

### Rejecting replays with the timestamp

`X-Agora-Signature` only covers the body, so a captured request still verifies
later. `X-Agora-Signature-V2` is `sha256=<hex>` where `<hex>` is the
HMAC-SHA256 of `<X-Agora-Timestamp>.<raw body>` (the timestamp header value, a
dot, then the exact raw body bytes), keyed with the same endpoint secret. Check
it the same way as above (constant-time compare), then reject the request if
the timestamp is too old, for example more than 5 minutes from your clock. Each
retry and redelivery carries a fresh timestamp and signature. The original
`X-Agora-Signature` header is still sent, unchanged.

### Test vector

Use this vector to check your implementation:

- Secret: `whsec_test_secret`
- Raw body (one line, no trailing newline):

  ```
  {"data":{"event_id":"7c9e6679-7425-40de-944b-e07fc1f90ae7","title":"Launch Party"},"event":"EventCreated","id":"3f2b8c1e-9a4d-4e6b-8f0a-2c5d7e9b1a34","timestamp":"2026-01-15T10:30:00+00:00"}
  ```

- Expected header:
  `sha256=ddecab66401aafc20e4174b2184b7eb498db8b8cb68f72ab336f814329ead3cf`

### Node.js (Express)

```js
const crypto = require("crypto");
const express = require("express");

function verifyAgoraSignature(rawBody, header, secret) {
  if (typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(header, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const app = express();

// express.raw keeps the body as a Buffer, so nothing is re-serialized.
app.post("/agora/webhooks", express.raw({ type: "application/json" }), (req, res) => {
  const ok = verifyAgoraSignature(
    req.body,
    req.get("X-Agora-Signature"),
    process.env.AGORA_WEBHOOK_SECRET
  );
  if (!ok) return res.status(401).send("invalid signature");

  const delivery = JSON.parse(req.body.toString("utf8"));
  // ...dedupe on delivery.id, then handle delivery.event / delivery.data
  res.sendStatus(204);
});
```

### Python (Flask)

```python
import hashlib
import hmac
import json
import os

from flask import Flask, abort, request


def verify_agora_signature(raw_body: bytes, header: str | None, secret: str) -> bool:
    if not header or not header.startswith("sha256="):
        return False
    expected = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(header, expected)


app = Flask(__name__)


@app.post("/agora/webhooks")
def agora_webhook():
    raw = request.get_data()  # raw bytes, read before any JSON parsing
    if not verify_agora_signature(raw, request.headers.get("X-Agora-Signature"),
                                  os.environ["AGORA_WEBHOOK_SECRET"]):
        abort(401)
    delivery = json.loads(raw)
    # ...dedupe on delivery["id"], then handle delivery["event"] / delivery["data"]
    return "", 204
```

## Delivery, retries and failures

- Any `2xx` response is a successful delivery. Everything else counts as a
  failure, including `3xx`: redirects are not followed.
- Each attempt times out after **5 seconds**.
- Before each attempt Agora resolves the endpoint's host and connects to the
  address it checked, ignoring any proxy environment variables. If any resolved
  address is not a public one (loopback, private, link-local including the
  `169.254.169.254` metadata address, shared/CGNAT, reserved, multicast,
  documentation or unspecified, and IPv6 forms that embed such an IPv4 address),
  nothing is sent: the delivery goes straight to the dead-letter queue with the
  generic reason `destination resolves to a disallowed address` in `last_error`
  and is not retried.
- Agora makes **3 attempts** per endpoint. After a failed attempt it waits
  **1 second**, then **2 seconds** (doubling backoff), so the last attempt starts
  about 3 seconds after the first.
- Every attempt is logged in `webhook_delivery_logs`.
- If all 3 attempts fail, the message goes to the dead-letter queue
  (`webhook_delivery_failures`) with the attempt count, last status code and
  last error. List these with `GET /api/v1/webhooks/failures` (filters:
  `endpoint_id`, `organizer_id`; `limit` defaults to 50 with a maximum of 200;
  `cursor` for pagination). Redeliver one with
  `POST /api/v1/webhooks/failures/:id/retry`. A redelivery is a single attempt
  with the same payload, so the `id` is unchanged. The result is stored in
  `retry_status` (`delivered` / `failed`).
- Endpoints are called one after another, so a slow endpoint delays the next
  endpoint's delivery of the same event.

Respond quickly with a `2xx` and process the event asynchronously. Slow
handlers that exceed 5 seconds count as failures and get retried.

## Handling duplicates

A receiver can get the same event more than once: a timeout after your
handler already ran, a retry after a non-`2xx` response, or a manual
redelivery from the failure queue. All copies share the envelope `id`. Store
processed `id`s (with a unique constraint, for example) and ignore any `id`
you have already handled. Still return `2xx` for a duplicate so Agora stops
retrying.
