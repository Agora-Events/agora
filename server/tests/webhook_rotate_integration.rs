//! # Webhook Secret Rotation Integration Tests
//!
//! Exercises `POST /api/v1/webhooks/:id/rotate-secret` against a real
//! PostgreSQL database: success, wrong owner (`404`), and an invalid custom
//! secret (`400`).
//!
//! ## Running
//! ```bash
//! cargo test --test webhook_rotate_integration
//! ```
//!
//! `DATABASE_URL` must point at a migrated database; the tests skip otherwise.
//! Callers are identified through the trusted `x-api-key-organizer` header,
//! which `extract_auth` accepts and which the production API-key middleware
//! strips from client requests.

mod common;

use axum::{
    body::Body,
    http::{Request, StatusCode},
    routing::post,
    Router,
};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

use agora_server::handlers::webhooks::{rotate_webhook_secret, WebhookState};

fn webhook_router(pool: PgPool) -> Router {
    Router::new()
        .route("/webhooks/:id/rotate-secret", post(rotate_webhook_secret))
        .with_state(WebhookState { pool })
}

async fn rotate(pool: &PgPool, caller: Uuid, endpoint_id: Uuid, body: &str) -> (StatusCode, Value) {
    let req = Request::builder()
        .method("POST")
        .uri(format!("/webhooks/{endpoint_id}/rotate-secret"))
        .header("content-type", "application/json")
        .header("x-api-key-organizer", caller.to_string())
        .body(Body::from(body.to_string()))
        .unwrap();

    let response = webhook_router(pool.clone()).oneshot(req).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

async fn seed_endpoint(pool: &PgPool, organizer_id: Uuid) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO webhook_endpoints (organizer_id, url, secret, events)
         VALUES ($1, 'https://example.com/hook', 'original-secret', ARRAY['PaymentProcessed'])
         RETURNING id",
    )
    .bind(organizer_id)
    .fetch_one(pool)
    .await
    .expect("seed webhook endpoint")
}

async fn stored_secret(pool: &PgPool, endpoint_id: Uuid) -> String {
    sqlx::query_scalar("SELECT secret FROM webhook_endpoints WHERE id = $1")
        .bind(endpoint_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn owner_can_rotate_with_generated_and_custom_secrets() {
    let Some(pool) = common::test_pool("owner_can_rotate_with_generated_and_custom_secrets").await
    else {
        return;
    };
    let (organizer_id, _) = common::seed_organizer_and_event(&pool, "webhook-rotate-ok").await;
    let endpoint_id = seed_endpoint(&pool, organizer_id).await;

    // No body: server generates a 32-byte hex secret.
    let (status, body) = rotate(&pool, organizer_id, endpoint_id, "").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let generated = body["data"]["secret"].as_str().unwrap().to_string();
    assert_eq!(hex::decode(&generated).unwrap().len(), 32);
    assert_eq!(stored_secret(&pool, endpoint_id).await, generated);

    // Custom secret.
    let (status, body) = rotate(
        &pool,
        organizer_id,
        endpoint_id,
        r#"{"secret":"custom-rotated-secret"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["secret"], "custom-rotated-secret");
    assert_eq!(stored_secret(&pool, endpoint_id).await, "custom-rotated-secret");

    common::cleanup_organizer(&pool, organizer_id).await;
}

#[tokio::test]
async fn rotating_another_organizers_endpoint_returns_404() {
    let Some(pool) = common::test_pool("rotating_another_organizers_endpoint_returns_404").await
    else {
        return;
    };
    let (owner, _) = common::seed_organizer_and_event(&pool, "webhook-rotate-owner").await;
    let (intruder, _) = common::seed_organizer_and_event(&pool, "webhook-rotate-intruder").await;
    let endpoint_id = seed_endpoint(&pool, owner).await;

    let (status, _) = rotate(&pool, intruder, endpoint_id, "").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(stored_secret(&pool, endpoint_id).await, "original-secret");

    // A non-existent endpoint is indistinguishable from someone else's.
    let (status, _) = rotate(&pool, owner, Uuid::new_v4(), "").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    common::cleanup_organizer(&pool, owner).await;
    common::cleanup_organizer(&pool, intruder).await;
}

#[tokio::test]
async fn invalid_custom_secret_is_rejected_without_rotating() {
    let Some(pool) = common::test_pool("invalid_custom_secret_is_rejected_without_rotating").await
    else {
        return;
    };
    let (organizer_id, _) = common::seed_organizer_and_event(&pool, "webhook-rotate-bad").await;
    let endpoint_id = seed_endpoint(&pool, organizer_id).await;

    let (status, _) = rotate(&pool, organizer_id, endpoint_id, r#"{"secret":"   "}"#).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let too_long = format!(r#"{{"secret":"{}"}}"#, "a".repeat(513));
    let (status, _) = rotate(&pool, organizer_id, endpoint_id, &too_long).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    assert_eq!(stored_secret(&pool, endpoint_id).await, "original-secret");

    common::cleanup_organizer(&pool, organizer_id).await;
}
