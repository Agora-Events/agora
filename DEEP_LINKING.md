# Deep Linking Implementation for Agora Events

## Overview

This document describes the implementation of Android App Links and iOS Universal Links for Agora Events, allowing attendees to open event details directly from shared URLs.

## URL Structure

### Web URLs
- Format: `https://agora.events/events/{event-uuid}`
- Example: `https://agora.events/events/a1b2c3d4-e5f6-7890-abcd-ef1234567890`

### Mobile Deep Links
- Scheme-based: `agora://events/{event-uuid}`
- Universal Links: `https://agora.events/events/{event-uuid}`

## Implementation Details

### Mobile App Configuration

#### 1. app.json Configuration

The mobile app's `app.json` has been updated with:

- **Bundle Identifier**: `com.agora.events`
- **Scheme**: `agora`
- **Associated Domains**:
  - `applinks:agora.events`
  - `applinks:www.agora.events`

#### 2. Android App Links

Android App Links are configured via intent filters in `app.json`:

```json
{
  "android": {
    "package": "com.agora.events",
    "intentFilters": [
      {
        "action": "VIEW",
        "autoVerify": true,
        "data": [
          {
            "scheme": "https",
            "host": "agora.events",
            "pathPrefix": "/events"
          },
          {
            "scheme": "https",
            "host": "agora.events",
            "pathPrefix": "/event"
          }
        ],
        "category": ["BROWSABLE", "DEFAULT"]
      }
    ]
  }
}
```

#### 3. iOS Universal Links

iOS Universal Links are configured via associated domains in `app.json`:

```json
{
  "ios": {
    "bundleIdentifier": "com.agora.events",
    "associatedDomains": [
      "applinks:agora.events",
      "applinks:www.agora.events"
    ]
  }
}
```

### Web App Configuration

#### 1. apple-app-site-association

The web app serves the `apple-app-site-association` file at:
```
https://agora.events/.well-known/apple-app-site-association
```

This file associates the domain with the iOS app and defines which paths should open in the app.

#### 2. assetlinks.json

The web app serves the `assetlinks.json` file at:
```
https://agora.events/.well-known/assetlinks.json
```

This file verifies the Android app's digital asset links.

### Code Changes

#### 1. app/_layout.tsx

Updated the root layout to handle deep links:

- Added `expo-linking` integration
- Implemented `getEventIdFromUrl()` function to parse event IDs from various URL patterns
- Handles both mobile (`/event/:uuid`) and web (`/events/:uuid`) patterns
- Supports both scheme-based links (`agora://`) and universal links (`https://`)

#### 2. Event ID Validation

Event IDs are validated as UUIDs using the regex pattern:
```
/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
```

If a malformed ID is detected, users are redirected to the discover screen.

## Deployment Steps

### 1. Domain Setup

Ensure your domain is properly configured:

#### For iOS:
1. Add `applinks:agora.events` to your app's Associated Domains capability
2. Ensure `https://agora.events/.well-known/apple-app-site-association` is accessible
3. Verify the file is served with `Content-Type: application/json`

#### For Android:
1. Ensure `https://agora.events/.well-known/assetlinks.json` is accessible
2. The file must be served with `Content-Type: application/json`
3. Update the SHA256 fingerprint in `assetlinks.json` with your app's signing key

### 2. Build Configuration

#### iOS:
```bash
npx expo run:ios
```

Ensure the `agora.events` domain is added to your app's Associated Domains in Xcode.

#### Android:
```bash
npx expo run:android
```

The intent filters are automatically added during build.

### 3. Testing

#### Test iOS Universal Links:
1. Build and install the app on a physical device
2. Send a test link via Messages: `https://agora.events/events/{event-uuid}`
3. Tap the link - the app should open with the event details
4. Test with a cold start and when the app is already open

#### Test Android App Links:
1. Build and install the app on a physical device
2. Send a test link via Messages or Email
3. Tap the link - the app should open with the event details
4. Test with a cold start and when the app is already open

#### Test Fallback:
1. Uninstall the app
2. Click the same link - should open in the web browser
3. Install the app again - links should now open in the app

### 4. Verification

#### iOS Verification:
1. Open Terminal and run:
   ```bash
   xcrun simctl openurl booted https://agora.events/events/{event-uuid}
   ```
2. The app should open if Universal Links are properly configured

#### Android Verification:
1. Open Terminal and run:
   ```bash
   adb shell am start -a android.intent.action.VIEW -d "https://agora.events/events/{event-uuid}" com.agora.events
   ```
2. The app should open if App Links are properly configured

## Fallback Behavior

If the app is not installed:

1. iOS: Opens the link in Safari
2. Android: Opens the link in Chrome

The web app at `https://agora.events/events/{event-uuid}` serves as the fallback, displaying the same event details.

## Error Handling

### Malformed Event IDs
- If an invalid UUID is detected, users are redirected to the discover screen
- The app does not crash or show an error screen

### Missing Event
- If the event ID is valid but the event doesn't exist, the web app shows a "Not Found" page
- On mobile, the event detail screen should handle this case gracefully

## Additional Considerations

### Dynamic Links (Optional)
For more advanced features like attribution and analytics, consider implementing Firebase Dynamic Links or Expo's Linking API extensions.

### Testing with Different URL Formats

Test the following URL formats:
1. Web format: `https://agora.events/events/{event-uuid}`
2. Short format: `https://agora.events/event/{event-uuid}`
3. Scheme-based: `agora://events/{event-uuid}`

### Performance

- Deep link parsing happens in `app/_layout.tsx` before the app renders
- The initial URL check is performed once on app launch
- Event listeners are properly cleaned up on unmount

## Future Enhancements

1. **Analytics**: Track deep link conversions and source attribution
2. **Content-Specific Links**: Support links to specific sections within an event (e.g., tickets, map)
3. **Social Integration**: Generate social media-friendly links with preview cards
4. **Push Notifications**: Link directly to events when users tap notification cards
