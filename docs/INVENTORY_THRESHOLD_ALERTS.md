# Inventory Threshold Alerts

## Overview

This feature allows event organizers to configure inventory thresholds and receive notifications when remaining tickets cross those thresholds. This prevents organizers from missing events that are close to selling out while away from the dashboard.

## Acceptance Criteria

- ✅ Organizers can configure an inventory threshold for their events
- ✅ Avoid repeated alerts for the same threshold crossing
- ✅ Respect notification permission and user preferences
- ✅ Make threshold state editable
- ✅ Coordinate event inventory and notification delivery with the backend

## Architecture

### Backend (Rust)

#### Database Schema

Added `event_inventory_alerts` table:
- `id` - UUID primary key
- `event_id` - Foreign key to events
- `organizer_id` - Foreign key to organizers  
- `threshold_remaining` - Number of tickets remaining that triggers alert
- `notification_channels` - Array of channels: 'push', 'email'
- `last_alert_at` - Timestamp of last alert (for deduplication)
- `last_alert_remaining` - Remaining count at last alert
- `is_enabled` - Whether alerts are enabled

Materialized view `event_inventory_alert_checks`:
- Pre-computes current inventory and alert state
- Filters enabled alerts for upcoming events
- Indexes for efficient threshold checking

#### API Endpoints

**POST `/api/v1/events/:id/inventory-alert`**
- Creates or updates inventory alert configuration
- Request body:
  ```json
  {
    "threshold_remaining": 10,
    "notification_channels": ["push", "email"],
    "is_enabled": true
  }
  ```
- Response:
  ```json
  {
    "success": true,
    "message": "Inventory alert configured (threshold: 10 tickets remaining)",
    "data": {
      "id": "uuid",
      "event_id": "uuid",
      "organizer_id": "uuid",
      "threshold_remaining": 10,
      "notification_channels": ["push", "email"],
      "last_alert_at": null,
      "last_alert_remaining": null,
      "is_enabled": true,
      "created_at": "2024-01-01T00:00:00Z",
      "updated_at": "2024-01-01T00:00:00Z"
    }
  }
  ```

**GET `/api/v1/events/:id/inventory-alert`**
- Returns current alert configuration for the organizer's event
- Requires organizer authentication

#### Background Worker

`inventory_alert_worker.rs`:
- Runs every 60 seconds
- Uses Redis lock to prevent concurrent runs
- Queries materialized view for all enabled alerts
- Checks if remaining tickets have crossed threshold
- Sends notifications via configured channels
- Updates `last_alert_at` and `last_alert_remaining` after sending

Deduplication logic:
- Only alerts when crossing from one side of threshold to the other
- If previously at/below threshold and now above → alert
- If previously above threshold and now at/below → alert
- If already on same side → no alert

### Mobile App (TypeScript/Expo)

#### Notification Handling

- Register for Expo push notifications
- Store device tokens on server
- Handle incoming push notifications
- Show in-app notification when alert received

#### Organizer Settings UI

Add to organizer dashboard/settings screen:
- Toggle alerts on/off per event
- Set threshold (e.g., 10, 25, 50 tickets remaining)
- Select notification channels (push, email)
- View last alert time and remaining count

#### Hook Integration

- `useOrganizerInventoryAlerts` hook
- Fetches alert configurations for organizer's events
- Provides methods to configure alerts

### Web App (Next.js)

#### API Layer

- `/api/events/:id/inventory-alert` route
- Client-side hook for fetching/updating alert config

#### Settings UI

- Organizer dashboard alert settings
- Threshold selector
- Channel preferences
- Alert history

## Implementation Details

### Deduplication Strategy

The system prevents repeated alerts by tracking:
1. `last_alert_at` - When the last alert was sent
2. `last_alert_remaining` - Remaining count at that time

Alert logic:
```typescript
function hasCrossedThreshold(currentRemaining: number): boolean {
  if (!lastAlertAt || lastAlertRemaining === undefined) {
    // First time checking - alert if at or below threshold
    return currentRemaining <= thresholdRemaining;
  }
  
  const currentBelow = currentRemaining <= thresholdRemaining;
  const lastBelow = lastAlertRemaining <= thresholdRemaining;
  
  // Only alert if we've crossed from one side to the other
  return currentBelow !== lastBelow;
}
```

### Notification Channels

**Push (Expo)**:
- Store organizer device tokens in database
- Send via Expo push service
- Show notification in mobile app

**Email**:
- Store organizer email preference
- Send via SMTP provider
- Include event details and link to dashboard

### Error Handling

- Failed notifications are logged but don't fail the check
- Worker continues processing other alerts
- Failed pushes may be retried by Expo (best-effort)

## Testing

### Backend Tests

1. **Unit Tests**:
   - `has_crossed_threshold` logic
   - Alert creation/update
   - Deduplication scenarios

2. **Integration Tests**:
   - Alert fires when crossing threshold
   - Alert doesn't fire for same side crossing
   - Redis lock prevents concurrent runs

### Mobile Tests

1. **Component Tests**:
   - Settings screen renders correctly
   - Threshold input validation
   - Channel toggles work

2. **Integration Tests**:
   - Alert configuration persists
   - Notification received on device
   - App shows notification

## Future Enhancements

1. **Multiple Thresholds**: Support multiple thresholds per event (e.g., 100, 50, 10 remaining)
2. **Alert Schedules**: Configure alert frequency (e.g., only once per day)
3. **Advanced Notification**: Include event details, image, CTA buttons
4. **Webhook Integration**: Send alerts to external systems
5. **Analytics**: Track which alerts led to ticket sales
6. **A/B Testing**: Test different threshold values

## Migration Plan

1. Run database migration: `20261219000001_add_event_inventory_alerts.sql`
2. Deploy backend with new endpoints and worker
3. Test alert configuration via API
4. Deploy mobile app updates with UI
5. Enable alert worker in production
6. Monitor alert delivery metrics

## Rollback Plan

If issues occur:
1. Disable alert worker by removing spawn from routes
2. Database changes are additive (can keep table)
3. Mobile app updates can be rolled back via version
4. No data migration needed to rollback

## Monitoring

Key metrics to track:
- Number of active alerts configured
- Alert send success rate
- Average time from crossing threshold to alert
- Organizers with alerts disabled
- Events with no alerts configured

## Security Considerations

- Alert configuration requires organizer authentication
- Organizers can only configure alerts for their own events
- Notification channels respect organizer preferences
- No sensitive data in notifications
- Redis lock prevents resource exhaustion
