-- Cross-device saved events (Issue #1902)
CREATE TABLE IF NOT EXISTS saved_events (
    user_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_events_user_saved_at
    ON saved_events (user_id, saved_at DESC);
