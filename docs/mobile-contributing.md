# Mobile Development Contributing Guide

Welcome to the Agora Mobile contributing guide! This guide covers everything you need to know to set up your local development environment, run the mobile app using Expo, connect to the backend server, and execute tests.

For platform identifiers, URL associations, and native-module runtime requirements, see the [mobile configuration reference](./MOBILE_CONFIGURATION.md).

---

## 1. Overview & Architecture

The Agora mobile app is built with:
- **Framework:** React Native with [Expo](https://expo.dev/) (managed workflow)
- **Routing:** [Expo Router](https://docs.expo.dev/router/introduction/) (file-based routing located in `apps/mobile/app/`)
- **Language:** TypeScript
- **State & Hooks:** Custom hooks for Stellar wallet integration, authentication, offline ticket vault, and seating
- **Styling:** React Native `StyleSheet` with shared design tokens from `constants/Colors.ts`

---

## 2. Prerequisites

Before getting started, make sure you have installed:

- **Node.js:** v18.x or later (v20+ recommended)
- **Package Manager:** `pnpm` (version 10+)
- **Mobile Environment (choose one or more):**
   - **Expo Go:** Install the app from the App Store or Google Play for Expo Go-compatible features.
   - **iOS native build:** Requires macOS with Xcode and Xcode Command Line Tools.
   - **Android native build:** Requires Android Studio, Android SDK, and an Android Virtual Device (AVD) or physical device.

---

## 3. Installation & Setup

1. **Clone the repository and install root dependencies:**
   ```bash
   git clone https://github.com/Agora-Events/agora.git
   cd agora
   pnpm install
   ```

2. **Navigate to the mobile app workspace and install packages:**
   ```bash
   cd apps/mobile
   pnpm install
   ```

3. **Configure Environment Variables:**
   Copy the example environment configuration into `.env`:
   ```bash
   cp .env.example .env
   ```
   Set your backend API endpoint in `apps/mobile/.env`:
   ```ini
   EXPO_PUBLIC_API_URL=http://localhost:3001
   ```

---

## 4. Connecting to the Local Backend Server

The mobile app communicates with the Agora backend server. When running locally, configure `EXPO_PUBLIC_API_URL` based on your platform:

| Target Platform | `EXPO_PUBLIC_API_URL` Value | Notes |
|---|---|---|
| **iOS Simulator** | `http://localhost:3001` | Shares localhost directly with macOS host |
| **Android Emulator** | `http://10.0.2.2:3001` | `10.0.2.2` maps to the host machine's loopback interface |
| **Physical Device** | `http://<YOUR_LAN_IP>:3001` (e.g. `http://192.168.1.150:3001`) | Device and development computer must be connected to the same Wi-Fi network; applies to Expo Go and native builds |

The backend API defaults to port `3001` (`PORT` in `server/.env`). Metro is the JavaScript bundler and normally uses port `8081`; these are separate services.

To start the backend server locally (from repository root), with its environment configured as described in [Development Setup](./DEVELOPMENT_SETUP.md):
```bash
cargo run --manifest-path server/Cargo.toml
```

---

## 5. Starting the Expo Development Server

To launch Metro bundler and start the mobile application:

```bash
cd apps/mobile
pnpm start
```

Once Metro is running, press one of the following interactive shortcuts in your terminal:
- `a` — Open in connected **Android Emulator**
- `i` — Open in **iOS Simulator**
- `w` — Open in **Web Browser**
- `r` — Reload the connected app
- `c` — Clear Metro bundler cache

To scan the QR code on a physical device, open **Expo Go** for Expo Go-compatible features. NFC, Android HCE, and BLE require a native development build because their native modules are not included in Expo Go. Build locally with `npx expo run:android` or `npx expo run:ios` from `apps/mobile` (iOS requires macOS/Xcode). Rebuild after native dependency or app-configuration changes. See the [runtime and feature matrix](./MOBILE_CONFIGURATION.md#expo-go-and-native-builds) before choosing a runtime.

---

## 6. Running Tests & Quality Checks

Run all verification scripts from `apps/mobile/`:

### Run Jest Unit Tests
```bash
pnpm test
```
To run tests in watch mode:
```bash
pnpm test -- --watch
```

### Run ESLint
```bash
pnpm lint
```

### Run TypeScript Type Check
```bash
pnpm typecheck
```

---

## 7. Project Structure

```
apps/mobile/
├── app/                  # Expo Router file-based pages and screens
│   ├── (tabs)/           # Bottom tab navigation (Discover, Tickets, Profile)
│   ├── checkout/         # Ticket checkout and waiting room flow
│   ├── create-event/     # Multi-step event creation wizard
│   ├── event/            # Event details screen
│   └── organizer/        # Ticket scanner & gate verification
├── components/           # Reusable UI widgets and feature components
│   └── ui/               # Core atomic primitives (Button, Input, ErrorBoundary)
├── constants/            # Design tokens, theme palettes, and Colors
├── hooks/                # Custom React hooks (useAuth, useTicketCheckout, etc.)
├── services/             # Blockchain, API client, and offline vault services
└── lib/                  # Utilities, CRDT sync, and crypto helpers
```

---

## 8. Troubleshooting Common Issues

### Metro Cache Issues
If you encounter module resolution errors or stale code:
```bash
npx expo start --clear
# or
pnpm start -- --reset-cache
```

### Port Conflicts
If Metro's port 8081 is already in use by another process:
```bash
pnpm start -- --port 8082
```

### Network Request Failures on Physical Device
1. Confirm your computer and phone are connected to the exact same Wi-Fi network.
2. Check firewall settings to ensure incoming connections on backend port 3001 are permitted.
3. Test your computer's LAN IP in your phone's browser: `http://<YOUR_IP>:3001/health`.

### Native module unavailable in Expo Go
Expo Go does not include `react-native-nfc-manager`, `react-native-hce`, or `react-native-ble-plx`. Install and run a native development build (`npx expo run:android` or `npx expo run:ios`) to test those paths. Use a compatible physical device for NFC/HCE hardware tests; HCE is Android-only.

---

## 9. Submitting Pull Requests

1. Create a descriptive feature/fix branch off `main`:
   ```bash
   git checkout -b feat/my-mobile-feature
   ```
2. Verify that type checking, linting, and unit tests pass:
   ```bash
   pnpm typecheck
   pnpm lint
   pnpm test
   ```
3. Commit with concise, descriptive commit messages following the Conventional Commits specification.
4. Open a pull request against `Agora-Events/agora`.
