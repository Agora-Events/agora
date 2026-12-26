# Testnet Safety Checklist for Scenario Authors

Use this checklist before adding or submitting a Scenario Schema v1 definition (`esure-docs/SCENARIOS.md`, `esure-docs/MVP.md`).

## Safety Checklist

- [ ] **Generated identities only**: Every account uses `{ generate: true }`. Do not include hardcoded `S...` secret seeds or imported keys.
- [ ] **Bounded values**: Stay within schema limits (max 10 accounts, 10 assets, 20 steps, 20 assertions, 16 KiB per definition) and use small Testnet amounts (max 7 fractional digits, signed 64-bit stroop range).
- [ ] **Testnet-only endpoints**: Declare `network: testnet` and `schemaVersion: 1`. Mainnet endpoints, arbitrary URLs, and raw XDR envelopes are rejected.
- [ ] **No secret logging**: Never place credentials, tokens, or secret seeds in scenario descriptions, memos, or assertions.
- [ ] **Irreversible actions**: Treat submitted Testnet transactions as public and irreversible on the current Testnet ledger; only use ephemeral generated accounts and test assets.

## Validators & Checks

- Validate definitions without execution via `POST /api/v1/scenarios/validate`.
- Schema and safety rules are enforced by `esure-backend/test/scenario-schema.test.ts`.
- Run `npm run check` in `esure-backend` before opening a pull request.
