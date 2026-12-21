use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

/// Represents an inventory threshold alert configuration for an event.
///
/// Organizers can configure alerts to be notified when the remaining ticket
/// count for an event crosses a specified threshold. Each alert is tied to
/// one event and one organizer, and includes the threshold value, notification
/// preferences, and state tracking to prevent repeated alerts.
///
/// Maps to the `event_inventory_alerts` table in the database.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct EventInventoryAlert {
    /// Unique identifier for this alert configuration (UUID v4).
    pub id: Uuid,
    /// Foreign key referencing the [`super::event::Event`] this alert monitors.
    pub event_id: Uuid,
    /// Foreign key referencing the [`super::organizer::Organizer`] who configured this alert.
    pub organizer_id: Uuid,
    /// Number of remaining tickets that triggers the alert.
    /// For example, if `threshold_remaining` is 10, an alert fires when
    /// remaining tickets drops to 10 or below.
    pub threshold_remaining: i32,
    /// Notification channels to use: `"push"`, `"email"`, or both.
    #[serde(default = "default_channels")]
    pub notification_channels: Vec<String>,
    /// Timestamp when the last alert was sent for this event.
    /// `None` if no alert has been sent yet.
    pub last_alert_at: Option<DateTime<Utc>>,
    /// The remaining ticket count at the time of the last alert.
    /// Used to determine if we've crossed a new threshold.
    pub last_alert_remaining: Option<i32>,
    /// Whether alerts are currently enabled for this event.
    pub is_enabled: bool,
    /// Timestamp when this alert configuration was created.
    pub created_at: DateTime<Utc>,
    /// Timestamp of the last update to this record.
    /// Managed by a DB trigger.
    pub updated_at: DateTime<Utc>,
}

impl EventInventoryAlert {
    /// Returns the current remaining ticket count for this event.
    /// Note: This requires joining with the `events` table to get actual counts.
    pub fn get_current_remaining(&self, total_tickets: i64, minted_tickets: i64) -> i64 {
        total_tickets.saturating_sub(minted_tickets) as i64
    }

    /// Checks if the current inventory has crossed the threshold since the last alert.
    /// Returns `true` if:
    /// - No previous alert was sent (first time crossing)
    /// - The current remaining is below the threshold AND was previously at/below threshold
    /// - The current remaining is above the threshold AND was previously at/above threshold
    /// This prevents repeated alerts for the same threshold crossing.
    pub fn has_crossed_threshold(&self, current_remaining: i64) -> bool {
        if let (Some(last_at), Some(last_remaining)) = (self.last_alert_at, self.last_alert_remaining)
        {
            // We've sent an alert before. Check if we've crossed back over.
            let current_below = current_remaining <= self.threshold_remaining as i64;
            let last_below = last_remaining as i64 <= self.threshold_remaining as i64;
            
            // Only alert if we've crossed from one side to the other
            current_below != last_below
        } else {
            // First time checking - alert if we're at or below threshold
            current_remaining <= self.threshold_remaining as i64
        }
    }
}

fn default_channels() -> Vec<String> {
    vec!["push".to_string()]
}

/// Query result for the background worker to check inventory thresholds.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InventoryAlertCheck {
    /// Event ID
    pub event_id: Uuid,
    /// Current remaining ticket count
    pub remaining_tickets: i64,
    /// Alert configuration ID
    pub alert_id: Uuid,
    /// Organizer ID who configured the alert
    pub organizer_id: Uuid,
    /// Threshold that triggers the alert
    pub threshold_remaining: i32,
    /// Notification channels configured for this alert
    pub notification_channels: Vec<String>,
    /// Last alert timestamp
    pub last_alert_at: Option<DateTime<Utc>>,
    /// Last alert remaining count
    pub last_alert_remaining: Option<i32>,
}

/// Request body for creating/updating an inventory alert.
#[derive(Debug, Deserialize, Serialize)]
pub struct CreateInventoryAlertRequest {
    /// Number of remaining tickets that triggers the alert.
    pub threshold_remaining: i32,
    /// Notification channels to use.
    #[serde(default = "default_channels")]
    pub notification_channels: Vec<String>,
    /// Whether to enable alerts.
    #[serde(default = "default_enabled")]
    pub is_enabled: bool,
}

fn default_enabled() -> bool {
    true
}

/// Response for inventory alert configuration operations.
#[derive(Debug, Serialize, Deserialize)]
pub struct InventoryAlertResponse {
    /// Whether the operation succeeded
    pub success: bool,
    /// Human-readable message
    pub message: String,
    /// The updated alert configuration, if applicable
    pub data: Option<EventInventoryAlert>,
}

impl InventoryAlertResponse {
    pub fn success_with_data(message: &str, alert: EventInventoryAlert) -> Self {
        Self {
            success: true,
            message: message.to_string(),
            data: Some(alert),
        }
    }

    pub fn success_without_data(message: &str) -> Self {
        Self {
            success: true,
            message: message.to_string(),
            data: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_has_crossed_threshold_first_time() {
        let alert = EventInventoryAlert {
            id: Uuid::new_v4(),
            event_id: Uuid::new_v4(),
            organizer_id: Uuid::new_v4(),
            threshold_remaining: 10,
            notification_channels: vec!["push".to_string()],
            last_alert_at: None,
            last_alert_remaining: None,
            is_enabled: true,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        };

        // First check, at or below threshold -> should alert
        assert!(alert.has_crossed_threshold(10));
        assert!(alert.has_crossed_threshold(5));
        // Above threshold -> should not alert
        assert!(!alert.has_crossed_threshold(15));
    }

    #[test]
    fn test_has_crossed_threshold_with_previous_alert() {
        let alert = EventInventoryAlert {
            id: Uuid::new_v4(),
            event_id: Uuid::new_v4(),
            organizer_id: Uuid::new_v4(),
            threshold_remaining: 10,
            notification_channels: vec!["push".to_string()],
            last_alert_at: Some(Utc::now()),
            last_alert_remaining: Some(8), // Previously at 8 (below threshold of 10)
            is_enabled: true,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        };

        // Currently above threshold -> crossed from below to above -> alert
        assert!(alert.has_crossed_threshold(15));

        // Currently below threshold -> already below -> no new alert
        assert!(!alert.has_crossed_threshold(5));

        // Currently at threshold -> already below -> no new alert
        assert!(!alert.has_crossed_threshold(10));
    }

    #[test]
    fn test_has_crossed_threshold_cross_back_over() {
        let alert = EventInventoryAlert {
            id: Uuid::new_v4(),
            event_id: Uuid::new_v4(),
            organizer_id: Uuid::new_v4(),
            threshold_remaining: 10,
            notification_channels: vec!["push".to_string()],
            last_alert_at: Some(Utc::now()),
            last_alert_remaining: Some(12), // Previously at 12 (above threshold of 10)
            is_enabled: true,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        };

        // Currently below threshold -> crossed from above to below -> alert
        assert!(alert.has_crossed_threshold(8));

        // Currently above threshold -> already above -> no new alert
        assert!(!alert.has_crossed_threshold(15));
    }
}
