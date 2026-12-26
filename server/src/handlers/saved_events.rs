//! Cross-device saved events (Issue #1902).
//!
//! All endpoints require authentication. Saves are idempotent upserts and
//! unsaves are idempotent deletes so a client can safely replay its offline
//! pending queue after reconnecting.

use axum::{
    extract::{Path, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{FromRow, PgPool};

use crate::handlers::auth::extract_auth;
use crate::utils::error::AppError;
use crate::utils::response::{empty_success, success};

const MAX_EVENT_ID_LEN: usize = 128;

#[derive(Clone)]
pub struct SavedEventsState {
    pub pool: PgPool,
}

#[derive(Debug, Clone, FromRow, Serialize)]
pub struct SavedEventRecord {
    pub event_id: String,
    pub saved_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

fn validate_event_id(event_id: &str) -> Result<String, AppError> {
    let trimmed = event_id.trim();
    if trimmed.is_empty() {
        return Err(AppError::ValidationError(
            "event_id must not be empty".to_string(),
        ));
    }
    if trimmed.len() > MAX_EVENT_ID_LEN {
        return Err(AppError::ValidationError(format!(
            "event_id must not exceed {MAX_EVENT_ID_LEN} characters"
        )));
    }
    Ok(trimmed.to_string())
}

/// GET /api/v1/saved-events
pub async fn list_saved_events(
    State(state): State<SavedEventsState>,
    headers: HeaderMap,
) -> Response {
    let user_id = match extract_auth(&headers) {
        Ok(id) => id,
        Err(err) => return err.into_response(),
    };

    match sqlx::query_as::<_, SavedEventRecord>(
        r#"SELECT event_id, saved_at, updated_at
           FROM saved_events
           WHERE user_id = $1
           ORDER BY saved_at DESC, event_id ASC"#,
    )
    .bind(&user_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(events) => success(events, "Saved events retrieved").into_response(),
        Err(err) => {
            tracing::error!("Failed to list saved events: {:?}", err);
            AppError::DatabaseError(err).into_response()
        }
    }
}

/// PUT /api/v1/saved-events/:event_id
pub async fn save_event(
    State(state): State<SavedEventsState>,
    headers: HeaderMap,
    Path(event_id): Path<String>,
) -> Response {
    let user_id = match extract_auth(&headers) {
        Ok(id) => id,
        Err(err) => return err.into_response(),
    };
    let event_id = match validate_event_id(&event_id) {
        Ok(id) => id,
        Err(err) => return err.into_response(),
    };

    match sqlx::query_as::<_, SavedEventRecord>(
        r#"INSERT INTO saved_events (user_id, event_id)
           VALUES ($1, $2)
           ON CONFLICT (user_id, event_id)
           DO UPDATE SET saved_at = NOW(), updated_at = NOW()
           RETURNING event_id, saved_at, updated_at"#,
    )
    .bind(&user_id)
    .bind(&event_id)
    .fetch_one(&state.pool)
    .await
    {
        Ok(saved) => success(saved, "Event saved").into_response(),
        Err(err) => {
            tracing::error!("Failed to save event: {:?}", err);
            AppError::DatabaseError(err).into_response()
        }
    }
}

/// DELETE /api/v1/saved-events/:event_id
pub async fn unsave_event(
    State(state): State<SavedEventsState>,
    headers: HeaderMap,
    Path(event_id): Path<String>,
) -> Response {
    let user_id = match extract_auth(&headers) {
        Ok(id) => id,
        Err(err) => return err.into_response(),
    };
    let event_id = match validate_event_id(&event_id) {
        Ok(id) => id,
        Err(err) => return err.into_response(),
    };

    match sqlx::query("DELETE FROM saved_events WHERE user_id = $1 AND event_id = $2")
        .bind(&user_id)
        .bind(&event_id)
        .execute(&state.pool)
        .await
    {
        Ok(_) => empty_success("Event removed from saved events").into_response(),
        Err(err) => {
            tracing::error!("Failed to unsave event: {:?}", err);
            AppError::DatabaseError(err).into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_event_id_rejects_empty_and_oversized_values() {
        assert!(validate_event_id("  ").is_err());
        assert!(validate_event_id(&"a".repeat(MAX_EVENT_ID_LEN + 1)).is_err());
        assert_eq!(validate_event_id("  evt-1  ").unwrap(), "evt-1");
    }

    #[test]
    fn saved_event_record_serializes_event_id() {
        let record = SavedEventRecord {
            event_id: "evt-1".to_string(),
            saved_at: Utc::now(),
            updated_at: Utc::now(),
        };
        let json = serde_json::to_value(&record).unwrap();
        assert_eq!(json["event_id"], "evt-1");
    }
}
