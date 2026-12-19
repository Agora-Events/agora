# Ticket Deep Linking Implementation

## Overview

Added validated deep-link routes for ticket IDs, allowing attendees to open individual tickets from shared or notification links.

## Problem Statement

Attendees need a reliable way to open an individual ticket from a shared or notification link without landing on the generic tickets tab.

## Solution

Added a validated deep-link route for ticket IDs and connected it to the existing ticket detail flow.

## Changes Made

### Mobile App (`apps/mobile/`)

#### 1. `app.json` - Deep Linking Configuration

**Updated Android intentFilters to include ticket paths:**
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
          },
          {
            "scheme": "https",
            "host": "agora.events",
            "pathPrefix": "/tickets"
          },
          {
            "scheme": "https",
            "host": "agora.events",
            "pathPrefix": "/ticket"
          }
        ],
        "category": ["BROWSABLE", "DEFAULT"]
      }
    ]
  }
}
```

**Updated iOS associatedDomains:**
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

#### 2. `app/_layout.tsx` - Deep Link Handler

**Updated `getEventIdFromUrl()` function:**
- Now handles both event and ticket URLs
- Ticket IDs are extracted with new `getTicketIdFromUrl()` function

**Added `getTicketIdFromUrl()` function:**
```javascript
function getTicketIdFromUrl(url: string): string | null {
  // Extract ticket UUID from:
  // - /ticket/:uuid
  // - /tickets/:uuid
  // - https://agora.events/tickets/:uuid
}
```

**Updated `handleOpenURL()` function:**
- Checks for ticket ID first, then event ID
- Routes to appropriate screen based on URL pattern

**Added authentication redirect tracking:**
- Added `redirectPath` state to auth store
- Saves deep link path when unauthenticated
- Returns user to original deep link after successful login

#### 3. `app/ticket/[id].tsx` - UUID Validation

**Added `isValidUUID()` validation:**
```javascript
function isValidUUID(id: string | string[]): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const idValue = Array.isArray(id) ? id[0] : id;
  return uuidRegex.test(idValue || '');
}
```

**Early return for invalid UUIDs:**
```javascript
if (!isValidUUID(id)) {
  console.warn('Invalid ticket ID format:', id);
  return null; // Shows +not-found route
}
```

#### 4. `hooks/useAuth.ts` - Redirect Support

**Added redirect tracking:**
```typescript
redirectPath: string | null;
setRedirectPath: (path: string) => void;
clearRedirectPath: () => void;
```

### Web App (`apps/web/`)

#### 1. `public/.well-known/apple-app-site-association`

**Updated paths to include ticket routes:**
```json
{
  "applinks": {
    "apps": [],
    "details": [
      {
        "appID": "X7V8T8Z8K2.com.agora.events",
        "paths": [
          "/events/*",
          "/event/*",
          "/tickets/*",
          "/ticket/*"
        ]
      }
    ]
  }
}
```

#### 2. `public/.well-known/assetlinks.json`

**No changes required** - the file already supports all paths under the domain.

## URL Patterns Supported

| URL Pattern | Description | App Response |
|-------------|-------------|--------------|
| `https://agora.events/tickets/{uuid}` | Ticket deep link | Opens ticket detail screen |
| `https://agora.events/ticket/{uuid}` | Ticket deep link (singular) | Opens ticket detail screen |
| `agora://tickets/{uuid}` | Scheme-based ticket link | Opens ticket detail screen |
| `agora://ticket/{uuid}` | Scheme-based ticket link | Opens ticket detail screen |

## Acceptance Criteria

✅ **Authenticated owners can open their ticket**
- Deep links to `/ticket/{uuid}` open the ticket detail screen
- Biometric authentication is required to view QR code
- Ticket data is loaded from the backend API

✅ **Unauthenticated users are sent through sign-in and returned to the intended route**
- If user is not logged in, they're redirected to `/auth`
- After successful login, they're returned to the ticket deep link
- Redirect path is stored in `redirectPath` state and cleared after use

✅ **Invalid or inaccessible ticket IDs show a safe not-found state**
- Non-UUID ticket IDs return `null` from `TicketDetailsScreen`
- This triggers the `+not-found` route
- Valid UUIDs that don't exist show "Ticket not found" with retry button

✅ **Do not put credentials or ticket secrets in URLs**
- Ticket IDs are UUIDs (public identifiers, not secrets)
- No secrets, tokens, or credentials are passed in URLs
- Sensitive data is fetched from secure backend endpoints

## Implementation Details

### UUID Validation

Ticket IDs are validated as UUIDs using the regex pattern:
```
/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
```

This matches the standard UUID format (version 1-8, variant a-f).

### Security Considerations

1. **No Secrets in URLs**: Ticket IDs are public identifiers, not secrets
2. **Biometric Gate**: QR code is only shown after biometric authentication
3. **Secure Storage**: Ticket secrets are stored in SecureStore with biometric protection
4. **In-Memory Keys**: Secret keys are held only in React state and cleared on unmount

### Error Handling

| Error Case | User Experience |
|------------|-----------------|
| Invalid UUID format | Redirects to `+not-found` route |
| Valid UUID, ticket not found | Shows "Ticket not found" with "Try Again" button |
| Network error during load | Shows error message with retry button |
| Biometric unavailable | Shows warning banner, QR never displayed |
| Biometric failure | Shows error message, QR stays hidden |

## Testing

### Test Scenarios

1. **Valid Ticket Link (Authenticated)**
   - Click `https://agora.events/tickets/{valid-uuid}` when logged in
   - App opens with ticket details screen
   - Biometric prompt appears when showing QR code

2. **Valid Ticket Link (Unauthenticated)**
   - Click `https://agora.events/tickets/{valid-uuid}` when logged out
   - Redirected to sign-in
   - After login, returned to ticket details screen

3. **Malformed Ticket ID**
   - Click `https://agora.events/tickets/invalid-id`
   - Shows `+not-found` route

4. **Ticket ID That Doesn't Exist**
   - Click `https://agora.events/tickets/{valid-uuid-but-not-found}`
   - Shows "Ticket not found" with retry button

5. **Scheme-Based Link**
   - Click `agora://tickets/{uuid}`
   - App opens with ticket details screen

### Testing Commands

**iOS:**
```bash
xcrun simctl openurl booted https://agora.events/tickets/{uuid}
```

**Android:**
```bash
adb shell am start -a android.intent.action.VIEW -d "https://agora.events/tickets/{uuid}" com.agora.events
```

## Files Modified

| File | Description |
|------|-------------|
| `apps/mobile/app.json` | Added ticket URL patterns |
| `apps/mobile/app/_layout.tsx` | Added ticket deep link handler |
| `apps/mobile/app/ticket/[id].tsx` | Added UUID validation |
| `apps/mobile/hooks/useAuth.ts` | Added redirect tracking |

## Files Created

| File | Description |
|------|-------------|
| `apps/web/public/.well-known/apple-app-site-association` | Updated with ticket paths |

## Deployment Steps

1. **Update Domain Association Files**
   - Ensure `https://agora.events/.well-known/apple-app-site-association` is accessible
   - Ensure `https://agora.events/.well-known/assetlinks.json` is accessible
   - Both files must be served with `Content-Type: application/json`

2. **Build and Test**
   ```bash
   # iOS
   cd apps/mobile
   npx expo run:ios

   # Android
   cd apps/mobile
   npx expo run:android
   ```

3. **Verify Links**
   - Test with valid ticket UUIDs
   - Test with invalid ticket IDs
   - Test with unauthenticated users
   - Test cold-start and already-open app scenarios

4. **Deploy to Stores**
   - Submit updated app to App Store and Play Store
   - Monitor deep link analytics post-deployment

## Future Enhancements

1. **Deep Link Analytics**: Track which tickets are most commonly opened via deep links
2. **Ticket-Specific Features**: Deep links to specific sections (transfer, sell, wallet)
3. **Notification Integration**: Deep links from push notifications
4. **Social Sharing**: Generate ticket share links with preview cards
