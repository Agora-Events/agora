# Live Stellar Testnet Smoke-Run Guide

Live Testnet smoke tests execute real transactions against Stellar Testnet and Friendbot. Unlike deterministic unit tests, they are opt-in and require network access.

## Opt-In Settings

- `RUN_STELLAR_SMOKE=1` enables the live suite in `esure-backend/test/testnet-smoke.test.ts`.
- Default deterministic runs leave `RUN_STELLAR_SMOKE` unset so CI and local `npm test` remain offline and deterministic.
- Smoke execution config in `testnet-smoke.test.ts` sets `RUN_TIMEOUT_MS=180000`, `STEP_TIMEOUT_MS=45000`, `MAX_CONCURRENT_RUNS=1`, and `RUN_RATE_LIMIT_MAX=20`.

## Expected Upstream Calls

- **Friendbot**: Funds generated ephemeral Testnet accounts (`generate: true`, `fund: true`) with Testnet XLM.
- **Horizon Testnet**: Submits transactions (`xlm-payment`, `issued-asset-payment`, `missing-trustline`, and inline scenario runs) and queries ledger/account/trustline state.
- **No Mainnet**: All runs are strictly restricted to `network: testnet`.

## Secret Handling

- Never supply or commit real secret seeds.
- Generated Testnet keypairs live only in runner memory for the duration of the run and are redacted from persisted run reports.

## Cleanup & Recovery

- Ephemeral Testnet accounts require no manual cleanup; Testnet resets periodically clear ledger state.
- After a Testnet reset or transient Friendbot throttling, re-run with `RUN_STELLAR_SMOKE=1 npm test -- test/testnet-smoke.test.ts`.
- If a run times out before reaching `passed` or `failed`, inspect `GET /api/v1/runs/:id` and `GET /api/v1/runs/:id/report` for step-level Horizon result codes.
