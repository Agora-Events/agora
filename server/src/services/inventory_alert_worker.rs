//! # Inventory Alert Worker
//!
//! Background worker that monitors event inventory and sends threshold alerts
//! to organizers when remaining tickets cross configured thresholds.
//!
//! ## Design
//!
//! - **Materialized view** — `event_inventory_alert_checks` pre-computes
//!   current inventory and alert state for efficient querying
//! - **Batch processing** — checks all alerts in a single query per interval
//! - **Deduplication** — only sends alerts when the remaining count crosses
//!   the threshold (e.g., from above to below or vice versa)
//! - **Idempotent retries** — uses a Redis lock to prevent concurrent runs

use crate::cache::RedisCache;
use crate::models::event_inventory_alert::{EventInventoryAlert, InventoryAlertCheck};
use crate::notifications::Notification;
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use std::time::Duration;
use tokio::time::interval;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn, error};

/// How often to run the inventory check (seconds)
pub const ALERT_WORKER_INTERVAL_SECS: u64 = 60;

/// Redis key used to prevent concurrent runs
const RUN_LOCK_KEY: &str = "agora:inventory_alert:running";

/// Run the inventory alert worker loop until the shutdown token fires.
///
/// This function blocks and runs continuously, checking inventory thresholds
/// every `ALERT_WORKER_INTERVAL_SECS` seconds. Call from `main.rs` during
/// application startup.
pub async fn run_inventory_alert_worker(
    pool: PgPool,
    redis: RedisCache,
    notifications: crate::notifications::NotificationService,
    shutdown: CancellationToken,
) {
    // Clone for the closure
    let notifications_clone = notifications.clone();
    
    let mut interval = interval(Duration::from_secs(ALERT_WORKER_INTERVAL_SECS));

    loop {
        tokio::select! {
            _ = interval.tick() => {
                // Clone values for each iteration
                let pool_clone = pool.clone();
                let redis_clone = redis.clone();
                let notifications_clone = notifications_clone.clone();
                let shutdown_clone = shutdown.clone();
                
                if let Err(e) = check_and_send_alerts(&pool_clone, &redis_clone, &notifications_clone).await {
                    error!("Inventory alert check failed: {:?}", e);
                }
            }
            _ = shutdown.cancelled() => {
                info!("Inventory alert worker shutting down");
                break;
            }
        }
    }
}

/// Check all enabled alerts and send notifications when thresholds are crossed.
async fn check_and_send_alerts(
    pool: &PgPool,
    redis: &RedisCache,
    notifications: &crate::notifications::NotificationService,
) -> Result<(), anyhow::Error> {
    // Use a Redis lock to prevent concurrent runs
    let lock_key = RUN_LOCK_KEY;
    let lock_value = Utc::now().timestamp().to_string();
    
    // Try to acquire the lock with a 5-minute TTL
    let mut redis_mut = redis.clone();
    let acquired = redis_mut.set_nx(lock_key, &lock_value, Duration::from_secs(300)).await;
    
    if !acquired {
        info!("Inventory alert check already running, skipping this interval");
        return Ok(());
    }

    // Perform the actual check
    let result = check_alerts(pool, notifications).await;
    
    // Clean up the lock regardless of result
    let _ = redis_mut.delete(lock_key).await;
    
    result
}

/// Check all enabled alerts and send notifications.
async fn check_alerts(
    pool: &PgPool,
    notifications: &crate::notifications::NotificationService,
) -> Result<(), anyhow::Error> {
    // Fetch all alerts that need checking from the materialized view
    let checks: Vec<InventoryAlertCheck> = sqlx::query_as!(
        InventoryAlertCheck,
        r#"
        SELECT 
            event_id,
            remaining_tickets,
            alert_id,
            organizer_id,
            threshold_remaining,
            notification_channels,
            last_alert_at,
            last_alert_remaining
        FROM event_inventory_alert_checks
        ORDER BY remaining_tickets ASC
        "#,
    )
    .fetch_all(pool)
    .await?;

    info!("Checking {} inventory alert configurations", checks.len());

    for check in &checks {
        if let Err(e) = check_alert(check, pool, notifications).await {
            error!(
                event_id = %check.event_id,
                alert_id = %check.alert_id,
                "Failed to check alert: {:?}", e
            );
        }
    }

    Ok(())
}

/// Check a single alert and send notification if threshold crossed.
async fn check_alert(
    check: &InventoryAlertCheck,
    pool: &PgPool,
    notifications: &crate::notifications::NotificationService,
) -> Result<(), anyhow::Error> {
    // Get the alert config to check last alert state
    let alert = sqlx::query_as!(
        EventInventoryAlert,
        "SELECT * FROM event_inventory_alerts WHERE id = $1",
        check.alert_id
    )
    .fetch_one(pool)
    .await?;

    // Check if we've crossed the threshold
    if alert.has_crossed_threshold(check.remaining_tickets) {
        info!(
            event_id = %check.event_id,
            alert_id = %check.alert_id,
            remaining = check.remaining_tickets,
            threshold = alert.threshold_remaining,
            "Threshold crossed, sending alert"
        );

        // Send notifications
        send_alert_notifications(
            &alert,
            check.remaining_tickets,
            notifications,
        ).await?;

        // Update the alert's last alert timestamp and remaining count
        sqlx::query!(
            r#"
            UPDATE event_inventory_alerts
            SET last_alert_at = NOW(),
                last_alert_remaining = $1,
                updated_at = NOW()
            WHERE id = $2
            "#,
            check.remaining_tickets as i32,
            check.alert_id
        )
        .execute(pool)
        .await?;
    } else {
        tracing::debug!(
            event_id = %check.event_id,
            alert_id = %check.alert_id,
            remaining = check.remaining_tickets,
            threshold = alert.threshold_remaining,
            "No threshold crossing"
        );
    }

    Ok(())
}

/// Send notifications via configured channels.
async fn send_alert_notifications(
    alert: &EventInventoryAlert,
    remaining_tickets: i64,
    notifications: &crate::notifications::NotificationService,
) -> Result<(), anyhow::Error> {
    let threshold = alert.threshold_remaining;
    let message = format!(
        "Only {} tickets remaining for your event (threshold: {})",
        remaining_tickets, threshold
    );

    // Send to push channel if configured
    if alert.notification_channels.contains(&"push".to_string()) {
        // TODO: Fetch device tokens for organizer and send push notifications
        // For now, log that we would send a push notification
        tracing::info!(
            event_id = %alert.event_id,
            "Would send push notification to organizer"
        );
    }

    // Send to email channel if configured
    if alert.notification_channels.contains(&"email".to_string()) {
        // TODO: Fetch organizer email and send email notification
        // For now, log that we would send an email
        tracing::info!(
            event_id = %alert.event_id,
            "Would send email notification to organizer"
        );
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_alert_worker_interval() {
        assert_eq!(ALERT_WORKER_INTERVAL_SECS, 60);
    }
}
