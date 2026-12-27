# Mobile App Setup (Expo)

For native module requirements and the app's URL scheme, platform identifiers, and domain association setup, see the [mobile configuration reference](./MOBILE_CONFIGURATION.md).

## Prerequisites

- `Node.js` 18+ and `pnpm`
- `Expo Go` for Expo Go-compatible testing
- `Xcode` on macOS for iOS native builds, or `Android Studio` and the Android SDK for Android native builds

## Install and Run

From the repo root:

```bash
pnpm install
cd apps/mobile
pnpm install
```

## Environment Setup

Create a `.env` file in `apps/mobile` with your backend API URL:

```bash
cd apps/mobile
echo "EXPO_PUBLIC_API_URL=http://localhost:3001" > .env
```

The local backend listens on port `3001` by default (`PORT` in `server/.env`). Set `EXPO_PUBLIC_API_URL` to the backend host only; the app adds `/api/v1` itself. For a full local environment, start the backend as described in [Development Setup](./DEVELOPMENT_SETUP.md).

| Target | `EXPO_PUBLIC_API_URL` |
|---|---|
| iOS Simulator | `http://localhost:3001` |
| Android Emulator | `http://10.0.2.2:3001` (`10.0.2.2` maps to the host machine) |
| Physical device | `http://<YOUR_LAN_IP>:3001` |

Metro is the JavaScript bundler and normally uses port `8081`; it is not the backend API. The API uses port `3001`.

## Start the App

From `apps/mobile`:

```bash
pnpm start
```

This opens the Metro bundler. To run on:

- **iOS Simulator**: Press `i` or select "Run on iOS Simulator"
- **Android Emulator**: Press `a` or select "Run on Android Emulator"
- **Expo Go**: Scan the QR code with the Expo Go app on your phone for features supported by Expo Go

## Choose A Runtime

Expo Go is suitable for the standard React Native screens, navigation, API requests, and Expo SDK modules included in its client, such as the camera-based QR scanner and biometric UI. Device hardware and permissions still affect those features.

Expo Go does not contain this app's custom native modules. Use a native development build to test:

- NFC reading via `react-native-nfc-manager` on organizer devices
- Android HCE ticket emulation via `react-native-hce` (Android only; iOS does not allow third-party card emulation)
- BLE scanning/connection via `react-native-ble-plx`
- Installed-app deep links and iOS Universal Links / Android App Links using this app's identifiers

For a local native build, run from `apps/mobile`:

```bash
npx expo run:android
npx expo run:ios
```

The iOS command requires macOS and Xcode. Use a physical NFC-capable device for NFC hardware testing. After adding or changing a native dependency or native app configuration, rebuild and reinstall the development app; restarting Metro alone does not update native code. The current BLE mesh service supports central scanning but its peripheral advertiser is not implemented, so full peer-to-peer mesh operation is not currently available.

If Expo Go reports a missing native module or fails while loading a screen that imports one, switch to a native development build. To test a deep link, install the native build and ensure the corresponding domain association files are deployed as described in the [mobile configuration reference](./MOBILE_CONFIGURATION.md).

## Running Tests and Lint

```bash
cd apps/mobile
pnpm test        # Run Jest tests
pnpm lint        # Run ESLint
pnpm typecheck   # Run TypeScript type checking
```

## Common Errors and Fixes

### Metro cache issues
If you see strange bundling behavior or errors about modules not found:

```bash
pnpm start -- -c
# or
npx expo start --clear
```

### Metro port already in use
Metro uses port `8081` by default. If it is already in use:

```bash
pnpm start -- --port 8082
```

### Metro doesn't find the app
If Metro can't find the entry point:

```bash
pnpm start -- --reset-cache
```