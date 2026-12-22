//! # Webhook Management Handlers (Issue #1339)
//!
//! `POST /api/v1/webhooks` — register a new endpoint (max 5 per organiser).
//! `GET  /api/v1/webhooks` — list the authenticated organiser's endpoints.
//! `DELETE /api/v1/webhooks/:id` — deactivate (soft delete) an endpoint.
//! `POST /api/v1/webhooks/:id/rotate-secret` — replace an endpoint's signing secret.

use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::handlers::auth::extract_auth;
use crate::models::webhook::{
    validate_create_webhook, validate_webhook_secret, CreateWebhookRequest, WebhookEndpoint,
    MAX_WEBHOOK_ENDPOINTS_PER_ORGANIZER,
};
use crate::utils::error::AppError;
use crate::utils::response::success;

/// Raw byte length of a server-generated webhook secret.
const GENERATED_SECRET_BYTES: usize = 32;

/// Application state for webhook handlers.
#[derive(Clone)]
pub struct WebhookState {
    pub pool: PgPool,
}

async fn authenticated_organizer_id(pool: &PgPool, headers: &HeaderMap) -> Result<Uuid, Response> {
    let wallet_address = match crate::handlers::auth::extract_auth(headers) {
        Ok(wallet_address) => wallet_address,
        Err(error) => return Err(error.into_response()),
    };

    match sqlx::query_scalar::<_, Uuid>("SELECT id FROM organizers WHERE wallet_address = $1")
        .bind(wallet_address)
        .fetch_optional(pool)
        .await
    {
        Ok(Some(organizer_id)) => Ok(organizer_id),
        Ok(None) => Err(AppError::NotFound("Organizer not found".to_string()).into_response()),
        Err(error) => Err(AppError::DatabaseError(error).into_response()),
    }
}

/// Query parameters for `GET /api/v1/webhooks`.
#[derive(Debug, Deserialize, Default, IntoParams, ToSchema)]
pub struct ListWebhooksParams {}

/// Response envelope for a newly created webhook endpoint.
#[derive(Debug, Serialize, ToSchema)]
pub struct CreateWebhookResponse {
    /// Registered webhook endpoint (secret not included in this field).
    pub endpoint: WebhookEndpointView,
    /// Secret for signing webhook deliveries. **This value cannot be retrieved later.**
    pub secret: String,
    /// Registered endpoints remaining for this organiser.
    pub remaining_slots: usize,
}

/// Result of sending a test event to a webhook endpoint.
#[derive(Debug, Serialize, ToSchema)]
pub struct TestWebhookResponse {
    pub endpoint_id: Uuid,
    pub url: String,
    pub event: String,
    pub status_code: Option<u16>,
    pub latency_ms: u64,
    pub success: bool,
    pub error: Option<String>,
}

/// Create a webhook endpoint for an organiser.
///
/// # Endpoint
/// POST `/api/v1/webhooks`
#[utoipa::path(
    post,
    path = "/webhooks",
    request_body = CreateWebhookRequest,
    responses(
        (status = 200, description = "Webhook endpoint created", body = CreateWebhookResponse),
        (status = 400, description = "Invalid webhook configuration"),
    ),
    tag = "Webhooks"
)]
pub async fn create_webhook(
    State(state): State<WebhookState>,
    headers: HeaderMap,
    axum::extract::Json(payload): axum::extract::Json<CreateWebhookRequest>,
) -> Response {
    let organizer_id = match authenticated_organizer_id(&state.pool, &headers).await {
        Ok(organizer_id) => organizer_id,
        Err(response) => return response,
    };

    let events = match validate_create_webhook(&payload) {
        Ok(events) => events,
        Err(message) => return AppError::ValidationError(message).into_response(),
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(e) => return AppError::DatabaseError(e).into_response(),
    };

    // Guarded INSERT enforces the 5-endpoint cap atomically even when several
    // requests race for the same organiser.
    let endpoint = match sqlx::query_as::<_, WebhookEndpoint>(
        r#"
        INSERT INTO webhook_endpoints (organizer_id, url, secret, events, is_active)
        SELECT $1, $2, $3, $4, TRUE
        WHERE (SELECT COUNT(*) FROM webhook_endpoints WHERE organizer_id = $1 AND is_active = TRUE) < $5
        RETURNING *
        "#,
    )
    .bind(organizer_id)
    .bind(payload.url.trim())
    .bind(payload.secret.trim())
    .bind(&events)
    .bind(MAX_WEBHOOK_ENDPOINTS_PER_ORGANIZER as i64)
    .fetch_optional(&mut *tx)
    .await
    {
        Ok(Some(endpoint)) => endpoint,
        Ok(None) => {
            let _ = tx.rollback().await;
            return AppError::ValidationError(format!(
                "an organiser may register at most {MAX_WEBHOOK_ENDPOINTS_PER_ORGANIZER} webhook endpoints"
            ))
            .into_response();
        }
        Err(e) => {
            let _ = tx.rollback().await;
            return AppError::DatabaseError(e).into_response();
        }
    };

    let remaining = match sqlx::query_scalar::<_, i64>(
        "SELECT MAX(0, $1::bigint - COUNT(*)) FROM webhook_endpoints WHERE organizer_id = $2 AND is_active = TRUE",
    )
    .bind(MAX_WEBHOOK_ENDPOINTS_PER_ORGANIZER as i64)
    .bind(organizer_id)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(remaining) => remaining as usize,
        Err(e) => {
            let _ = tx.rollback().await;
            return AppError::DatabaseError(e).into_response();
        }
    };

    if let Err(e) = tx.commit().await {
        return AppError::DatabaseError(e).into_response();
    }

    success(
        CreateWebhookResponse {
            endpoint: WebhookEndpointView {
                id: endpoint.id,
                organizer_id: endpoint.organizer_id,
                url: endpoint.url,
                events: endpoint.events.clone(),
                is_active: endpoint.is_active,
                created_at: endpoint.created_at,
                updated_at: endpoint.updated_at,
            },
            secret: endpoint.secret,
            remaining_slots: remaining,
        },
        "Webhook endpoint created",
    )
    .into_response()
}

/// List an organiser's webhook endpoints.
///
/// # Endpoint
/// GET `/api/v1/webhooks`
#[utoipa::path(
    get,
    path = "/webhooks",
    params(ListWebhooksParams),
    responses(
        (status = 200, description = "Organizer webhook endpoints", body = Vec<WebhookEndpointView>),
        (status = 401, description = "Authentication required"),
    ),
    tag = "Webhooks"
)]
pub async fn list_webhooks(State(state): State<WebhookState>, headers: HeaderMap) -> Response {
    let organizer_id = match authenticated_organizer_id(&state.pool, &headers).await {
        Ok(organizer_id) => organizer_id,
        Err(response) => return response,
    };

    match sqlx::query_as::<_, WebhookEndpointView>(
        "SELECT * FROM webhook_endpoints WHERE organizer_id = $1 ORDER BY created_at DESC",
    )
    .bind(organizer_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(endpoints) => success(endpoints, "Webhook endpoints retrieved").into_response(),
        Err(e) => AppError::DatabaseError(e).into_response(),
    }
}

/// Deactivate a webhook endpoint (soft delete).
///
/// # Endpoint
/// DELETE `/api/v1/webhooks/:id`
#[utoipa::path(
    delete,
    path = "/webhooks/{endpoint_id}",
    params(("endpoint_id" = Uuid, Path, description = "Webhook endpoint identifier")),
    responses(
        (status = 200, description = "Webhook endpoint deactivated"),
        (status = 404, description = "Webhook endpoint not found"),
    ),
    tag = "Webhooks"
)]
pub async fn delete_webhook(
    State(state): State<WebhookState>,
    Path(endpoint_id): Path<Uuid>,
    headers: HeaderMap,
) -> Response {
    let organizer_id = match authenticated_organizer_id(&state.pool, &headers).await {
        Ok(organizer_id) => organizer_id,
        Err(response) => return response,
    };

    match sqlx::query(
        "UPDATE webhook_endpoints SET is_active = FALSE WHERE id = $1 AND organizer_id = $2",
    )
    .bind(endpoint_id)
    .bind(organizer_id)
    .execute(&state.pool)
    .await
    {
        Ok(result) => {
            if result.rows_affected() == 0 {
                return AppError::NotFound(format!("Webhook endpoint '{}' not found", endpoint_id))
                    .into_response();
            }
            success((), "Webhook endpoint deactivated").into_response()
        }
        Err(e) => AppError::DatabaseError(e).into_response(),
    }
}

/// Optional body for `POST /api/v1/webhooks/:id/rotate-secret`.
#[derive(Debug, Default, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RotateWebhookSecretRequest {
    /// Custom replacement secret. When omitted, the server generates a random
    /// 32-byte secret (hex encoded).
    pub secret: Option<String>,
}

/// Response for a secret rotation. This is the only response that ever
/// carries a webhook secret.
#[derive(Debug, Serialize, ToSchema)]
pub struct RotateWebhookSecretResponse {
    pub endpoint_id: Uuid,
    /// The new signing secret. Store it now — it is not retrievable later.
    pub secret: String,
    pub rotated_at: DateTime<Utc>,
}

/// Generates a cryptographically random 32-byte secret, hex encoded.
fn generate_webhook_secret() -> String {
    let mut bytes = [0u8; GENERATED_SECRET_BYTES];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Parses the optional rotation body and resolves the secret to store.
///
/// An empty body (or `{}`) means "generate one for me"; a custom secret goes
/// through the same validation as `create_webhook`.
fn resolve_rotated_secret(body: &[u8]) -> Result<String, AppError> {
    let request = if body.iter().all(u8::is_ascii_whitespace) {
        RotateWebhookSecretRequest::default()
    } else {
        serde_json::from_slice::<RotateWebhookSecretRequest>(body)
            .map_err(|e| AppError::ValidationError(format!("Invalid request body: {e}")))?
    };

    match request.secret {
        Some(secret) => {
            validate_webhook_secret(&secret).map_err(AppError::ValidationError)?;
            Ok(secret.trim().to_string())
        }
        None => Ok(generate_webhook_secret()),
    }
}

/// Rotate an endpoint's signing secret.
///
/// The caller must own the endpoint — either the organiser id itself (API key
/// auth) or the organiser's linked wallet (JWT). Endpoints that do not exist,
/// are deactivated, or belong to someone else all return `404` so endpoint ids
/// cannot be probed. Deliveries load the endpoint row at dispatch time, so the
/// next delivery is signed with the new secret.
///
/// # Endpoint
/// POST `/api/v1/webhooks/:id/rotate-secret`
pub async fn rotate_webhook_secret(
    State(state): State<WebhookState>,
    headers: HeaderMap,
    Path(endpoint_id): Path<Uuid>,
    body: Bytes,
) -> Response {
    let caller = match extract_auth(&headers) {
        Ok(c) => c,
        Err(e) => return e.into_response(),
    };

    let secret = match resolve_rotated_secret(&body) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };

    match sqlx::query_scalar::<_, DateTime<Utc>>(
        r#"
        UPDATE webhook_endpoints w
        SET secret = $1
        FROM organizers o
        WHERE w.id = $2
          AND w.is_active = TRUE
          AND o.id = w.organizer_id
          AND (o.id::text = $3 OR o.wallet_address = $3)
        RETURNING w.updated_at
        "#,
    )
    .bind(&secret)
    .bind(endpoint_id)
    .bind(&caller)
    .fetch_optional(&state.pool)
    .await
    {
        Ok(Some(rotated_at)) => {
            // Never log the secret itself.
            tracing::info!(%endpoint_id, "Webhook endpoint secret rotated");
            success(
                RotateWebhookSecretResponse {
                    endpoint_id,
                    secret,
                    rotated_at,
                },
                "Webhook secret rotated",
            )
            .into_response()
        }
        Ok(None) => AppError::NotFound(format!("Webhook endpoint '{}' not found", endpoint_id))
            .into_response(),
        Err(e) => AppError::DatabaseError(e).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotation_generates_a_32_byte_hex_secret_when_body_is_empty() {
        let secret = resolve_rotated_secret(b"").unwrap();
        assert_eq!(secret.len(), GENERATED_SECRET_BYTES * 2);
        assert_eq!(hex::decode(&secret).unwrap().len(), GENERATED_SECRET_BYTES);

        let from_empty_object = resolve_rotated_secret(b"{}").unwrap();
        assert_ne!(secret, from_empty_object, "generated secrets must not repeat");
    }

    #[test]
    fn rotation_accepts_a_valid_custom_secret() {
        let secret = resolve_rotated_secret(br#"{"secret":"  my-new-secret  "}"#).unwrap();
        assert_eq!(secret, "my-new-secret");
    }

    #[test]
    fn rotation_rejects_invalid_custom_secrets() {
        assert!(resolve_rotated_secret(br#"{"secret":"   "}"#).is_err());
        let too_long = format!(
            r#"{{"secret":"{}"}}"#,
            "a".repeat(crate::models::webhook::MAX_WEBHOOK_SECRET_LEN + 1)
        );
        assert!(resolve_rotated_secret(too_long.as_bytes()).is_err());
        assert!(resolve_rotated_secret(b"not json").is_err());
        assert!(resolve_rotated_secret(br#"{"secret":"x","extra":1}"#).is_err());
    }

    #[test]
    fn endpoint_serialisation_never_includes_the_secret() {
        let endpoint = WebhookEndpoint {
            id: Uuid::new_v4(),
            organizer_id: Uuid::new_v4(),
            url: "https://example.com/hook".to_string(),
            secret: "top-secret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
            is_active: true,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        };
        let json = serde_json::to_string(&endpoint).unwrap();
        assert!(!json.contains("top-secret"));
        assert!(!json.contains("\"secret\""));
    }

    #[test]
    fn validation_rejects_non_https_url() {
        let req = CreateWebhookRequest {
            url: "http://insecure.example.com/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["PaymentProcessed".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_rejects_unknown_event() {
        let req = CreateWebhookRequest {
            url: "https://example.com/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec!["RefundInitiated".to_string()],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn validation_deduplicates_and_normalises_events() {
        let req = CreateWebhookRequest {
            url: "https://example.com/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec![
                "PaymentProcessed".to_string(),
                "PaymentProcessed".to_string(),
                "EventCreated".to_string(),
            ],
        };
        let events = validate_create_webhook(&req).unwrap();
        assert_eq!(events, vec!["PaymentProcessed", "EventCreated"]);
    }

    #[test]
    fn validation_rejects_empty_events() {
        let req = CreateWebhookRequest {
            url: "https://example.com/hook".to_string(),
            secret: "s3cret".to_string(),
            events: vec![],
        };
        assert!(validate_create_webhook(&req).is_err());
    }

    #[test]
    fn test_webhook_response_serialization() {
        let resp = TestWebhookResponse {
            endpoint_id: Uuid::nil(),
            url: "https://example.com/webhook".to_string(),
            event: "Ping".to_string(),
            status_code: Some(200),
            latency_ms: 45,
            success: true,
            error: None,
        };
        let json = serde_json::to_value(&resp).expect("serializes");
        assert_eq!(json["event"], "Ping");
        assert_eq!(json["status_code"], 200);
        assert_eq!(json["latency_ms"], 45);
        assert_eq!(json["success"], true);
    }

    #[test]
    fn list_webhooks_response_has_no_secret() {
        let view = WebhookEndpointView {
            id: Uuid::new_v4(),
            organizer_id: Uuid::new_v4(),
            url: "https://example.com/hook".to_string(),
            events: vec!["PaymentProcessed".to_string()],
            is_active: true,
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
        };
        let json = serde_json::to_value(&view).expect("serializes");
        assert!(!json.object().unwrap().contains_key("secret"));
    }

    #[test]
    fn create_webhook_response_includes_secret() {
        let secret = "whsec_test123";
        let resp = CreateWebhookResponse {
            endpoint: WebhookEndpointView {
                id: Uuid::new_v4(),
                organizer_id: Uuid::new_v4(),
                url: "https://example.com/hook".to_string(),
                events: vec!["PaymentProcessed".to_string()],
                is_active: true,
                created_at: chrono::Utc::now(),
                updated_at: chrono::Utc::now(),
            },
            secret: secret.to_string(),
            remaining_slots: 4,
        };
        let json = serde_json::to_value(&resp).expect("serializes");
        assert_eq!(json["secret"], secret);
    }
}
