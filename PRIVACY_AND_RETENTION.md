# Privacy and Retention for Reports and Favorites

This document summarizes what data is stored, how long it is retained, how browser state works, and what is excluded from persistence.

## Stored Fields (Backend)

- Run reports (`GET /api/v1/runs/:id` and `GET /api/v1/runs/:id/report`) store run ID, `scenarioId`, `scenarioVersion`, `scenarioSchemaVersion`, `scenarioContentHash`, status, step outcomes, assertion `expected`/`actual` values, and timestamps.
- In default mode (`PERSISTENCE_MODE=disabled`), run reports are kept in memory only.
- When `PERSISTENCE_MODE=published` and `RUN_PERSISTENCE_ENABLED=true` (`esure-docs/PERSISTENCE.md`), reports are persisted in PostgreSQL `runs` and expire from reads after `RUN_RETENTION_MS` (default `3600000` ms / 1 hour, configurable between `60000` and `86400000` ms).

## Browser Storage & Downloads

- The dashboard (`esure-frontend/src/components/dashboard.tsx`) tracks the active run ID in URL state and provides a **Dismiss** (`clearRestoration`) action to clear the active/restored run view.
- Terminal run reports can be downloaded as JSON (`esure-run-<id>.json`) via `GET /api/backend/api/v1/runs/:id/report`.
- Saved/favorite scenario selections in the browser stay local to client state and contain no credentials or Stellar secret keys.

## Secret Exclusions

- Stellar secret seeds and private keys are never stored in PostgreSQL run reports, downloaded JSON reports, or browser storage.
- Ephemeral signing keys exist only in backend memory during run execution and are redacted prior to JSON serialization.
