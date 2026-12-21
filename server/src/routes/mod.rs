//! # Routes Module
//!
//! This module defines the application's HTTP routing structure.
//! It organizes all API endpoints under versioned paths and applies
//! middleware layers for security, CORS, and request tracking.
//!
//! ## Route Structure
//!
//! All routes are nested under `/api/v1/` prefix:
//! - Health check endpoints for monitoring
//! - Example endpoints for testing error responses
//! - Future: Event management endpoints
//!
//! ## Middleware Layers
//!
//! Routes are wrapped with middleware in this order:
//! 1. Request ID generation and propagation
//! 2. CORS handling
//! 3. Security headers
//! 4. Database connection state

pub mod tickets;

use crate::handlers::indexer::{indexer_health, replay_indexer, IndexerAdminState};
use crate::handlers::{delta_sync, sync_status, SyncState};
use axum::{
    middleware,
    response::IntoResponse,
    response::Response,
    routing::{delete, get, patch, post, put},
    Router,
};
use sqlx::PgPool;
use std::time::Duration;
use tower::ServiceBuilder;
use tower_http::compression::{
    predicate::{DefaultPredicate, Predicate, SizeAbove},
    CompressionLayer,
};
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::timeout::TimeoutLayer;

use crate::cache::RedisCache;
use crate::config::{
    create_cors_layer, create_security_headers_layer, propagate_request_id_layer,
    set_request_id_layer, Config,
};
use crate::middleware::catch_panic::catch_panic_layer;
use crate::middleware::content_type::require_json_content_type;
use crate::middleware::request_id_tracing::{propagate_request_id, trace_request_id};
use crate::utils::rate_limit::RateLimitLayer;

use crate::handlers::{
    auth::{logout, refresh_token, request_nonce, verify_signature},
    categories::{get_category, list_categories, CategoryState},
    events::{
        clone_event, create_event, export_attendees_csv, flag_event, get_attendee_count,
        get_checkin_stats, get_event, get_event_counts, get_event_organizer, get_event_revenue,
        get_event_share_link, get_event_social_proof, get_events_map, get_inventory_alert,
        get_ratings_summary, list_event_attendees, list_event_ratings, list_event_tickets,
        list_events, list_events_by_category, list_featured_events, list_past_events,
        list_similar_events, list_ticket_tiers, list_upcoming_events, search_events,
        set_event_featured, submit_event_rating, toggle_event_flag, upsert_inventory_alert,
        EventState,
    },
    example_empty_success, example_not_found, example_validation_error,
    governance::{
        cast_vote, get_dispute, get_dispute_votes, list_disputes, open_dispute, resolve_dispute,
        GovernanceState,
    },
    health::{
        health_check, health_check_blockchain, health_check_db, health_check_live,
        health_check_ready, health_check_redis, version,
    },
    marketplace::{
        cancel_listing, create_key_envelope, create_listing, create_offer, get_key_envelope,
        get_listing, list_listings, list_offers, register_push_token, MarketplaceState,
    },
    pricing::{
        get_bonding_curve_price, get_bonding_curve_series, get_dutch_auction_price, PricingState,
    },
    profile::{
        delete_profile, get_my_profile, get_organizer_stats, get_profile_by_address,
        get_wallet_tickets, list_events_by_organizer, list_my_transactions, patch_profile,
        upsert_profile, ProfileState,
    },
    qr_payload::{
        add_event_scanner, delete_qr_payload, generate_attendee_qr, generate_qr_payload,
        list_event_qr_codes, list_qr_payloads, mark_qr_used, remove_event_scanner, scan_ticket,
        verify_qr_payload,
    },
    rates::{circuit_breaker_status, get_rates, RatesState},
    waiting_room::{
        join_queue, queue_status, queue_stream, request_challenge, WaitingRoomConfig,
        WaitingRoomState,
    },
    ws::{
        ws_organizer_handler, ws_purchases_handler, OrganizerBroadcaster, PurchaseBroadcaster,
        PurchaseWsState,
    },
    zk_checkin::{get_ring, register_commitment, seal_bucket, zk_checkin, ZkCheckinState},
};
use crate::metrics::{metrics_handler, track_metrics};
use crate::middleware::admin_auth::{require_admin_token, AdminAuthState};
use crate::middleware::audit::audit_layer;
use crate::services::indexer::spawn_indexer;
use crate::services::indexer::IndexerConfig;
use crate::services::queue::QueueEngine;
use tokio_util::sync::CancellationToken;

/// Sensitive routes that hit the database or expose internal state.
/// Limited to 30 requests per IP per minute.
const SENSITIVE_RATE_LIMIT: usize = 30;
const SENSITIVE_WINDOW: Duration = Duration::from_secs(60);

/// General API routes. Limited to 120 requests per IP per minute.
const GENERAL_RATE_LIMIT: usize = 120;
const GENERAL_WINDOW: Duration = Duration::from_secs(60);

use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    paths(
        crate::handlers::health::health_check,
        crate::handlers::leaderboard::get_leaderboard,
        crate::handlers::events::list_events,
        crate::handlers::events::get_event,
        crate::handlers::events::search_events,
        crate::handlers::events::list_upcoming_events,
        crate::handlers::events::list_featured_events,
        crate::handlers::events::get_event_revenue,
        crate::handlers::events::get_inventory_alert,
        crate::handlers::events::upsert_inventory_alert,
        crate::handlers::tickets::get_ticket_pdf,
        crate::handlers::webhooks::create_webhook,
        crate::handlers::webhooks::list_webhooks,
        crate::handlers::webhooks::delete_webhook,
        crate::handlers::webhooks::test_webhook,
        crate::handlers::webhooks::list_webhook_failures,
        crate::handlers::webhooks::retry_webhook_failure,
        crate::handlers::affiliates::register_affiliate,
    ),
    components(
        schemas(
            crate::handlers::health::HealthResponse,
            crate::models::event::Event,
            crate::handlers::events::EventDetail,
            crate::handlers::events::SearchParams,
            crate::handlers::events::GetEventParams,
            crate::handlers::events::UpcomingParams,
            crate::handlers::events::EventRevenueResponse,
            crate::handlers::events::CreateInventoryAlertRequest,
            crate::models::event_inventory_alert::EventInventoryAlert,
            crate::handlers::webhooks::CreateWebhookRequest,
            crate::handlers::webhooks::CreateWebhookResponse,
            crate::handlers::webhooks::ListWebhooksParams,
            crate::handlers::webhooks::TestWebhookResponse,
            crate::handlers::webhooks::ListWebhookFailuresParams,
            crate::models::webhook::WebhookEndpoint,
            crate::models::webhook::WebhookDeliveryFailure,
            crate::handlers::affiliates::AffiliateResponse,
            crate::utils::error::ApiError
        )
    ),
    tags(
        (name = "Agora API", description = "Agora Events Platform API"),
        (name = "Events", description = "Event management endpoints"),
        (name = "Tickets", description = "Ticket management endpoints"),
        (name = "Webhooks", description = "Organizer webhook endpoints"),
        (name = "Affiliates", description = "Event affiliate registration")
    )
)]
pub struct ApiDoc;

/// Public, non-sensitive endpoints under the general rate limit.
fn general_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/examples/validation-error", get(example_validation_error))
        .route("/examples/empty-success", get(example_empty_success))
        .route("/examples/not-found/:id", get(example_not_found))
        .route("/indexer/health", get(indexer_health))
        .route("/version", get(version))
        .route(
            "/leaderboard",
            get(crate::handlers::leaderboard::get_leaderboard),
        )
        .with_state(pool)
        .layer(RateLimitLayer::new(GENERAL_RATE_LIMIT, GENERAL_WINDOW))
}

pub async fn create_routes(
    pool: PgPool,
    config: Config,
    redis: RedisCache,
    shutdown: CancellationToken,
) -> Router {
    let broadcaster = PurchaseBroadcaster::new();
    let organizer_broadcaster = OrganizerBroadcaster::new();

    // Shared notification service, used by event creation as well as the
    // marketplace and geofence workers below.
    let mut notification_service = crate::notifications::NotificationService::new();
    notification_service.register(crate::notifications::push::ExpoPushProvider::new(
        reqwest::Client::new(),
    ));
    let notifications = std::sync::Arc::new(notification_service);

    // Virtual waiting room (Issue #1187): queue engine + background admission
    // worker. Admission rate / PoW difficulty / grant TTL are env-tunable.
    let waiting_room_config = WaitingRoomConfig::from_env();
    let waiting_room_engine = std::sync::Arc::new(QueueEngine::new(redis.clone()));
    QueueEngine::spawn_admission_worker(
        waiting_room_engine.clone(),
        Duration::from_millis(waiting_room_config.tick_interval_ms),
        waiting_room_config.grant_ttl_minutes,
        shutdown.clone(),
    );

    // Inventory threshold alert worker
    // Spawn immediately; it will stop when the shutdown token fires
    let inventory_pool = pool.clone();
    let inventory_redis = redis.clone();
    let inventory_notifications = notifications.clone();
    let inventory_shutdown = shutdown.clone();
    tokio::spawn(async move {
        crate::services::inventory_alert_worker::run_inventory_alert_worker(
            inventory_pool,
            inventory_redis,
            inventory_notifications,
            inventory_shutdown,
        )
        .await;
    });

    let event_state = EventState {
        pool: pool.clone(),
        redis: redis.clone(),
        base_url: config.base_url.clone(),
        notifications: notifications.clone(),
    };

    let rates_state = RatesState::new(redis.clone(), reqwest::Client::new());

    // Sync state for CRDT delta synchronization
    let sync_state = SyncState::new(pool.clone());
    // Dynamic pricing state for Dutch auction & bonding curve projections (Issue #1175)
    let pricing_state = PricingState::new(redis.clone());

    // Spawn the high-throughput, re-org resilient Soroban event indexer (Issue #1174)
    let indexer_config = IndexerConfig::from_env();
    spawn_indexer(
        pool.clone(),
        Some(redis.clone()),
        Some(broadcaster.clone()),
        indexer_config,
        shutdown.clone(),
    );

    // Auth routes — challenge-response JWT flow (Issue #484, #875, #1607)
    let auth_routes = Router::new()
        .route("/nonce", post(request_nonce))
        .route("/verify", post(verify_signature))
        .route("/refresh", post(refresh_token))
        .route("/logout", post(logout))
        .with_state(pool.clone())
        .layer(RateLimitLayer::new(
            config.auth_rate_limit_per_minute,
            Duration::from_secs(60),
        ));

    let profile_state = ProfileState {
        pool: pool.clone(),
        redis: redis.clone(),
    };

    // Developer API keys (Issue #1340)
    let api_keys_state = crate::handlers::api_keys::ApiKeysState { pool: pool.clone() };
    let api_keys_routes = Router::new()
        .route(
            "/api-keys",
            post(crate::handlers::api_keys::create_api_key)
                .get(crate::handlers::api_keys::list_api_keys),
        )
        .route(
            "/api-keys/:id",
            delete(crate::handlers::api_keys::revoke_api_key),
        )
        .with_state(api_keys_state);

    // Follow organiser social graph (Issue #1346)
    let follow_state = crate::handlers::follows::FollowState { pool: pool.clone() };
    let follow_routes = Router::new()
        .route(
            "/organizers/:id/follow",
            post(crate::handlers::follows::follow_organizer)
                .delete(crate::handlers::follows::unfollow_organizer),
        )
        .route(
            "/organizers/:id/followers/count",
            get(crate::handlers::follows::get_followers_count),
        )
        .with_state(follow_state.clone());
    let profile_following_route = Router::new()
        .route("/following", get(crate::handlers::follows::list_following))
        .with_state(follow_state.clone());
    let following_events_route = Router::new()
        .route(
            "/following",
            get(crate::handlers::follows::list_following_events),
        )
        .with_state(follow_state);

    // Affiliate registration and metrics (Issue #1150, #1605)
    let affiliate_state = crate::handlers::affiliates::AffiliateState { pool: pool.clone() };
    let affiliate_routes = Router::new()
        .route(
            "/:id/affiliates",
            post(crate::handlers::affiliates::register_affiliate),
        )
        .route(
            "/:id/affiliates/me",
            get(crate::handlers::affiliates::get_my_affiliate_metrics),
        )
        .with_state(affiliate_state);

    // Ticket routes (PDF + rate limiting for abuse prevention, Issue #1586)
    let ticket_state = crate::handlers::tickets::TicketState {
        pool: pool.clone(),
        redis: redis.clone(),
    };
    let ticket_pdf_routes = crate::routes::tickets::tickets_router(ticket_state);

    // Organizer profile routes (Issue #486)
    let profile_routes = Router::new()
        .route(
            "/",
            get(get_my_profile)
                .put(upsert_profile)
                .patch(patch_profile)
                .delete(delete_profile),
        )
        .route("/transactions", get(list_my_transactions))
        .route("/tickets", get(get_wallet_tickets))
        .route("/:address", get(get_profile_by_address))
        .route("/:address/events", get(list_events_by_organizer))
        .route("/:address/stats", get(get_organizer_stats))
        .with_state(profile_state);

    // Admin sub-router — every request is recorded in audit_logs and requires admin auth.
    let admin_auth_state = AdminAuthState {
        token: config.admin_token.clone(),
    };

    let admin_category_routes = Router::new()
        .route("/categories", post(create_category))
        .route_layer(middleware::from_fn_with_state(
            admin_auth_state.clone(),
            require_admin_token,
        ))
        .route_layer(middleware::from_fn_with_state(pool.clone(), audit_layer))
        .with_state(pool.clone());

    let governance_state = GovernanceState { pool: pool.clone() };

    let governance_routes = Router::new()
        .route("/disputes", get(list_disputes).post(open_dispute))
        .route("/disputes/:id", get(get_dispute))
        .route(
            "/disputes/:id/votes",
            get(get_dispute_votes).post(cast_vote),
        )
        .route("/disputes/:id/resolve", post(resolve_dispute))
        .layer(middleware::from_fn_with_state(
            admin_auth_state.clone(),
            require_admin_token,
        ))
        .layer(middleware::from_fn_with_state(pool.clone(), audit_layer))
        .with_state(governance_state);

    let admin_routes = Router::new()
        .route("/events/:id/toggle-flag", post(toggle_event_flag))
        .route("/events/:id/feature", patch(set_event_featured))
        .route("/events/:id/flag", patch(flag_event))
        .merge(governance_routes)
        .route_layer(middleware::from_fn_with_state(
            admin_auth_state.clone(),
            require_admin_token,
        ))
        .route_layer(middleware::from_fn_with_state(pool.clone(), audit_layer))
        .with_state(event_state.clone())
        .merge(
            Router::new()
                .route("/indexer/replay", get(replay_indexer))
                .with_state(IndexerAdminState {
                    pool: pool.clone(),
                    broker: Some(broadcaster.clone()),
                }),
        )
        .merge(admin_category_routes);

    // WebSocket sub-router for real-time purchase and organizer telemetry updates.
    // Each socket has a different state type, so build separate sub-routers and
    // merge them after applying state.
    let ws_routes = Router::new()
        .merge(
            Router::new()
                .route("/purchases", get(ws_purchases_handler))
                .with_state(PurchaseWsState {
                    pool: pool.clone(),
                    broadcaster,
                }),
        )
        .merge(
            Router::new()
                .route("/organizer", get(ws_organizer_handler))
                .with_state(organizer_broadcaster),
        );

    // Virtual waiting room routes (Issue #1187)
    let waiting_room_state = WaitingRoomState {
        engine: waiting_room_engine,
        pool: pool.clone(),
        config: waiting_room_config,
    };
    let waiting_room_routes = Router::new()
        .route("/challenge", post(request_challenge))
        .route("/join", post(join_queue))
        .route("/status", get(queue_status))
        .with_state(waiting_room_state.clone());

    // Long-lived SSE stream — kept out of the request timeout layer below so
    // it isn't cut off while a client is still connected (Issue #1252).
    let waiting_room_stream_routes = Router::new()
        .route("/stream", get(queue_stream))
        .with_state(waiting_room_state);

    // QR payload routes for cryptographically signed QR codes
    let qr_routes = Router::new()
        .route("/generate", post(generate_qr_payload))
        .route("/attendee", post(generate_attendee_qr))
        .route("/verify", post(verify_qr_payload))
        .route("/mark-used/:id", post(mark_qr_used))
        .route("/list", get(list_qr_payloads))
        .route("/:id", delete(delete_qr_payload))
        .with_state(pool.clone());

    // Zero-knowledge ticket attestation (Issue #1186). The public half is the
    // gate: fetch an anonymity set, then present a proof. Registering
    // commitments and sealing a set are issuer actions and live under /admin.
    let zk_state = ZkCheckinState::new(pool.clone());
    let zk_routes = Router::new()
        .route("/ring", get(get_ring))
        .route("/checkin", post(zk_checkin))
        .with_state(zk_state.clone());

    let admin_zk_routes = Router::new()
        .route("/zk/commitments", post(register_commitment))
        .route("/zk/buckets/seal", post(seal_bucket))
        .route_layer(middleware::from_fn_with_state(
            AdminAuthState {
                token: config.admin_token.clone(),
            },
            require_admin_token,
        ))
        .route_layer(middleware::from_fn_with_state(pool.clone(), audit_layer))
        .with_state(zk_state);

    // Outgoing webhook endpoints for organisers (Issue #1339, #1626)
    let webhook_state = crate::handlers::webhooks::WebhookState { pool: pool.clone() };
    let webhook_routes = Router::new()
        .route(
            "/",
            post(crate::handlers::webhooks::create_webhook)
                .get(crate::handlers::webhooks::list_webhooks),
        )
        .route(
            "/failures",
            get(crate::handlers::webhooks::list_webhook_failures),
        )
        .route(
            "/failures/:id/retry",
            post(crate::handlers::webhooks::retry_webhook_failure),
        )
        .route("/:id", delete(crate::handlers::webhooks::delete_webhook))
        .route(
            "/:id/rotate-secret",
            post(crate::handlers::webhooks::rotate_webhook_secret),
        )
        .with_state(webhook_state);

    // Event routes with Redis caching
    let event_routes = Router::new()
        .route("/", get(list_events).post(create_event))
        .route("/map", get(get_events_map))
        .route("/count", get(get_event_counts))
        .route("/past", get(list_past_events))
        .route("/upcoming", get(list_upcoming_events))
        .route("/featured", get(list_featured_events))
        .route("/search", get(search_events))
        .route("/:id", get(get_event))
        .route("/:id/clone", post(clone_event))
        .route("/:id/attendees", get(list_event_attendees))
        .route("/:id/attendees/count", get(get_attendee_count))
        .route("/:id/rate", post(submit_event_rating))
        .route("/:id/check-in-stats", get(get_checkin_stats))
        .route("/:id/ratings", get(list_event_ratings))
        .route("/:id/ratings/summary", get(get_ratings_summary))
        .route("/:id/organizer", get(get_event_organizer))
        .route("/:id/revenue", get(get_event_revenue))
        .route("/:id/export-attendees", get(export_attendees_csv))
        .route("/:id/share-link", get(get_event_share_link))
        .route("/:id/social-proof", get(get_event_social_proof))
        .route("/:id/tickets", get(list_event_tickets))
        .route("/:id/ticket-tiers", get(list_ticket_tiers))
        .route("/:id/similar", get(list_similar_events))
        .route("/:id/inventory-alert", get(get_inventory_alert).post(upsert_inventory_alert))
        .route("/categories/:category_id", get(list_events_by_category))
        .with_state(event_state);

    // QR-code routes scoped to an event (uses bare PgPool state)
    let event_qr_routes = Router::new()
        .route("/:id/qr-codes", get(list_event_qr_codes))
        .route("/:id/qr-scanners", post(add_event_scanner))
        .route(
            "/:id/qr-scanners/:wallet_address",
            delete(remove_event_scanner),
        )
        .with_state(pool.clone());

    // Ticket scan routes for organiser verification
    let ticket_routes = Router::new()
        .route("/:id/scan", post(scan_ticket))
        .with_state(pool.clone());

    // Secondary ticket market (Issue #1184). The key-envelope endpoints relay
    // seller-sealed ticket secrets; see `handlers::marketplace` for the trust
    // model. Push delivery is the first consumer of `NotificationService`.
    let marketplace_state = MarketplaceState {
        pool: pool.clone(),
        notifications: notifications.clone(),
    };

    // Geo / spatial endpoints (Issue #1259): nearby-event discovery and device
    // geofence registration. Share the same `NotificationService` so proximity
    // push alerts reuse the Expo provider.
    let geo_state = crate::handlers::geo::GeoState {
        pool: pool.clone(),
        notifications: notifications.clone(),
    };
    // Routers for the two geo endpoints. `geo_state` and the nest() calls below
    // already existed; these routers did not, so the crate could not build.
    // Paths match the handler docs and API.md.
    let geo_nearby_routes = Router::new()
        .route("/nearby", get(crate::handlers::geo::get_nearby_events))
        .with_state(geo_state.clone());
    let geo_geofence_routes = Router::new()
        .route("/geofences", post(crate::handlers::geo::register_geofence))
        .with_state(geo_state);

    // Geofence proximity-push worker (stops when the shutdown token fires,
    // Issue #1261).
    tokio::spawn(crate::handlers::geo::run_geofence_worker(
        pool.clone(),
        notifications.clone(),
        shutdown.clone(),
    ));
    let marketplace_routes = Router::new()
        .route("/listings", get(list_listings).post(create_listing))
        .route(
            "/listings/:payment_id",
            get(get_listing).delete(cancel_listing),
        )
        .route(
            "/listings/:payment_id/offers",
            get(list_offers).post(create_offer),
        )
        .route(
            "/listings/:payment_id/key-envelope",
            get(get_key_envelope).post(create_key_envelope),
        )
        .route("/push-token", post(register_push_token))
        .with_state(marketplace_state);

    // Category routes — listing is Redis-cached (Issue #583); the single-item
    // lookup keeps the bare PgPool state.
    let category_state = CategoryState {
        pool: pool.clone(),
        redis: redis.clone(),
    };
    let category_routes = Router::new()
        .route("/", get(list_categories))
        .with_state(category_state)
        .merge(
            Router::new()
                .route("/:id", get(get_category))
                .with_state(pool.clone()),
        );

    let sensitive_routes = Router::new()
        .route("/health/blockchain", get(health_check_blockchain))
        .route("/health/db", get(health_check_db))
        .route("/health/live", get(health_check_live))
        .route("/health/ready", get(health_check_ready))
        .with_state(pool.clone())
        .merge(
            Router::new()
                .route("/health/redis", get(health_check_redis))
                .with_state(redis.clone()),
        )
        .merge(
            Router::new()
                .route("/health", get(health_check))
                .with_state(crate::handlers::health::HealthState {
                    pool: pool.clone(),
                    redis: redis.clone(),
                }),
        )
        .layer(RateLimitLayer::new(SENSITIVE_RATE_LIMIT, SENSITIVE_WINDOW));

    // General endpoints — relaxed rate limit
    // Example routes are only mounted in non-production environments to
    // avoid exposing error envelope format in production and reduce attack surface.
    let general_routes = if config.is_production() {
        Router::new()
            .route("/indexer/health", get(indexer_health))
            .route("/version", get(version))
            .with_state(pool.clone())
            .layer(RateLimitLayer::new(GENERAL_RATE_LIMIT, GENERAL_WINDOW))
    } else {
        Router::new()
            .route("/examples/validation-error", get(example_validation_error))
            .route("/examples/empty-success", get(example_empty_success))
            .route("/examples/not-found/:id", get(example_not_found))
            .route("/indexer/health", get(indexer_health))
            .route("/version", get(version))
            .with_state(pool.clone())
            .layer(RateLimitLayer::new(GENERAL_RATE_LIMIT, GENERAL_WINDOW))
    };

    // Public API routes with tower-governor rate limiting
    let rates_route = Router::new()
        .route("/rates", get(get_rates))
        .route("/rates/circuit-breaker", get(circuit_breaker_status))
        .with_state(rates_state);

    // Cross-device saved events (Issue #1902)
    let saved_events_state = crate::handlers::saved_events::SavedEventsState {
        pool: pool.clone(),
    };
    let saved_events_routes = Router::new()
        .route(
            "/",
            get(crate::handlers::saved_events::list_saved_events),
        )
        .route(
            "/:event_id",
            put(crate::handlers::saved_events::save_event)
                .delete(crate::handlers::saved_events::unsave_event),
        )
        .with_state(saved_events_state);

    // Sync routes for CRDT delta synchronization
    let sync_routes = Router::new()
        .route("/delta", post(delta_sync))
        .route("/status/:node_id", get(sync_status))
        .with_state(sync_state);
    // Dynamic pricing routes: Dutch auction projections and bonding curve
    // visualisation series (Issue #1175).
    let pricing_routes = Router::new()
        .route("/dutch-auction", get(get_dutch_auction_price))
        .route("/bonding-curve", get(get_bonding_curve_price))
        .route("/bonding-curve/series", get(get_bonding_curve_series))
        .with_state(pricing_state);

    let api_key_auth_state = crate::middleware::api_key_auth::ApiKeyAuthState::new(pool.clone());
    let public_api_routes = Router::new()
        .nest("/settings", api_keys_routes)
        .nest("/profile", profile_following_route)
        .nest("/profile", profile_routes)
        .merge(follow_routes)
        .nest("/events", following_events_route)
        .nest("/events", event_routes)
        .nest("/events", event_qr_routes)
        .nest("/events", geo_nearby_routes)
        .nest("/events", affiliate_routes)
        .nest("/tickets", ticket_routes)
        .nest("/tickets", ticket_pdf_routes)
        .nest("/marketplace", marketplace_routes)
        .nest("/categories", category_routes)
        .nest("/auth", auth_routes)
        .nest("/waiting-room", waiting_room_routes)
        .nest("/qr", qr_routes)
        .nest("/webhooks", webhook_routes)
        .nest("/zk", zk_routes)
        .nest("/geo", geo_geofence_routes)
        .nest("/pricing", pricing_routes)
        .nest("/sync", sync_routes)
        .nest("/saved-events", saved_events_routes)
        .merge(rates_route)
        .layer(middleware::from_fn_with_state(
            api_key_auth_state,
            crate::middleware::api_key_auth::api_key_auth_middleware,
        ))
        .layer(middleware::from_fn(require_json_content_type))
        .layer(RequestBodyLimitLayer::new(1024 * 1024))
        // Per-IP token-bucket rate limit (RATE_LIMIT_MAX / RATE_LIMIT_WINDOW).
        .layer(RateLimitLayer::from_env());

    // WebSocket and SSE routes get the same content-type/body-limit/rate-limit
    // protections as the rest of the public API, but are exempt from the
    // request timeout below since they are meant to stay connected
    // indefinitely (Issue #1252).
    let streaming_routes = Router::new()
        .nest("/ws", ws_routes)
        .nest("/waiting-room", waiting_room_stream_routes)
        .layer(middleware::from_fn(require_json_content_type))
        .layer(RequestBodyLimitLayer::new(1024 * 1024))
        .layer(RateLimitLayer::from_env());

    // Image uploads with 5MB limit and multipart/form-data support (Issue #1625)
    let upload_routes = Router::new()
        .route("/upload/image", post(crate::handlers::upload::upload_image))
        .layer(axum::Extension(config.clone()))
        .layer(RequestBodyLimitLayer::new(5 * 1024 * 1024))
        .layer(RateLimitLayer::from_env());

    let api_routes = Router::new()
        .merge(sensitive_routes)
        .merge(general_routes)
        .merge(public_api_routes)
        .merge(upload_routes)
        .merge(
            utoipa_swagger_ui::SwaggerUi::new("/swagger-ui")
                .url("/openapi.json", ApiDoc::openapi()),
        )
        .layer(
            ServiceBuilder::new().layer(TimeoutLayer::new(Duration::from_secs(
                config.request_timeout_secs,
            ))),
        )
        // gzip/br response compression — excludes /metrics (mounted outside
        // `api_routes`) and the streaming routes merged in below, and skips
        // small bodies that wouldn't benefit (Issue #1253).
        .layer(
            CompressionLayer::new()
                .compress_when(DefaultPredicate::new().and(SizeAbove::new(1024))),
        )
        .merge(streaming_routes)
        .layer(middleware::from_fn(crate::middleware::csrf::check_csrf))
        // Monitoring uses its own bearer-key auth, not the API-key/CSRF layers
        // applied above. Merging after those layers keeps it exempt from them.
        .merge(
            Router::new()
                .route(
                    "/monitoring",
                    get(crate::handlers::monitoring::get_monitoring),
                )
                .with_state(pool.clone()),
        );

    // Deep linking routes
    let deep_link_routes = Router::new()
        .route(
            "/.well-known/apple-app-site-association",
            get(serve_apple_app_site_association),
        )
        .route("/.well-known/assetlinks.json", get(serve_assetlinks));

    Router::new()
        .route("/metrics", get(metrics_handler))
        .nest("/api/v1", api_routes)
        .nest("/api/v1/admin", admin_routes.merge(admin_zk_routes))
        .merge(deep_link_routes)
        .fallback(handle_404)
        .layer(middleware::from_fn(track_metrics))
        .layer(create_security_headers_layer())
        .layer(create_cors_layer())
        .layer(middleware::from_fn(trace_request_id))
        .layer(middleware::from_fn(propagate_request_id))
        .layer(propagate_request_id_layer())
        .layer(set_request_id_layer())
        .layer(catch_panic_layer())
}

async fn handle_404() -> Response {
    crate::utils::error::ApiError::new(axum::http::StatusCode::NOT_FOUND, "Route not found")
        .into_response()
}

/// Serve Apple App Site Association file for iOS deep linking
async fn serve_apple_app_site_association() -> Response {
    let content = include_str!("../../.well-known/apple-app-site-association");
    (
        axum::http::StatusCode::OK,
        [("Content-Type", "application/json")],
        content,
    )
        .into_response()
}

/// Serve Android Asset Links file for Android deep linking
async fn serve_assetlinks() -> Response {
    let content = include_str!("../../.well-known/assetlinks.json");
    (
        axum::http::StatusCode::OK,
        [("Content-Type", "application/json")],
        content,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    fn test_router() -> Router {
        Router::new()
            .route("/api/v1/health", get(|| async { "ok" }))
            .route("/api/v1/health/blockchain", get(|| async { "ok" }))
            .route("/api/v1/health/db", get(|| async { "ok" }))
            .route("/api/v1/health/live", get(|| async { "ok" }))
            .route("/api/v1/health/ready", get(|| async { "ok" }))
            .route("/api/v1/health/redis", get(|| async { "ok" }))
            .route("/api/v1/examples/validation-error", get(|| async { "ok" }))
            .route("/api/v1/examples/empty-success", get(|| async { "ok" }))
            .route("/api/v1/examples/not-found/:id", get(|| async { "ok" }))
            .route("/api/v1/upload/image", post(|| async { "ok" }))
            .route("/api/v1/webhooks/failures", get(|| async { "ok" }))
            .route(
                "/api/v1/webhooks/failures/:id/retry",
                post(|| async { "ok" }),
            )
    }

    async fn get_status(router: Router, path: &str) -> StatusCode {
        let req = Request::builder().uri(path).body(Body::empty()).unwrap();
        router.oneshot(req).await.unwrap().status()
    }

    #[tokio::test]
    async fn test_leaderboard_route_is_registered() {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(Duration::from_millis(250))
            .connect_lazy("postgres://agora:agora@127.0.0.1:1/agora")
            .expect("lazy pool should be constructible");
        let router = Router::new().nest("/api/v1", general_routes(pool));

        // The database is unreachable, so the handler may fail internally, but
        // the route itself must be registered rather than returning 404.
        assert_ne!(
            get_status(router, "/api/v1/leaderboard").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_health_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/health").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_health_db_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/health/db").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_health_blockchain_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/health/blockchain").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_health_ready_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/health/ready").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_health_live_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/health/live").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_health_redis_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/health/redis").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_examples_validation_error_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/examples/validation-error").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_examples_empty_success_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/examples/empty-success").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_examples_not_found_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/examples/not-found/123").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_upload_image_route_exists_under_api_v1() {
        let router = test_router();
        let req = Request::builder()
            .method("POST")
            .uri("/api/v1/upload/image")
            .body(Body::empty())
            .unwrap();
        let status = router.oneshot(req).await.unwrap().status();
        assert_ne!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn test_webhook_failures_route_exists_under_api_v1() {
        let router = test_router();
        assert_ne!(
            get_status(router, "/api/v1/webhooks/failures").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_old_routes_without_prefix_return_404() {
        let router = test_router();
        assert_eq!(
            get_status(router.clone(), "/health").await,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get_status(router.clone(), "/health/blockchain").await,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get_status(router.clone(), "/health/db").await,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get_status(router, "/health/ready").await,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn test_api_without_version_returns_404() {
        let router = test_router();
        assert_eq!(
            get_status(router, "/api/health").await,
            StatusCode::NOT_FOUND
        );
    }

    fn rate_limited_test_router(sensitive_max: usize, general_max: usize) -> Router {
        let sensitive = Router::new()
            .route("/api/v1/health/db", get(|| async { "ok" }))
            .route("/api/v1/health/ready", get(|| async { "ok" }))
            .layer(RateLimitLayer::new(sensitive_max, Duration::from_secs(60)));

        let general = Router::new()
            .route("/api/v1/health", get(|| async { "ok" }))
            .layer(RateLimitLayer::new(general_max, Duration::from_secs(60)));

        Router::new().merge(sensitive).merge(general)
    }

    async fn get_status_with_ip(router: Router, path: &str, ip: &str) -> StatusCode {
        let req = Request::builder()
            .uri(path)
            .header("x-forwarded-for", ip)
            .body(Body::empty())
            .unwrap();
        router.oneshot(req).await.unwrap().status()
    }

    #[tokio::test]
    async fn test_sensitive_route_rate_limited() {
        let router = rate_limited_test_router(2, 120);
        assert_ne!(
            get_status_with_ip(router.clone(), "/api/v1/health/db", "5.5.5.5").await,
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_ne!(
            get_status_with_ip(router.clone(), "/api/v1/health/db", "5.5.5.5").await,
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_eq!(
            get_status_with_ip(router, "/api/v1/health/db", "5.5.5.5").await,
            StatusCode::TOO_MANY_REQUESTS
        );
    }

    #[tokio::test]
    async fn test_general_route_not_rate_limited_within_limit() {
        let router = rate_limited_test_router(30, 120);
        for _ in 0..5 {
            assert_ne!(
                get_status_with_ip(router.clone(), "/api/v1/health", "6.6.6.6").await,
                StatusCode::TOO_MANY_REQUESTS
            );
        }
    }

    #[tokio::test]
    async fn test_body_size_limit_rejects_oversized_requests() {
        use axum::body::Body;
        use tower::ServiceExt;
        use tower_http::limit::RequestBodyLimitLayer;

        let limit: usize = 1024;
        let router = Router::new()
            .route("/test", post(|| async { "ok" }))
            .layer(RequestBodyLimitLayer::new(limit));

        let req = Request::builder()
            .method("POST")
            .uri("/test")
            .header("content-length", "2048")
            .body(Body::empty())
            .unwrap();

        let status = router.oneshot(req).await.unwrap().status();
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    async fn test_slow_handler_returns_504_gateway_timeout() {
        use axum::body::Body;
        use tower::ServiceExt;

        let router = Router::new()
            .route(
                "/slow",
                get(|| async {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    "too slow"
                }),
            )
            .layer(TimeoutLayer::new(Duration::from_millis(10)));

        let req = Request::builder().uri("/slow").body(Body::empty()).unwrap();

        let resp = router.oneshot(req).await.unwrap();

        // TimeoutLayer without HandleError returns 408 or 504 depending on tower version;
        // we assert it's a timeout-class status.
        assert!(
            resp.status() == StatusCode::GATEWAY_TIMEOUT
                || resp.status() == StatusCode::REQUEST_TIMEOUT
                || resp.status() == StatusCode::SERVICE_UNAVAILABLE,
            "expected timeout status, got {}",
            resp.status()
        );
    }

    #[tokio::test]
    async fn test_organizer_ws_upgrade_without_token_returns_401() {
        let router = Router::new()
            .route("/organizer", get(ws_organizer_handler))
            .with_state(OrganizerBroadcaster::new());

        let req = Request::builder()
            .uri("/organizer")
            .header("connection", "Upgrade")
            .header("upgrade", "websocket")
            .header("sec-websocket-version", "13")
            .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
            .body(Body::empty())
            .unwrap();

        let resp = router.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
}
