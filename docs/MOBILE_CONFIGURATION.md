# Mobile Configuration Reference

This reference records the native application identifiers and deep-link configuration used by the Agora mobile app. The source of truth for Expo-generated native settings is [`apps/mobile/app.json`](../apps/mobile/app.json).

## Platform Identifiers And Links

| Setting | Current value | Source |
|---|---|---|
| Expo URL scheme | `agora` | `expo.scheme` in `apps/mobile/app.json`; handles links such as `agora://...` |
| iOS bundle identifier | `com.agora.events` | `expo.ios.bundleIdentifier` |
| iOS associated domains | `agora.events`, `www.agora.events` | `expo.ios.associatedDomains`; declared as `applinks:<domain>` |
| Android application/package ID | `com.agora.events` | `expo.android.package` |
| Android verified link host | `agora.events` | `expo.android.intentFilters`; HTTPS links under `/events`, `/event`, `/tickets`, and `/ticket` |

The Android intent filter currently lists only `agora.events`. iOS lists both `agora.events` and `www.agora.events`. The app's URL parsing and route behavior live in `apps/mobile/app/_layout.tsx` and the Expo Router routes under `apps/mobile/app/`.

## Website Association Files

The website's canonical files are:

- [`apps/web/public/.well-known/apple-app-site-association`](../apps/web/public/.well-known/apple-app-site-association) for iOS Universal Links. Its `appID` is the Apple Team ID followed by the iOS bundle identifier (`X7V8T8Z8K2.com.agora.events`); its `paths` list controls the URLs eligible to open in the app.
- [`apps/web/public/.well-known/assetlinks.json`](../apps/web/public/.well-known/assetlinks.json) for Android App Links. Its `package_name` must match the Android package ID, and its SHA-256 certificate fingerprint must match the signing certificate used by the distributed app. The checked-in fingerprint is a placeholder and must be replaced for release verification.

The server also contains copies under `server/.well-known/`; keep these aligned if that server path is used to serve the association endpoints. For each hostname, deploy the association file for every platform enabled on that host: AASA for iOS Universal Links and `assetlinks.json` for Android App Links. Serve them at `https://<domain>/.well-known/<filename>`, over HTTPS, without redirects, and with an appropriate JSON content type. Verify the files on the live hostname after deployment. For the current configuration, confirm AASA on both `agora.events` and `www.agora.events`, and Android `assetlinks.json` on `agora.events`.

## Adding A Domain

When adding another domain or hostname:

1. Add `applinks:<domain>` to `expo.ios.associatedDomains` in `apps/mobile/app.json`.
2. Add the HTTPS host and intended path prefixes to `expo.android.intentFilters` if Android should open links from it. Keep the existing paths and hosts that must continue to work.
3. Deploy the AASA and Android `assetlinks.json` association files at that domain's `/.well-known/` path. Confirm the AASA paths cover the routes and the Android package and signing fingerprint are correct.
4. Build and install a new native app version, then validate links on physical iOS and Android devices. Domain association changes are native configuration changes and cannot be validated by merely refreshing Metro in Expo Go.

## Changing An Application Identifier

When changing identifiers, update all matching references before making a release:

- Change `expo.ios.bundleIdentifier` and/or `expo.android.package` in `apps/mobile/app.json`.
- For an iOS bundle ID change, update `appID` in the AASA file to `<APPLE_TEAM_ID>.<new bundle identifier>`.
- For an Android package ID change, update `package_name` in `assetlinks.json`; generate the SHA-256 fingerprint for the actual release signing key and replace the placeholder/current fingerprint.
- Review app-store records, signing/provisioning configuration, and any deployment-specific build configuration that refers to the old identifier.
- Rebuild the native app, deploy the association files, and verify links after the new build is installed. Existing installed builds retain their old identifier.

## Expo Go And Native Builds

| Feature/workflow | Expo Go | Runtime for full testing |
|---|---|---|
| Standard screens, navigation, and API calls | Yes | Expo Go or native development build |
| Camera QR scanning (`expo-camera`) | Supported by Expo Go; camera permission and device availability apply | Expo Go or native development build |
| Biometric authentication (`expo-local-authentication`) | Supported by Expo Go; hardware/enrollment vary by device | Expo Go or native development build |
| NFC reading (`react-native-nfc-manager`) | No; custom native module | Native development build and NFC-capable device |
| Android ticket HCE (`react-native-hce`) | No; custom native module | Android native development build and HCE-capable device; iOS third-party card emulation is not supported |
| BLE scanning/connection (`react-native-ble-plx`) | No; custom native module | Native development build and BLE-capable device |
| Universal Links / App Links with app identifiers | Not a valid test of the installed app's association configuration | Native build installed on a device with the association files deployed |

Build locally from `apps/mobile`:

```bash
npx expo run:android
npx expo run:ios
```

The iOS build requires macOS and Xcode. Rebuild and reinstall when adding or changing native dependencies or native app configuration. The BLE mesh currently has a central scanner but no peripheral advertiser implementation, so BLE mesh peer advertising is not yet a complete end-to-end feature.

If Expo Go reports that a native module is missing, use a native development build. If the native build still reports a missing module after a dependency or configuration change, rebuild/reinstall the native app rather than only clearing Metro's cache.