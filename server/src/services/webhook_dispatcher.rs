//! # Webhook Dispatcher (Issue #1339)
//!
//! Fires signed HTTP POST payloads to organiser-registered endpoints whenever
//! key events occur (`PaymentProcessed`, `EventCreated`, `TicketScanned`).
//!
//! - Payload envelope: `{ id, event, timestamp, data }`
//! - Signature: HMAC-SHA256 over the raw JSON body using the endpoint secret,
//!   delivered in the `X-Agora-Signature: sha256=<hex>` header.
//! - Replay protection (Issue #1951): every attempt also carries
//!   `X-Agora-Timestamp` (Unix seconds) and `X-Agora-Signature-V2`, an
//!   HMAC-SHA256 over `"{timestamp}.{raw_body}"`.
//! - SSRF protection (Issue #1950): the host is resolved at delivery time,
//!   refused if any address is loopback/private/link-local/unspecified, and the
//!   connection is pinned to the checked address. Redirects are never followed.
//! - Retries: 3 attempts with exponential backoff (1s, 2s, 4s).
//! - Every attempt is recorded in `webhook_delivery_logs` for debugging.

use axum::http::StatusCode;
use chrono::Utc;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use sqlx::PgPool;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use url::{Host, Url};
use uuid::Uuid;

use crate::models::webhook::{WebhookDeliveryFailure, WebhookEndpoint};

type HmacSha256 = Hmac<Sha256>;

/// Number of delivery attempts per endpoint (including the first try).
const MAX_ATTEMPTS: u32 = 3;

/// Whether webhook deliveries to `ip` are refused (SSRF / DNS rebinding
/// protection). Anything that is not a global unicast address is protected:
/// loopback, private, link-local (incl. the 169.254.169.254 cloud metadata
/// address), shared/CGNAT, benchmarking, documentation, reserved, multicast
/// and unspecified ranges. IPv6 addresses that embed an IPv4 address
/// (IPv4-mapped, IPv4-compatible, NAT64, 6to4) are judged by that address.
///
/// Applied at delivery time to every address the endpoint host resolves to.
fn is_protected_ip(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_protected_ipv4(v4),
        IpAddr::V6(v6) => is_protected_ipv6(v6),
    }
}

fn is_protected_ipv4(ip: &Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    ip.is_loopback() // 127.0.0.0/8
        || ip.is_private() // 10/8, 172.16/12, 192.168/16
        || ip.is_link_local() // 169.254/16, incl. 169.254.169.254 metadata
        || ip.is_multicast() // 224.0.0.0/4
        || ip.is_broadcast()
        || ip.is_documentation() // 192.0.2/24, 198.51.100/24, 203.0.113/24
        || a == 0 // 0.0.0.0/8 "this network", incl. unspecified
        || (a == 100 && (b & 0xc0) == 64) // 100.64.0.0/10 shared address space (CGNAT)
        || (a == 192 && b == 0 && c == 0) // 192.0.0.0/24 IETF protocol assignments
        || (a == 198 && (b & 0xfe) == 18) // 198.18.0.0/15 benchmarking
        || a >= 240 // 240.0.0.0/4 reserved
}

fn is_protected_ipv6(ip: &Ipv6Addr) -> bool {
    let seg = ip.segments();
    let o = ip.octets();

    // Forms that embed an IPv4 address are judged by the embedded address.
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_protected_ipv4(&v4); // ::ffff:0:0/96
    }
    if seg[..6] == [0; 6] {
        // ::/96 IPv4-compatible (this also covers :: and ::1)
        return is_protected_ipv4(&Ipv4Addr::new(o[12], o[13], o[14], o[15]));
    }
    if seg[0] == 0x64 && seg[1] == 0xff9b && seg[2..6] == [0; 4] {
        // 64:ff9b::/96 NAT64
        return is_protected_ipv4(&Ipv4Addr::new(o[12], o[13], o[14], o[15]));
    }
    if seg[0] == 0x64 && seg[1] == 0xff9b && seg[2] == 1 {
        // 64:ff9b:1::/48 local-use NAT64 (RFC 6052 /48 layout skips octet 8)
        return is_protected_ipv4(&Ipv4Addr::new(o[6], o[7], o[9], o[10]));
    }
    if seg[0] == 0x2002 {
        // 2002::/16 6to4
        return is_protected_ipv4(&Ipv4Addr::new(o[2], o[3], o[4], o[5]));
    }

    // Everything outside 2000::/3 is not global unicast: unspecified, loopback,
    // unique-local fc00::/7, link-local fe80::/10, site-local fec0::/10,
    // multicast ff00::/8, ...
    (seg[0] & 0xe000) != 0x2000 || (seg[0] == 0x2001 && seg[1] == 0x0db8) // 2001:db8::/32 documentation
}

/// Base backoff delay in seconds; doubled each retry.
const BASE_BACKOFF_SECS: u64 = 1;

/// Default delivery timeout per attempt.
const DISPATCH_TIMEOUT_SECS: u64 = 5;

/// Compute `sha256=<hex>` for the given body and secret.
pub fn sign_payload(secret: &str, body: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(body);
    format!("sha256={}", hex::encode(mac.finalize().into_bytes()))
}

/// Compute `sha256=<hex>` over `"{timestamp}.{body}"` (Issue #1951).
///
/// Receivers recompute this from the `X-Agora-Timestamp` header and the raw
/// body, and should reject timestamps that are too old.
pub fn sign_payload_v2(secret: &str, timestamp: i64, body: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(timestamp.to_string().as_bytes());
    mac.update(b".");
    mac.update(body);
    format!("sha256={}", hex::encode(mac.finalize().into_bytes()))
}

/// Resolve the owning organiser for an event (used by dispatch call sites).
pub async fn organizer_for_event(pool: &PgPool, event_id: Uuid) -> Option<Uuid> {
    sqlx::query_scalar::<_, Uuid>("SELECT organizer_id FROM events WHERE id = $1")
        .bind(event_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
}

/// Fetch the active endpoints subscribed to `event` for an organiser.
async fn endpoints_for(pool: &PgPool, organizer_id: Uuid, event: &str) -> Vec<WebhookEndpoint> {
    sqlx::query_as::<_, WebhookEndpoint>(
        r#"
        SELECT * FROM webhook_endpoints
        WHERE organizer_id = $1
          AND is_active = TRUE
          AND $2 = ANY(events)
        "#,
    )
    .bind(organizer_id)
    .bind(event)
    .fetch_all(pool)
    .await
    .unwrap_or_else(|e| {
        tracing::warn!(
            "webhook dispatch: failed to load endpoints for organizer {}: {:?}",
            organizer_id,
            e
        );
        Vec::new()
    })
}

async fn log_delivery(
    pool: &PgPool,
    endpoint_id: Uuid,
    event: &str,
    payload: &serde_json::Value,
    attempt: u32,
    status_code: Option<i32>,
    error: Option<&str>,
) {
    if let Err(e) = sqlx::query(
        r#"
        INSERT INTO webhook_delivery_logs
            (endpoint_id, event, payload, attempt, status_code, error, delivered_at)
        VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $5 IS NOT NULL THEN NOW() ELSE NULL END)
        "#,
    )
    .bind(endpoint_id)
    .bind(event)
    .bind(payload)
    .bind(attempt as i32)
    .bind(status_code)
    .bind(error)
    .execute(pool)
    .await
    {
        tracing::warn!("webhook dispatch: failed to write delivery log: {:?}", e);
    }
}

async fn record_delivery_failure(
    pool: &PgPool,
    endpoint_id: Uuid,
    event: &str,
    payload: &serde_json::Value,
    attempts: u32,
    last_status_code: Option<i32>,
    last_error: Option<&str>,
) {
    if let Err(e) = sqlx::query(
        r#"
        INSERT INTO webhook_delivery_failures
            (endpoint_id, event, payload, attempts, last_status_code, last_error, failed_at)
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
        "#,
    )
    .bind(endpoint_id)
    .bind(event)
    .bind(payload)
    .bind(attempts as i32)
    .bind(last_status_code)
    .bind(last_error)
    .execute(pool)
    .await
    {
        tracing::error!("webhook dispatch: failed to write to DLQ: {:?}", e);
    }
}

/// Resolves a webhook host to IP addresses. A trait so tests can stub DNS.
#[async_trait::async_trait]
pub trait HostResolver: Send + Sync {
    async fn resolve(&self, host: &str, port: u16) -> std::io::Result<Vec<IpAddr>>;
}

/// The real resolver: the system's DNS via tokio.
pub struct SystemResolver;

#[async_trait::async_trait]
impl HostResolver for SystemResolver {
    async fn resolve(&self, host: &str, port: u16) -> std::io::Result<Vec<IpAddr>> {
        Ok(tokio::net::lookup_host((host, port))
            .await?
            .map(|addr| addr.ip())
            .collect())
    }
}

/// A webhook URL whose host has been resolved and checked. The request must
/// connect to `addr`, so a second DNS lookup can never return something else.
#[derive(Debug)]
pub struct DeliveryTarget {
    url: Url,
    /// Domain to pin to `addr`; `None` when the URL already holds an IP literal.
    pinned_host: Option<String>,
    addr: SocketAddr,
}

/// Reason stored for a blocked delivery. Deliberately generic: failures are
/// readable through the API, so it must not reveal what the host resolved to.
/// The host and address go to the debug log only.
const BLOCKED_REASON: &str = "destination resolves to a disallowed address";

/// Reason stored when DNS gives no usable answer (details go to the debug log).
const RESOLVE_FAILED_REASON: &str = "could not resolve host";

/// Why a delivery target was not produced.
#[derive(Debug, PartialEq, Eq)]
pub enum TargetError {
    /// The host resolves to a protected address. Never contacted.
    Blocked(String),
    /// The URL was unusable or DNS failed. Worth retrying.
    Lookup(String),
}

/// Resolve `url_str`'s host and refuse it if ANY resolved address is protected.
pub async fn resolve_delivery_target(
    resolver: &dyn HostResolver,
    url_str: &str,
) -> Result<DeliveryTarget, TargetError> {
    let url = Url::parse(url_str).map_err(|_| TargetError::Lookup("invalid URL".to_string()))?;
    let port = url
        .port_or_known_default()
        .ok_or_else(|| TargetError::Lookup("URL has no port".to_string()))?;

    let (host, ips, pinned_host) = match url.host() {
        Some(Host::Ipv4(ip)) => (ip.to_string(), vec![IpAddr::V4(ip)], None),
        Some(Host::Ipv6(ip)) => (ip.to_string(), vec![IpAddr::V6(ip)], None),
        Some(Host::Domain(domain)) => {
            let ips = resolver.resolve(domain, port).await.map_err(|e| {
                tracing::debug!(host = %domain, error = %e, "webhook host lookup failed");
                TargetError::Lookup(RESOLVE_FAILED_REASON.to_string())
            })?;
            (domain.to_string(), ips, Some(domain.to_string()))
        }
        None => return Err(TargetError::Lookup("URL must contain a host".to_string())),
    };

    if let Some(ip) = ips.iter().find(|ip| is_protected_ip(ip)) {
        tracing::debug!(%host, %ip, "webhook delivery blocked: host resolves to a protected address");
        return Err(TargetError::Blocked(BLOCKED_REASON.to_string()));
    }
    let ip = ips.first().ok_or_else(|| {
        tracing::debug!(%host, "webhook host lookup returned no addresses");
        TargetError::Lookup(RESOLVE_FAILED_REASON.to_string())
    })?;

    Ok(DeliveryTarget {
        url,
        pinned_host,
        addr: SocketAddr::new(*ip, port),
    })
}

/// Result of one delivery attempt.
#[derive(Debug, PartialEq, Eq)]
pub enum DeliveryResult {
    /// The endpoint answered; `status` may still be non-2xx.
    Response { status: u16 },
    /// No response: connection error, DNS failure or timeout.
    Failed(String),
    /// Refused before connecting because the host resolves to a protected address.
    Blocked(String),
}

/// Build the signed POST for one attempt. `timestamp` is the Unix time of the
/// attempt; both signatures are sent, the original one unchanged.
fn signed_request(
    client: &reqwest::Client,
    url: &Url,
    secret: &str,
    event: &str,
    body: &[u8],
    timestamp: i64,
) -> reqwest::RequestBuilder {
    client
        .post(url.clone())
        .header("Content-Type", "application/json")
        .header("X-Agora-Signature", sign_payload(secret, body))
        .header("X-Agora-Timestamp", timestamp.to_string())
        .header(
            "X-Agora-Signature-V2",
            sign_payload_v2(secret, timestamp, body),
        )
        .header("X-Agora-Event", event)
        .body(body.to_vec())
}

/// POST to an already-checked target: connects to the checked address and
/// never follows redirects.
async fn send_to_target(
    target: &DeliveryTarget,
    secret: &str,
    event: &str,
    body: &[u8],
    timestamp: i64,
) -> DeliveryResult {
    // No proxy: an HTTP(S)_PROXY from the environment would connect somewhere
    // other than the address we checked.
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none());
    if let Some(host) = &target.pinned_host {
        builder = builder.resolve(host, target.addr);
    }
    let client = match builder.build() {
        Ok(client) => client,
        Err(e) => return DeliveryResult::Failed(e.to_string()),
    };
    match signed_request(&client, &target.url, secret, event, body, timestamp)
        .send()
        .await
    {
        Ok(response) => DeliveryResult::Response {
            status: response.status().as_u16(),
        },
        Err(e) => DeliveryResult::Failed(e.to_string()),
    }
}

/// One signed delivery attempt: resolve + check the host, then send. Shared by
/// the initial delivery and `retry_failed_delivery`.
pub async fn send_signed_webhook(
    resolver: &dyn HostResolver,
    url: &str,
    secret: &str,
    event: &str,
    body: &[u8],
) -> DeliveryResult {
    let attempt = async {
        match resolve_delivery_target(resolver, url).await {
            Ok(target) => {
                send_to_target(&target, secret, event, body, Utc::now().timestamp()).await
            }
            Err(TargetError::Blocked(reason)) => DeliveryResult::Blocked(reason),
            Err(TargetError::Lookup(reason)) => DeliveryResult::Failed(reason),
        }
    };
    tokio::time::timeout(
        std::time::Duration::from_secs(DISPATCH_TIMEOUT_SECS),
        attempt,
    )
    .await
    .unwrap_or_else(|_| DeliveryResult::Failed("delivery timed out".to_string()))
}

/// Deliver `payload` to one endpoint with retries and backoff.
async fn deliver_to_endpoint(
    resolver: &dyn HostResolver,
    pool: &PgPool,
    endpoint: &WebhookEndpoint,
    event: &str,
    payload: serde_json::Value,
) {
    // Bound the request body so huge payloads surface early rather than timing out.
    let body = serde_json::to_vec(&payload).unwrap_or_else(|_| b"{}".to_vec());

    let mut last_status: Option<i32> = None;
    let mut last_error: Option<String> = None;

    for attempt in 1..=MAX_ATTEMPTS {
        let outcome =
            send_signed_webhook(resolver, &endpoint.url, &endpoint.secret, event, &body).await;

        match outcome {
            DeliveryResult::Response { status } => {
                let status = status as i32;
                last_status = Some(status);
                log_delivery(
                    pool,
                    endpoint.id,
                    event,
                    &payload,
                    attempt,
                    Some(status),
                    None,
                )
                .await;

                // Only 2xx counts as delivered; redirects are not followed, so a
                // 3xx retries like any other non-2xx.
                if (200..300).contains(&status) {
                    tracing::info!(
                        endpoint_id = %endpoint.id,
                        event,
                        status,
                        attempt,
                        "Webhook delivered"
                    );
                    return;
                }
                last_error = Some(format!("HTTP status {status}"));
                tracing::warn!(
                    endpoint_id = %endpoint.id,
                    status,
                    attempt,
                    "Webhook returned non-2xx, will retry"
                );
            }
            DeliveryResult::Failed(err_str) => {
                last_status = None;
                last_error = Some(err_str.clone());
                log_delivery(
                    pool,
                    endpoint.id,
                    event,
                    &payload,
                    attempt,
                    None,
                    Some(&err_str),
                )
                .await;
                tracing::warn!(
                    endpoint_id = %endpoint.id,
                    attempt,
                    error = %err_str,
                    "Webhook request failed, will retry"
                );
            }
            DeliveryResult::Blocked(reason) => {
                // The host points at a protected address: never contacted, and
                // retrying cannot help. Record it as a failure with the reason
                // so it shows up in the failures list.
                log_delivery(
                    pool,
                    endpoint.id,
                    event,
                    &payload,
                    attempt,
                    None,
                    Some(&reason),
                )
                .await;
                tracing::warn!(
                    endpoint_id = %endpoint.id,
                    event,
                    reason = %reason,
                    "Webhook delivery blocked"
                );
                record_delivery_failure(
                    pool,
                    endpoint.id,
                    event,
                    &payload,
                    attempt,
                    None,
                    Some(&reason),
                )
                .await;
                return;
            }
        }

        if attempt < MAX_ATTEMPTS {
            let backoff = BASE_BACKOFF_SECS.saturating_mul(2u64.pow(attempt - 1));
            tokio::time::sleep(std::time::Duration::from_secs(backoff)).await;
        }
    }

    // All retries failed — record failure in Dead-Letter Queue (Issue #1626)
    tracing::error!(
        endpoint_id = %endpoint.id,
        event,
        attempts = MAX_ATTEMPTS,
        last_status = ?last_status,
        last_error = ?last_error,
        "Webhook delivery failed after max retries; moved to DLQ"
    );
    record_delivery_failure(
        pool,
        endpoint.id,
        event,
        &payload,
        MAX_ATTEMPTS,
        last_status,
        last_error.as_deref(),
    )
    .await;
}

/// Redeliver a failed webhook message from the dead-letter queue (Issue #1626).
pub async fn retry_failed_delivery(
    pool: &PgPool,
    failure_id: Uuid,
    organizer_id: Uuid,
) -> Result<WebhookDeliveryFailure, (StatusCode, String)> {
    let failure = sqlx::query_as::<_, WebhookDeliveryFailure>(
        r#"
        SELECT f.* FROM webhook_delivery_failures f
        JOIN webhook_endpoints e ON e.id = f.endpoint_id
        WHERE f.id = $1 AND e.organizer_id = $2
        "#,
    )
    .bind(failure_id)
    .bind(organizer_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            format!("Webhook failure record '{}' not found", failure_id),
        )
    })?;

    let endpoint = sqlx::query_as::<_, WebhookEndpoint>(
        "SELECT * FROM webhook_endpoints WHERE id = $1 AND organizer_id = $2",
    )
    .bind(failure.endpoint_id)
    .bind(organizer_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            format!(
                "Associated webhook endpoint '{}' not found",
                failure.endpoint_id
            ),
        )
    })?;

    let body = serde_json::to_vec(&failure.payload).unwrap_or_else(|_| b"{}".to_vec());

    let (is_success, status_code, error_msg) = match send_signed_webhook(
        &SystemResolver,
        &endpoint.url,
        &endpoint.secret,
        &failure.event,
        &body,
    )
    .await
    {
        DeliveryResult::Response { status } => {
            let status = status as i32;
            let success = (200..300).contains(&status);
            let err = if success {
                None
            } else {
                Some(format!("HTTP status {}", status))
            };
            (success, Some(status), err)
        }
        DeliveryResult::Failed(reason) | DeliveryResult::Blocked(reason) => {
            (false, None, Some(reason))
        }
    };

    let retry_status = if is_success { "delivered" } else { "failed" };

    let updated = sqlx::query_as::<_, WebhookDeliveryFailure>(
        r#"
        UPDATE webhook_delivery_failures
        SET retried_at = NOW(),
            retry_status = $1,
            last_status_code = COALESCE($2, last_status_code),
            last_error = $3
        WHERE id = $4
        RETURNING *
        "#,
    )
    .bind(retry_status)
    .bind(status_code)
    .bind(error_msg.as_deref())
    .bind(failure_id)
    .fetch_one(pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if is_success {
        Ok(updated)
    } else {
        Err((
            StatusCode::BAD_GATEWAY,
            format!(
                "Webhook retry delivery failed: {}",
                error_msg.unwrap_or_else(|| "unknown error".to_string())
            ),
        ))
    }
}

/// Enqueue delivery of `event` to every matching endpoint for an organiser.
///
/// Spawns a background task per event so callers never block on outbound HTTP;
/// delivery is retried (3 attempts, exponential backoff) entirely in the task.
/// Each attempt resolves and checks the endpoint host, connects to the checked
/// address and never follows redirects (see [`send_signed_webhook`]).
pub fn dispatch_webhooks(pool: PgPool, organizer_id: Uuid, event: &str, data: serde_json::Value) {
    let event = event.to_string();
    tokio::spawn(async move {
        let payload = serde_json::json!({
            "id": Uuid::new_v4(),
            "event": event,
            "timestamp": Utc::now().to_rfc3339(),
            "data": data,
        });

        let endpoints = endpoints_for(&pool, organizer_id, &event).await;
        if endpoints.is_empty() {
            tracing::debug!(
                organizer_id = %organizer_id,
                event,
                "No webhook endpoints subscribed"
            );
            return;
        }

        for endpoint in endpoints {
            deliver_to_endpoint(&SystemResolver, &pool, &endpoint, &event, payload.clone()).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const SECRET: &str = "whsec_test_secret";

    /// Tests that send real requests share this lock with the one that sets
    /// proxy environment variables, so the variables cannot leak into them.
    static ENV_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    /// Resolver that answers from a fixed table and never touches real DNS.
    struct StubResolver(HashMap<&'static str, Vec<IpAddr>>);

    impl StubResolver {
        fn new(entries: &[(&'static str, &[&str])]) -> Self {
            Self(
                entries
                    .iter()
                    .map(|(host, ips)| (*host, ips.iter().map(|ip| ip.parse().unwrap()).collect()))
                    .collect(),
            )
        }
    }

    #[async_trait::async_trait]
    impl HostResolver for StubResolver {
        async fn resolve(&self, host: &str, _port: u16) -> std::io::Result<Vec<IpAddr>> {
            self.0
                .get(host)
                .cloned()
                .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "no such host"))
        }
    }

    /// Independent recomputation of the V2 signature for the tests.
    fn expected_v2(secret: &str, timestamp: &str, body: &[u8]) -> String {
        let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(format!("{timestamp}.").as_bytes());
        mac.update(body);
        format!("sha256={}", hex::encode(mac.finalize().into_bytes()))
    }

    // ---- Issue #1950: DNS-resolved private addresses ----

    #[test]
    fn non_global_ipv4_ranges_are_blocked() {
        for ip in [
            "0.0.0.0",         // unspecified
            "0.1.2.3",         // 0.0.0.0/8
            "127.0.0.1",       // loopback
            "10.0.0.5",        // private
            "172.16.0.1",      // private
            "172.31.255.255",  // private
            "192.168.1.1",     // private
            "169.254.169.254", // link-local / cloud metadata
            "100.64.0.1",      // CGNAT 100.64.0.0/10
            "100.127.255.255", // CGNAT upper edge
            "100.100.100.200", // Alibaba metadata, inside CGNAT
            "192.0.0.8",       // 192.0.0.0/24
            "192.0.2.1",       // documentation
            "198.51.100.1",    // documentation
            "203.0.113.1",     // documentation
            "198.18.0.1",      // benchmarking 198.18.0.0/15
            "198.19.255.255",  // benchmarking upper edge
            "224.0.0.1",       // multicast
            "240.0.0.1",       // reserved 240.0.0.0/4
            "255.255.255.255", // broadcast
        ] {
            assert!(
                is_protected_ip(&ip.parse().unwrap()),
                "{ip} should be blocked"
            );
        }
    }

    #[test]
    fn non_global_ipv6_ranges_are_blocked() {
        for ip in [
            "::",               // unspecified
            "::1",              // loopback
            "::ffff:127.0.0.1", // IPv4-mapped loopback
            "::ffff:169.254.169.254",
            "::ffff:10.0.0.5",       // IPv4-mapped private
            "::10.0.0.1",            // IPv4-compatible private
            "64:ff9b::a00:1",        // NAT64 of 10.0.0.1
            "64:ff9b::7f00:1",       // NAT64 of 127.0.0.1
            "64:ff9b::a9fe:a9fe",    // NAT64 of 169.254.169.254
            "64:ff9b:1:a00:0:100::", // local-use NAT64 /48 of 10.0.0.1
            "2002:a00:1::",          // 6to4 of 10.0.0.1
            "2002:7f00:1::",         // 6to4 of 127.0.0.1
            "2002:a9fe:a9fe::1",     // 6to4 of 169.254.169.254
            "fc00::1",               // unique-local
            "fd00:ec2::254",         // AWS IPv6 metadata (unique-local)
            "fe80::1",               // link-local
            "febf::1",               // link-local upper edge
            "fec0::1",               // site-local
            "ff02::1",               // multicast
            "2001:db8::1",           // documentation
            "2001:db8:ffff::1",      // documentation
            "4000::1",               // outside 2000::/3, not global unicast
        ] {
            assert!(
                is_protected_ip(&ip.parse().unwrap()),
                "{ip} should be blocked"
            );
        }
    }

    #[test]
    fn global_addresses_are_allowed() {
        for ip in [
            "8.8.8.8",
            "93.184.216.34",
            "100.63.255.255", // just below CGNAT
            "100.128.0.0",    // just above CGNAT
            "172.32.0.1",     // just above 172.16.0.0/12
            "198.17.255.255", // just below benchmarking
            "198.20.0.0",     // just above benchmarking
            "1.1.1.1",
            "2606:4700:4700::1111",
            "2001:4860:4860::8888",
            "::ffff:8.8.8.8",   // IPv4-mapped public
            "64:ff9b::808:808", // NAT64 of 8.8.8.8
            "2002:808:808::1",  // 6to4 of 8.8.8.8
        ] {
            assert!(
                !is_protected_ip(&ip.parse().unwrap()),
                "{ip} should be allowed"
            );
        }
    }

    #[tokio::test]
    async fn hostname_resolving_to_private_address_is_blocked() {
        let resolver = StubResolver::new(&[
            ("loop.example.test", &["127.0.0.1"]),
            ("lan.example.test", &["10.0.0.5"]),
            ("meta.example.test", &["169.254.169.254"]),
            // A single protected address among public ones is enough to refuse.
            ("mixed.example.test", &["93.184.216.34", "192.168.0.10"]),
        ]);
        for host in ["loop", "lan", "meta", "mixed"] {
            let url = format!("https://{host}.example.test/hook");
            match resolve_delivery_target(&resolver, &url).await {
                Err(TargetError::Blocked(reason)) => {
                    assert_eq!(reason, BLOCKED_REASON);
                    // The stored reason must not leak the host or resolved address.
                    assert!(!reason.contains(host), "{reason}");
                    assert!(!reason.chars().any(|c| c.is_ascii_digit()), "{reason}");
                }
                other => panic!("{url} should be blocked, got {other:?}"),
            }
        }
    }

    #[tokio::test]
    async fn ip_literal_to_private_address_is_blocked_without_dns() {
        let resolver = StubResolver::new(&[]);
        assert!(matches!(
            resolve_delivery_target(&resolver, "https://10.1.2.3/hook").await,
            Err(TargetError::Blocked(_))
        ));
        assert!(matches!(
            resolve_delivery_target(&resolver, "https://[::1]/hook").await,
            Err(TargetError::Blocked(_))
        ));
    }

    #[tokio::test]
    async fn hostname_resolving_to_public_address_is_allowed_and_pinned() {
        let resolver = StubResolver::new(&[("hooks.example.test", &["93.184.216.34"])]);
        let target = resolve_delivery_target(&resolver, "https://hooks.example.test/hook")
            .await
            .expect("public host should be allowed");
        assert_eq!(
            target.addr,
            "93.184.216.34:443".parse::<SocketAddr>().unwrap()
        );
        assert_eq!(target.pinned_host.as_deref(), Some("hooks.example.test"));
    }

    #[tokio::test]
    async fn dns_failure_is_a_retryable_lookup_error() {
        let resolver = StubResolver::new(&[]);
        // The stored reason is generic: the resolver's own error text stays out.
        assert_eq!(
            resolve_delivery_target(&resolver, "https://gone.example.test/hook")
                .await
                .unwrap_err(),
            TargetError::Lookup(RESOLVE_FAILED_REASON.to_string())
        );
    }

    /// Minimal HTTP server: answers every request with `response` and records
    /// the raw requests it receives.
    async fn recording_server(response: &'static str) -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = requests.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    return;
                };
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                loop {
                    let n = stream.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&buf).to_string();
                    if let Some((head, body)) = text.split_once("\r\n\r\n") {
                        let len = head
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                            })
                            .unwrap_or(0);
                        if body.len() >= len {
                            break;
                        }
                    }
                }
                seen.lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&buf).to_string());
                let _ = stream.write_all(response.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });
        (port, requests)
    }

    fn header_value(request: &str, name: &str) -> Option<String> {
        request.lines().find_map(|line| {
            let (key, value) = line.split_once(':')?;
            key.eq_ignore_ascii_case(name)
                .then(|| value.trim().to_string())
        })
    }

    #[tokio::test]
    async fn blocked_hostname_is_never_contacted() {
        let (port, requests) =
            recording_server("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n").await;
        // The stub says the name lives at 127.0.0.1, where our server is listening.
        let resolver = StubResolver::new(&[("internal.example.test", &["127.0.0.1"])]);

        let result = send_signed_webhook(
            &resolver,
            &format!("http://internal.example.test:{port}/hook"),
            SECRET,
            "EventCreated",
            b"{}",
        )
        .await;

        match result {
            DeliveryResult::Blocked(reason) => {
                assert_eq!(reason, BLOCKED_REASON);
                assert!(!reason.contains("internal.example.test"), "{reason}");
                assert!(!reason.contains("127.0.0.1"), "{reason}");
            }
            other => panic!("expected Blocked, got {other:?}"),
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        assert!(
            requests.lock().unwrap().is_empty(),
            "blocked host was contacted"
        );
    }

    #[tokio::test]
    async fn delivery_connects_to_the_checked_address_and_does_not_follow_redirects() {
        let _guard = ENV_LOCK.lock().await;
        let (port, requests) = recording_server(
            "HTTP/1.1 302 Found\r\nlocation: http://127.0.0.1:1/elsewhere\r\ncontent-length: 0\r\n\r\n",
        )
        .await;
        // "pinned.example.test" does not resolve in real DNS: the request can only
        // arrive if the connection is pinned to the checked address.
        let target = DeliveryTarget {
            url: Url::parse(&format!("http://pinned.example.test:{port}/hook")).unwrap(),
            pinned_host: Some("pinned.example.test".to_string()),
            addr: SocketAddr::new("127.0.0.1".parse().unwrap(), port),
        };

        let result =
            send_to_target(&target, SECRET, "EventCreated", b"{\"a\":1}", 1_700_000_000).await;

        assert_eq!(result, DeliveryResult::Response { status: 302 });
        assert_eq!(
            requests.lock().unwrap().len(),
            1,
            "redirect must not be followed"
        );
    }

    #[tokio::test]
    async fn delivery_ignores_proxy_environment_variables() {
        let _guard = ENV_LOCK.lock().await;
        let ok = "HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n";
        let (proxy_port, proxy_requests) = recording_server(ok).await;
        let (port, requests) = recording_server(ok).await;
        let proxy = format!("http://127.0.0.1:{proxy_port}");
        let target = DeliveryTarget {
            url: Url::parse(&format!("http://pinned.example.test:{port}/hook")).unwrap(),
            pinned_host: Some("pinned.example.test".to_string()),
            addr: SocketAddr::new("127.0.0.1".parse().unwrap(), port),
        };

        let result = temp_env::async_with_vars(
            [
                ("HTTP_PROXY", Some(proxy.as_str())),
                ("http_proxy", Some(proxy.as_str())),
                ("NO_PROXY", None),
                ("no_proxy", None),
            ],
            send_to_target(&target, SECRET, "EventCreated", b"{}", 1_700_000_000),
        )
        .await;

        assert_eq!(result, DeliveryResult::Response { status: 200 });
        assert_eq!(requests.lock().unwrap().len(), 1, "pinned address not used");
        assert!(
            proxy_requests.lock().unwrap().is_empty(),
            "went through the proxy"
        );
    }

    // ---- Issue #1951: signed timestamp ----

    #[test]
    fn v2_signature_signs_timestamp_dot_body() {
        let body = br#"{"event":"EventCreated"}"#;
        let v2 = sign_payload_v2(SECRET, 1_700_000_000, body);
        assert_eq!(v2, expected_v2(SECRET, "1700000000", body));
        // Different from the body-only signature, and bound to the timestamp.
        assert_ne!(v2, sign_payload(SECRET, body));
        assert_ne!(v2, sign_payload_v2(SECRET, 1_700_000_001, body));
    }

    #[test]
    fn signed_request_carries_timestamp_v2_and_unchanged_v1_headers() {
        let body = br#"{"id":"1","event":"Ping"}"#;
        let url = Url::parse("https://hooks.example.test/hook").unwrap();
        let request = signed_request(
            &reqwest::Client::new(),
            &url,
            SECRET,
            "Ping",
            body,
            1_700_000_123,
        )
        .build()
        .unwrap();
        let headers = request.headers();

        let timestamp = headers["x-agora-timestamp"].to_str().unwrap();
        assert_eq!(timestamp, "1700000123");
        // Old header is unchanged: HMAC over the body alone.
        assert_eq!(
            headers["x-agora-signature"].to_str().unwrap(),
            sign_payload(SECRET, body)
        );
        // New header recomputed from the timestamp header and the body.
        assert_eq!(
            headers["x-agora-signature-v2"].to_str().unwrap(),
            expected_v2(SECRET, timestamp, body)
        );
        assert_eq!(headers["x-agora-event"].to_str().unwrap(), "Ping");
    }

    #[tokio::test]
    async fn delivered_request_verifies_with_v2_signature_on_the_wire() {
        let _guard = ENV_LOCK.lock().await;
        let (port, requests) =
            recording_server("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n").await;
        let target = DeliveryTarget {
            url: Url::parse(&format!("http://127.0.0.1:{port}/hook")).unwrap(),
            pinned_host: None,
            addr: SocketAddr::new("127.0.0.1".parse().unwrap(), port),
        };
        let body = br#"{"id":"abc","event":"EventCreated","data":{}}"#;

        let result = send_to_target(
            &target,
            SECRET,
            "EventCreated",
            body,
            Utc::now().timestamp(),
        )
        .await;
        assert_eq!(result, DeliveryResult::Response { status: 200 });

        let requests = requests.lock().unwrap();
        let request = requests.first().expect("server received the delivery");
        let timestamp = header_value(request, "x-agora-timestamp").expect("timestamp header");
        let received_body = request.split_once("\r\n\r\n").unwrap().1.as_bytes();
        assert_eq!(received_body, body);
        assert_eq!(
            header_value(request, "x-agora-signature-v2").expect("v2 header"),
            expected_v2(SECRET, &timestamp, received_body)
        );
        assert_eq!(
            header_value(request, "x-agora-signature").expect("v1 header"),
            sign_payload(SECRET, received_body)
        );
    }
}
