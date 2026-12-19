# Agora Events Deep Linking

This document provides a quick overview of the deep linking implementation for Agora Events.

## What Changed

### Mobile App (React Native with Expo)

1. **Updated `app.json`**: Added deep linking configuration for Android App Links and iOS Universal Links
2. **Updated `app/_layout.tsx`**: Added deep link handling with `expo-linking`
3. **Updated `app/event/[id].tsx`**: Added UUID validation for event IDs

### Web App

1. **Added `public/.well-known/apple-app-site-association`**: iOS Universal Links configuration
2. **Added `public/.well-known/assetlinks.json`**: Android App Links verification

## How to Test

### 1. Build and Install the App

```bash
# iOS
cd apps/mobile
npx expo run:ios

# Android
cd apps/mobile
npx expo run:android
```

### 2. Test iOS Universal Links

1. Open Safari on your iOS device
2. Navigate to: `https://agora.events/events/{event-uuid}`
3. The app should open automatically
4. If not, check that:
   - The app has Associated Domains enabled
   - The `apple-app-site-association` file is accessible at `https://agora.events/.well-known/apple-app-site-association`

### 3. Test Android App Links

1. Open Chrome on your Android device
2. Navigate to: `https://agora.events/events/{event-uuid}`
3. The app should open automatically
4. If not, check that:
   - The `assetlinks.json` file is accessible at `https://agora.events/.well-known/assetlinks.json`
   - The SHA256 fingerprint matches your app's signing key

### 4. Test Malformed IDs

Click links with invalid event IDs:
- `https://agora.events/events/invalid-id` → Should redirect to discover
- `https://agora.events/events/123` → Should redirect to discover

## Domain Configuration Required

For deep linking to work, you need to:

### iOS
1. Add Associated Domains to your app's capabilities in Xcode
2. Ensure `https://agora.events/.well-known/apple-app-site-association` is accessible
3. The file must be served with `Content-Type: application/json`

### Android
1. Ensure `https://agora.events/.well-known/assetlinks.json` is accessible
2. Update the SHA256 fingerprint in the file with your app's signing key
3. The file must be served with `Content-Type: application/json`

## Files Created/Modified

| File | Purpose |
|------|---------|
| `apps/mobile/app.json` | Deep linking configuration |
| `apps/mobile/app/_layout.tsx` | Deep link handler |
| `apps/mobile/app/event/[id].tsx` | UUID validation |
| `apps/web/public/.well-known/apple-app-site-association` | iOS config |
| `apps/web/public/.well-known/assetlinks.json` | Android config |
| `DEEP_LINKING.md` | Detailed documentation |
| `DEEP_LINKING_TESTS.md` | Test plan |

## Next Steps

1. Update the SHA256 fingerprint in `assetlinks.json` with your app's signing key
2. Test on physical devices (not simulator)
3. Verify domain association files are accessible
4. Deploy updated app to the App Store and Play Store
5. Monitor deep link analytics after deployment
