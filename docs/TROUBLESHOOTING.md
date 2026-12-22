# Troubleshooting & FAQ

This guide collects the most common setup problems contributors hit while working on Agora. Start with the quick fixes below, then use the issue search tips at the end of the file if your error still shows up.

## Quick Fixes

1. Confirm you are using the expected toolchains:
   - Node.js `20+`
   - `pnpm` `10.x` (the repo declares `pnpm@10.28.0` in the root `package.json`)
   - Rust stable from `rustup`
2. Reinstall JavaScript dependencies from the repo root:
   ```bash
   pnpm install
   ```
3. Restart local services after environment changes:
   ```bash
   cd server
   docker compose up -d --force-recreate
   ```
4. Re-run database migrations after pulling schema changes:
   ```bash
   cd server
   sqlx migrate run
   ```
5. Refresh Rust lockfiles and rebuild if Cargo reports stale dependency metadata:
   ```bash
   cd server
   cargo update
   cargo build
   ```
Or for contracts:

```bash
cd contract
cargo update
cargo test
```

Avoid manually editing `Cargo.lock` unless you know exactly why it changed.

## Database Errors

### Error: `Connection refused`

This usually means PostgreSQL is not running or your app is pointing at the wrong host/port.

Try this:

```bash
cd server
docker compose up -d
```

Then verify the defaults from [`server/CONTRIBUTING.md`](server/CONTRIBUTING.md):

- Host: `localhost`
- Port: `5432`
- User: `user`
- Password: `password`
- Database: `agora`

If you changed `.env` values, restart Docker and the backend after updating them.

### Error: `Schema mismatch`

This usually happens after pulling new migrations without applying them locally.

Quick fix:

```bash
cd server
sqlx migrate run
```

If the error persists:

- Check that your local database is the one your backend is actually using.
- Run `sqlx migrate info` to confirm migration state.
- If your local schema is badly out of sync, recreate the local database before running migrations again.

## Rust Errors

### Toolchain version mismatch

If Cargo, rustfmt, or clippy starts failing unexpectedly, make sure you are on the latest stable toolchain:

```bash
rustup update stable
rustup default stable
rustup show
```

If a stale toolchain is cached in your editor or terminal, restart it after updating Rust.

### Error involving `Cargo.lock`

Common examples:

- lockfile needs to be updated
- package version selection failed
- dependency versions differ between crates

Try this from the crate you are working in:

```bash
cd server
cargo update
cargo build
```

## Mobile App (Expo) Troubleshooting

The app is in `apps/mobile`. Run the commands below from that directory unless noted otherwise. The package script is `pnpm start` (`expo start`); Metro uses port `8081` by default. The Rust API server defaults to port `3001`.

### Metro cache or port errors

For stale bundles, unresolved modules after installing dependencies, or unexpected behavior after switching branches, stop Metro with `Ctrl+C`, then restart with a cleared bundler cache:

```bash
pnpm start -- --clear
```

This removes Metro's generated cache only. It does not remove app data, local drafts, ticket data, or the stored wallet key. If port `8081` is occupied, start Metro on another port:

```bash
pnpm start -- --port 8082
```

The API port remains `3001`; changing Metro's port does not change the backend URL.

### Device cannot reach the backend

Start the backend from the repository root with `cargo run --manifest-path server/Cargo.toml`. The server defaults to `3001` and exposes its health endpoint at `/api/v1/health`. Put the host-only URL (do not append `/api/v1`) in `apps/mobile/.env`:

```ini
# iOS Simulator
EXPO_PUBLIC_API_URL=http://localhost:3001

# Android Emulator
EXPO_PUBLIC_API_URL=http://10.0.2.2:3001

# Physical device on the same LAN
EXPO_PUBLIC_API_URL=http://192.168.1.100:3001
```

Check `http://<same-host>:3001/api/v1/health` from the target environment. For a physical device, use the computer's LAN IP, put both devices on the same Wi-Fi, and allow inbound connections to port `3001` through the computer firewall. Restart Metro after changing `.env`.

### Expo Go says a native module is missing

Expo Go contains a fixed set of native modules. `expo-camera` and `expo-secure-store` are included, but this app also depends on native modules such as BLE, NFC, and HCE that Expo Go does not include. Use a native development build for those features:

```bash
cd apps/mobile
pnpm exec expo run:ios
# or
pnpm exec expo run:android
```

Rebuild the development app after adding or changing native dependencies; clearing Metro's cache cannot add native code to Expo Go.

### Camera permission or scanner startup fails

Grant Agora camera access in the device's system settings (iOS: Settings → Agora → Camera; Android: Settings → Apps → Agora → Permissions → Camera), then return to the scanner. If permission was denied permanently, enable it in settings rather than expecting another prompt. Close other apps that may be using the camera and retry. Permission text is configured in `apps/mobile/app.json`; changing native permission configuration requires rebuilding the app.

### Secure storage or wallet key is unavailable

Confirm the app is using a compatible `expo-secure-store` native module. Restart the app after granting device credential or biometric access if requested. Do not clear app storage or uninstall the app as an initial recovery step: those actions can erase the locally stored Stellar secret key, ticket vault contents, and drafts.

If the key is still backed up separately, import it again through the wallet
screen and verify the public `G...` address. Generating or importing a wallet
replaces the key currently stored by the app and does not export or back up the
previous secret automatically. The app currently has no secret-key export or
copy action.

Agora cannot restore a secret key removed from device storage. Never send or
paste the secret key into support channels. Use the public address,
transaction ID, network, and error details instead.

See [Mobile Wallet Key Storage and Recovery](mobile-wallet-recovery.md) for
platform boundaries and recovery procedures. A Metro cache clear does not
remove secure-storage data.

## Blockchain Errors

### RPC connection failures

If Soroban or Stellar commands fail to reach RPC services:

- Confirm your internet connection is available.
- Re-check the values in `contract/.env.devnet`.
- Make sure the network target in your command matches the credentials you configured.
- Retry after verifying the RPC URL is reachable from your machine.

For deployment work, re-read [`contract/README.md`](contract/README.md) and confirm the required variables are set before running `./scripts/deploy_devnet.sh`.

### Local network or devnet setup problems

If contract tests or deployment scripts fail because local network state is missing:

- Rebuild the contracts from `contract/`.
- Confirm the Soroban CLI is installed and on your `PATH`.
- Verify `EVENT_REGISTRY_ID` and `TICKET_PAYMENT_ID` are present before running upgrades.
- If you recently changed env values, open a fresh shell so the new values are picked up.

## pnpm / Node Errors

### Node or pnpm version mismatch

The repo uses `pnpm@10.28.0`. If install commands fail or the lockfile looks incompatible:

```bash
node -v
pnpm -v
```

If needed, switch to a supported Node release and reinstall dependencies:

```bash
pnpm install
```

### Missing peer dependencies

If the frontend fails to build because a peer dependency is missing:

- Run `pnpm install` from the repo root, not from a nested package.
- Make sure you did not skip workspace dependencies.
- If the lockfile changed upstream, remove local `node_modules` folders and reinstall.

## Figma Access

### Restricted design links

If the shared Figma file opens with an access request prompt:

- Confirm you are signed into the correct Figma account.
- Request access directly in Figma.
- Add a short note in your draft PR if design access is blocking implementation.
- Use existing screenshots and merged UI patterns in the repo while waiting for access instead of guessing at brand-new layouts.

Useful links:

- [`README.md`](README.md)
- [`contributor.md`](contributor.md)
- [`apps/web/README.md`](apps/web/README.md)

## Search Existing Issues First

Before opening a new issue or asking a maintainer for help, search existing issues for the exact error text.

GitHub search tips:

1. Search the repository issue list with the full error in quotes.
2. Try a narrower search such as:
   - `is:issue is:open "Connection refused"`
   - `is:issue "Schema mismatch"`
   - `is:issue "Cargo.lock"`
   - `is:issue "peer dependency"`
   - `is:issue "RPC"`
3. If nothing useful appears, search closed issues too, because setup fixes are often already documented there.

When you do ask for help, include:

- the full error message
- the command you ran
- whether you are working in `apps/web`, `server`, or `contract`
- what you already tried from this guide
