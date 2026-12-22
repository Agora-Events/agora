-- Event inventory threshold alerts (Issue: #InventoryThresholdAlerts)
--
-- Allows event organizers to configure inventory thresholds and receive
-- notifications when remaining tickets cross those thresholds.
-- Prevents repeated alerts by tracking the last threshold crossed.

-- Table to store organizer preferences for inventory alerts on specific events
CREATE TABLE IF NOT EXISTS event_inventory_alerts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    organizer_id UUID NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
    -- Threshold in number of tickets remaining that triggers an alert
    threshold_remaining INTEGER NOT NULL CHECK (threshold_remaining >= 0),
    -- Notification preference: 'push', 'email', or 'both'
    notification_channels TEXT[] NOT NULL DEFAULT ARRAY['push'],
    -- When was the last alert sent for this event (to prevent repeats)
    last_alert_at TIMESTAMPTZ,
    -- When the last alert was sent, what was the remaining count?
    last_alert_remaining INTEGER,
    -- Whether alerts are enabled for this event
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Prevent duplicate configurations
    CONSTRAINT event_inventory_alerts_event_organizer_key UNIQUE (event_id, organizer_id)
);

-- Index for quick lookups by event
CREATE INDEX IF NOT EXISTS idx_event_inventory_alerts_event 
    ON event_inventory_alerts(event_id);

-- Index for quick lookups by organizer
CREATE INDEX IF NOT EXISTS idx_event_inventory_alerts_organizer 
    ON event_inventory_alerts(organizer_id);

-- Trigger to update updated_at timestamp
CREATE TRIGGER update_event_inventory_alerts_updated_at
    BEFORE UPDATE ON event_inventory_alerts
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- Materialized view for quick inventory threshold checks
-- This view pre-computes the current remaining tickets and last alert state
-- for all enabled alerts, so the background worker can query it efficiently.
CREATE MATERIALIZED VIEW IF NOT EXISTS event_inventory_alert_checks AS
SELECT 
    e.id AS event_id,
    e.total_tickets,
    e.minted_tickets,
    e.total_tickets - e.minted_tickets AS remaining_tickets,
    a.id AS alert_id,
    a.organizer_id,
    a.threshold_remaining,
    a.notification_channels,
    a.last_alert_at,
    a.last_alert_remaining
FROM events e
JOIN event_inventory_alerts a ON e.id = a.event_id
WHERE a.is_enabled = TRUE
  AND e.is_flagged = FALSE
  AND e.start_time > NOW()  -- Only upcoming events
WITH DATA;

-- Index for the materialized view
CREATE INDEX IF NOT EXISTS idx_event_inventory_alert_checks_remaining 
    ON event_inventory_alert_checks(remaining_tickets);

CREATE INDEX IF NOT EXISTS idx_event_inventory_alert_checks_threshold 
    ON event_inventory_alert_checks(threshold_remaining);

-- Refresh function for the materialized view
CREATE OR REPLACE FUNCTION refresh_event_inventory_alert_checks()
RETURNS TRIGGER AS $$
BEGIN
    REFRESH MATERIALIZED VIEW event_inventory_alert_checks;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Trigger to refresh the materialized view when events or alerts change
CREATE TRIGGER refresh_event_inventory_alert_checks_trigger
    AFTER INSERT OR UPDATE OR DELETE ON event_inventory_alerts
    FOR EACH STATEMENT EXECUTE PROCEDURE refresh_event_inventory_alert_checks();

CREATE TRIGGER refresh_event_inventory_alert_checks_events_trigger
    AFTER INSERT OR UPDATE OR DELETE ON events
    FOR EACH STATEMENT EXECUTE PROCEDURE refresh_event_inventory_alert_checks();
