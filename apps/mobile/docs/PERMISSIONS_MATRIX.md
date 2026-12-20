# Mobile Permissions and Privacy Matrix

This document maps each platform permission the Agora app requests to the
feature that uses it, when the prompt appears, what happens if the user denies
it, and any relevant iOS/Android differences.

Using any single feature does not require all permissions. The app remains
fully usable for browsing events, purchasing tickets, and managing an account
without granting any of the permissions below.

---

## Permission matrix

| Permission | Used by | Config location | When prompted | Denied behavior |
|---|---|---|---|---|
| **Camera** | QR ticket scanning (gate scanner) | `app.json` → `plugins/expo-camera` | On first scan attempt | Scan feature disabled; user can still view or share ticket as PDF/wallet pass |
| **Location (while in use)** | Nearby events discovery, event map view | `app.json` → `plugins/expo-location` | On first open of map or nearby filter | Map hidden; nearby filter unavailable; full event list still accessible |
| **Push notifications** | Sale alerts, event reminders, organizer announcements | Expo notification config (`app.json` → `plugins/expo-notifications`) | On first sign-in or first event follow | No push alerts delivered; in-app notification inbox still works |
| **Biometrics / Face ID / Fingerprint** | Wallet authentication, quick sign-in | `app.json` → `plugins/expo-local-authentication` | On first wallet action if biometric sign-in is enabled in settings | Falls back to PIN/password; feature not available on devices without biometric hardware |
| **NFC** | Wallet pass reading (iOS only) | `app.json` → `ios.infoPlist.NFCReaderUsageDescription` | On first NFC scan attempt | NFC scan unavailable; QR code scan still works |
| **Bluetooth** | Proximity gate sync (optional organizer hardware) | Android: `app.json` → `android.permissions` | On first use of proximity sync feature | Proximity sync unavailable; standard Wi-Fi/QR sync unaffected |

---

## iOS / Android differences

| Permission | iOS behavior | Android behavior |
|---|---|---|
| **Camera** | Single "Allow / Don't Allow" prompt; re-request via Settings | Runtime permission prompt at first use; can be revoked in Settings |
| **Location** | "While Using / Always / Don't Allow"; app only requests while-in-use | Foreground and background split since Android 10; app only requests foreground |
| **Push notifications** | Explicit opt-in prompt required; no permission = no token registered | Automatic on Android 12 and below; opt-in prompt required on Android 13+ |
| **Biometrics** | `LAContext` via `expo-local-authentication`; Face ID requires `NSFaceIDUsageDescription` | `BiometricPrompt` via `expo-local-authentication`; availability varies by device |
| **NFC** | CoreNFC framework; iOS 11+; not available on iPhone 6 or earlier | Supported on most Android devices; some entry-level devices ship without NFC hardware |
| **Bluetooth** | `NSBluetoothAlwaysUsageDescription` required in `Info.plist` | `BLUETOOTH_SCAN` and `BLUETOOTH_CONNECT` runtime permissions required on Android 12+ |

### Unsupported-device behavior

- **NFC** — On devices without NFC hardware, the NFC scan option is hidden from the UI.
  Ticket check-in falls back to QR code scanning automatically.
- **Biometrics** — On devices with no enrolled biometric or no biometric hardware,
  the biometric sign-in option is hidden. PIN/password remains the only local
  authentication method.
- **Bluetooth** — On devices without Bluetooth, the proximity sync option is not shown.

---

## Privacy considerations

- Location data is used only within the active session for the nearby-events
  query. It is not stored server-side or shared with event organizers.
- Push notification tokens are stored server-side only while the account is
  active. Deleting the account removes the token from the notification service.
- Camera data (QR scan frames) is processed on-device and never transmitted.
- Biometric credentials are never transmitted; authentication happens on-device
  through the OS biometric API.
