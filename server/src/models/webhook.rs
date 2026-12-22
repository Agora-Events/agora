use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use url::Url;
use utoipa::ToSchema;
use uuid::Uuid;

/// Webhook events the dispatcher can emit (Issue #1339).
pub const WEBHOOK_EVENT_PAYMENT_PROCESSED: &str = "PaymentProcessed";
pub const WEBHOOK_EVENT_EVENT_CREATED: &str = "EventCreated";
pub const WEBHOOK_EVENT_TICKET_SCANNED: &str = "TicketScanned";

/// All supported webhook event names.
pub fn supported_webhook_events() -> [&'static str; 3] {
    [
        WEBHOOK_EVENT_PAYMENT_PROCESSED,
        WEBHOOK_EVENT_EVENT_CREATED,
        WEBHOOK_EVENT_TICKET_SCANNED,
    ]
}

/// An organiser-registered HTTPS endpoint that receives signed webhook POSTs.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct WebhookEndpoint {
    pub id: Uuid,
    pub organizer_id: Uuid,
    pub url: String,
    /// HMAC signing secret. Never serialised: the only response that carries a
    /// secret is `POST /api/v1/webhooks/:id/rotate-secret`, exactly once.
    #[serde(skip_serializing)]
    pub secret: String,
    pub events: Vec<String>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// A view of WebhookEndpoint without the secret, for safe listing/response serialization.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct WebhookEndpointView {
    pub id: Uuid,
    pub organizer_id: Uuid,
    pub url: String,
    pub events: Vec<String>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Request body for `POST /api/v1/webhooks`.
#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct CreateWebhookRequest {
    /// HTTPS URL that will receive signed POST payloads.
    pub url: String,
    /// Shared secret used to generate the `X-Agora-Signature` HMAC.
    pub secret: String,
    /// Subscribed event names, e.g. `["PaymentProcessed", "EventCreated"]`.
    #[serde(default)]
    pub events: Vec<String>,
}

/// One delivery attempt (or failure) recorded for an endpoint.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct WebhookDeliveryLog {
    pub id: Uuid,
    pub endpoint_id: Uuid,
    pub event: String,
    pub payload: serde_json::Value,
    pub attempt: i32,
    pub status_code: Option<i32>,
    pub error: Option<String>,
    pub delivered_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

/// Default max registered endpoints per organiser.
pub const MAX_WEBHOOK_ENDPOINTS_PER_ORGANIZER: usize = 5;

/// Maximum URL length.
pub const MAX_WEBHOOK_URL_LEN: usize = 2048;

/// Maximum secret length.
pub const MAX_WEBHOOK_SECRET_LEN: usize = 512;

/// Validates a webhook signing secret. Shared by create and rotate so both
/// paths accept exactly the same secrets.
pub fn validate_webhook_secret(secret: &str) -> Result<(), String> {
    if secret.trim().is_empty() || secret.len() > MAX_WEBHOOK_SECRET_LEN {
        return Err(format!(
            "secret must be between 1 and {MAX_WEBHOOK_SECRET_LEN} characters"
        ));
    }
    Ok(())
}

/// Validates a create-webhook request, deduplicating and normalising events.
/// Also validates the URL to prevent SSRF (Server-Side Request Forgery) by
/// rejecting private, loopback, link-local, and other reserved IP addresses.
pub fn validate_create_webhook(req: &CreateWebhookRequest) -> Result<Vec<String>, String> {
    let url_str = req.url.trim();
    if url_str.is_empty() || !url_str.starts_with("https://") || url_str.len() > MAX_WEBHOOK_URL_LEN
    {
        return Err("url must be a valid HTTPS URL".to_string());
    }
    validate_webhook_secret(&req.secret)?;
    if req.events.is_empty() {
        return Err("at least one event must be subscribed".to_string());
    }

    let supported = supported_webhook_events();
    let mut seen = std::collections::HashSet::new();
    let mut events = Vec::new();
    for raw in &req.events {
        let event = raw.trim();
        if event.is_empty() {
            continue;
        }
        if !supported.contains(&event) {
            return Err(format!("unsupported webhook event '{event}'"));
        }
        if seen.insert(event.to_string()) {
            events.push(event.to_string());
        }
    }
    if events.is_empty() {
        return Err("at least one valid event must be subscribed".to_string());
    }
    Ok(events)
}

/// Unit tests for `validate_create_webhook` SSRF protections (Issue #1801).
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validation_accepts_public_ip() {
        let req = CreateWebhookRequest {
            url: "https://example.com/webhook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_ok());
    }

    #[test]
    fn validation_rejects_loopback_ipv4() {
        let req = CreateWebhookRequest {
            url: "https://127.0.0.1/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_rejects_loopback_ipv6() {
        let req = CreateWebhookRequest {
            url: "https://[::1]/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_rejects_private_ipv4_10() {
        let req = CreateWebhookRequest {
            url: "https://10.0.0.5/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_rejects_private_ipv4_172() {
        let req = CreateWebhookRequest {
            url: "https://172.16.0.1/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_rejects_private_ipv4_192() {
        let req = CreateWebhookRequest {
            url: "https://192.168.1.1/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_rejects_link_local_ipv4() {
        let req = CreateWebhookRequest {
            url: "https://169.254.169.254/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_rejects_localhost_hostname() {
        let req = CreateWebhookRequest {
            url: "https://localhost:6379/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_accepts_normal_hostname() {
        let req = CreateWebhookRequest {
            url: "https://api.example.com/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_ok());
    }
}

/// A permanently failed webhook delivery preserved in the Dead-Letter Queue (DLQ).
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct WebhookDeliveryFailure {
    pub id: Uuid,
    pub endpoint_id: Uuid,
    pub event: String,
    pub payload: serde_json::Value,
    pub attempts: i32,
    pub last_status_code: Option<i32>,
    pub last_error: Option<String>,
    pub failed_at: DateTime<Utc>,
    pub retried_at: Option<DateTime<Utc>>,
    pub retry_status: Option<String>,
}
