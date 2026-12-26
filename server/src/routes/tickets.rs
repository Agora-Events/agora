use std::time::Duration;

use axum::{routing::get, Router};

use crate::{
    handlers::tickets::{get_ticket_pdf, TicketState},
    utils::rate_limit::RateLimitLayer,
};

/// Ticket routes with basic abuse protection.
///
/// A tight per-IP limit is applied to reduce bot spam on testnet ticket flows.
pub fn tickets_router(state: TicketState) -> Router {
    Router::new()
        .route("/:id/pdf", get(get_ticket_pdf))
        .layer(RateLimitLayer::new(10, Duration::from_secs(60)))
        .with_state(state)
}
