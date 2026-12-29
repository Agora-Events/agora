# Push Notification Credentials and Local Testing

The Agora mobile app sends push notifications through Expo's push service.
Expo handles routing to APNs (iOS) and FCM (Android) so you do not need to
configure platform credentials directly for local development.

---

## Required identifiers and credentials

### Expo project

| Item | Where to find / set it |
|---|---|
| `expo-project-id` (UUID) | Expo dashboard → Project settings |
| `EXPO_ACCESS_TOKEN` | Expo dashboard → Account settings → Access tokens (only required if the project enables enhanced push security) |

Set `EXPO_ACCESS_TOKEN` as an environment variable on the backend server if
enhanced security is enabled. The backend `push.rs` provider reads this value at
startup and includes it as a bearer token in requests to `exp.host`. If the
variable is absent or empty the provider omits the header, which is correct for
projects that do not use enhanced security.

### iOS (APNs) — production only

For production builds, Expo needs an APNs key or certificate registered in the
Expo dashboard. You do not need to supply these for local development or Expo Go
testing. If you are preparing a production release, follow the
[Expo APNs guide](https://docs.expo.dev/push-notifications/push-notifications-setup/#ios)
to upload a `.p8` key from your Apple Developer account.

### Android (FCM) — production only

Expo manages FCM internally for Expo Go and development builds. For a standalone
production build, upload a `google-services.json` from the Firebase console to
the Expo dashboard under **Credentials → Android**. Do not commit
`google-services.json` to the repository; it contains a server key.

---

## Permission prompts and token registration

1. When a user first signs in (or follows their first event), the app calls
   `expo-notifications` to request permission.
2. On iOS 13+ and Android 13+ the OS shows a system dialog. The user must
   grant permission before a token is issued.
3. If permission is granted, `expo-notifications` returns an Expo push token
   (`ExponentPushToken[...]`). The app sends this token to the backend, which
   stores it against the user account for future deliveries.
4. If permission is denied, no token is registered and no push notifications
   are delivered. The in-app notification inbox still works.

---

## Development testing (no production credentials required)

### Option 1 — Expo Go / development build on a physical device

1. Run `npx expo start` and open the app on a physical device via Expo Go or
   a development build.
2. Grant notification permission when prompted.
3. Retrieve the device's Expo push token from the app's debug screen or by
   logging `(await Notifications.getExpoPushTokenAsync()).data` in the app.
4. Send a test notification using the [Expo push tool](https://expo.dev/notifications):
   paste the token and submit. No backend credentials are needed for this step.

### Option 2 — Backend integration test

Set the following environment variable on the local backend server:

```
EXPO_ACCESS_TOKEN=    # leave empty unless the project uses enhanced security
```

The server will POST to `https://exp.host/--/api/v2/push/send` for every
notification. Push failures are logged and do not fail the triggering request,
so you can confirm delivery by checking backend logs for
`"expo push: status=ok"` lines.

### Option 3 — Expo CLI send

```bash
npx expo-push-notifications-tester
```

Or use the REST endpoint directly:

```bash
curl -X POST https://exp.host/--/api/v2/push/send \
  -H "Content-Type: application/json" \
  -d '{"to":"ExponentPushToken[YOUR_TOKEN]","title":"Test","body":"Hello"}'
```

---

## Separating local/test setup from production

| Concern | Local / test | Production |
|---|---|---|
| Expo token | Physical device via Expo Go | Same token format; issued by Expo in production build |
| APNs credentials | Not required; Expo handles them via Expo Go | `.p8` key uploaded to Expo dashboard |
| FCM credentials | Not required | `google-services.json` uploaded to Expo dashboard |
| `EXPO_ACCESS_TOKEN` | Not set (or set to empty) | Set only if enhanced push security is enabled on the project |
| Notification delivery confirmation | Check backend logs or Expo push receipts API | Expo push receipts API or Expo dashboard delivery log |
