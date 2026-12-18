//! # Resale Listing Guard Integration Tests
//!
//! Exercises `create_listing` against a real PostgreSQL database:
//!
//! 1. Alice lists -> Bob buys -> Bob relists the same ticket.
//! 2. Carol cannot list a ticket while Bob has an active listing on it.
//!
//! ## Running
//! ```bash
//! cargo test --test marketplace_resale_integration
//! ```
//!
//! `DATABASE_URL` must point at a migrated database; the tests skip otherwise.
//! Callers are identified through the trusted `x-api-key-organizer` header,
//! which `extract_auth` accepts and which the production API-key middleware
//! strips from client requests.

mod common;

use std::sync::Arc;

use axum::{
    body::Body,
    http::{Request, StatusCode},
    routing::post,
    Router,
};
use base64::{engine::general_purpose, Engine as _};
use serde_json::{json, Value};
use sqlx::PgPool;
use tower::ServiceExt;

use agora_server::handlers::marketplace::{
    create_key_envelope, create_listing, create_offer, MarketplaceState,
};
use agora_server::notifications::NotificationService;

fn marketplace_router(pool: PgPool) -> Router {
    Router::new()
        .route("/listings", post(create_listing))
        .route("/listings/:payment_id/offers", post(create_offer))
        .route("/listings/:payment_id/key-envelope", post(create_key_envelope))
        .with_state(MarketplaceState {
            pool,
            notifications: Arc::new(NotificationService::new()),
        })
}

async fn post_as(pool: &PgPool, caller: &str, path: &str, body: Value) -> (StatusCode, Value) {
    let req = Request::builder()
        .method("POST")
        .uri(path)
        .header("content-type", "application/json")
        .header("x-api-key-organizer", caller)
        .body(Body::from(serde_json::to_vec(&body).unwrap()))
        .unwrap();

    let response = marketplace_router(pool.clone()).oneshot(req).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

fn listing_body(payment_id: &str) -> Value {
    json!({
        "payment_id": payment_id,
        "event_id": "event-resale-guard",
        "price_stroops": 1_000_000_000_i64,
        "max_price_stroops": 1_100_000_000_i64,
        "royalty_bps": 500,
    })
}

fn b64(bytes: &[u8]) -> String {
    general_purpose::STANDARD.encode(bytes)
}

async fn seed_ticket(pool: &PgPool, payment_id: &str, owner: &str) {
    sqlx::query("INSERT INTO tickets (stellar_id, owner_wallet, buyer_wallet, status) VALUES ($1, $2, $2, 'Unused')")
        .bind(payment_id)
        .bind(owner)
        .execute(pool)
        .await
        .expect("seed ticket");
}

/// Mirrors the indexer applying an on-chain ticket transfer.
async fn transfer_ticket(pool: &PgPool, payment_id: &str, to: &str) {
    sqlx::query("UPDATE tickets SET owner_wallet = $1 WHERE stellar_id = $2")
        .bind(to)
        .bind(payment_id)
        .execute(pool)
        .await
        .expect("transfer ticket");
}

async fn cleanup(pool: &PgPool, payment_id: &str) {
    for table in [
        "resale_key_envelopes",
        "resale_offers",
        "resale_listings",
    ] {
        let _ = sqlx::query(&format!("DELETE FROM {table} WHERE payment_id = $1"))
            .bind(payment_id)
            .execute(pool)
            .await;
    }
    let _ = sqlx::query("DELETE FROM tickets WHERE stellar_id = $1")
        .bind(payment_id)
        .execute(pool)
        .await;
}

#[tokio::test]
async fn buyer_can_relist_a_ticket_bought_on_the_resale_market() {
    let Some(pool) = common::test_pool("buyer_can_relist_a_ticket_bought_on_the_resale_market").await
    else {
        return;
    };
    let payment_id = format!("resale-relist-{}", uuid::Uuid::new_v4());
    let (alice, bob) = ("GALICE_RELIST", "GBOB_RELIST");
    seed_ticket(&pool, &payment_id, alice).await;

    // Alice lists.
    let (status, _) = post_as(&pool, alice, "/listings", listing_body(&payment_id)).await;
    assert_eq!(status, StatusCode::CREATED, "Alice should be able to list");

    // Bob offers, Alice settles and hands over the sealed secret.
    let (status, _) = post_as(
        &pool,
        bob,
        &format!("/listings/{payment_id}/offers"),
        json!({ "buyer_public_key": b64(&[1u8; 32]), "offer_price_stroops": 1_000_000_000_i64 }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "Bob's offer should be recorded");

    let (status, _) = post_as(
        &pool,
        alice,
        &format!("/listings/{payment_id}/key-envelope"),
        json!({
            "buyer_wallet": bob,
            "ephemeral_public_key": b64(&[2u8; 32]),
            "nonce": b64(&[3u8; 24]),
            "ciphertext": b64(&[4u8; 64]),
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "sale should settle");
    transfer_ticket(&pool, &payment_id, bob).await;

    // Bob relists the same ticket and takes over the settled row.
    let (status, body) = post_as(&pool, bob, "/listings", listing_body(&payment_id)).await;
    assert_eq!(status, StatusCode::CREATED, "Bob should be able to relist: {body}");
    assert_eq!(body["seller_wallet"], bob);
    assert_eq!(body["status"], "active");
    assert!(body["buyer_wallet"].is_null());

    // Alice no longer owns the ticket and cannot list it again.
    let (status, _) = post_as(&pool, alice, "/listings", listing_body(&payment_id)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    cleanup(&pool, &payment_id).await;
}

#[tokio::test]
async fn cannot_list_a_ticket_while_another_seller_has_an_active_listing() {
    let Some(pool) =
        common::test_pool("cannot_list_a_ticket_while_another_seller_has_an_active_listing").await
    else {
        return;
    };
    let payment_id = format!("resale-blocked-{}", uuid::Uuid::new_v4());
    let (bob, carol) = ("GBOB_ACTIVE", "GCAROL_ACTIVE");
    seed_ticket(&pool, &payment_id, bob).await;

    let (status, _) = post_as(&pool, bob, "/listings", listing_body(&payment_id)).await;
    assert_eq!(status, StatusCode::CREATED);

    // Carol does not own the ticket.
    let (status, _) = post_as(&pool, carol, "/listings", listing_body(&payment_id)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Even if `tickets` already shows Carol as owner (e.g. an off-market
    // transfer indexed before Bob cancels), Bob's active listing still blocks.
    transfer_ticket(&pool, &payment_id, carol).await;
    let (status, _) = post_as(&pool, carol, "/listings", listing_body(&payment_id)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let seller: String =
        sqlx::query_scalar("SELECT seller_wallet FROM resale_listings WHERE payment_id = $1")
            .bind(&payment_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(seller, bob, "Bob's listing must not be overwritten");

    cleanup(&pool, &payment_id).await;
}
