# Mobile App

Expo / React Native client for the organizer and attendee experience.

See the [Mobile Organizer Guide](../../docs/mobile-organizer-guide.md) for
organizer setup, staking, event selection, ticket scanning, live metrics,
and offline gate operations.

See [Mobile Wallet Key Storage and Recovery](../../docs/mobile-wallet-recovery.md)
before generating, importing, resetting, or uninstalling an Agora wallet.

See [Mobile Accessibility Verification Checklist](../../docs/mobile-accessibility-checklist.md)
before merging or releasing mobile UI changes.

## Organizer dashboard metrics

The organizer dashboard (`app/organizer/dashboard.tsx`) displays live scan velocity and gate metrics for the currently selected event.

### Time window filtering

Organizers can select a time window (e.g. last 15 minutes, last hour, full event) for the scan velocity chart and gate metrics. The active range is labeled in the UI next to the metrics.

**Filtering is client-side.** The dashboard fetches the event's scan/gate data via `lib/organizerApi.ts` and filters it locally by timestamp against the selected window. No backend query parameter is required for this feature; if the dataset grows large enough that client-side filtering becomes a performance concern, a `from`/`to` query parameter can be added to the organizer metrics endpoint later without changing the UI contract.

### Behavior notes

- Switching events clears the previous event's metrics before the new event's data loads, so data from a previously selected event is never mixed into the current view.
- If the selected window contains no scans or gate activity, the metrics show an explicit empty state instead of stale or zero-filled values.
