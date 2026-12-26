# Deep Linking Test Plan

## Test Scenarios

### 1. Valid Event Links

#### iOS Universal Links
| Test Case | Expected Result |
|-----------|-----------------|
| Click `https://agora.events/events/{valid-uuid}` when app is installed | App opens with event details screen |
| Click `https://agora.events/events/{valid-uuid}` when app is not installed | Safari opens with web version of event |
| Click link from Messages app | App opens if installed |
| Click link from Email app | App opens if installed |
| Click link while app is running (background) | App brings to foreground with event details |
| Click link while app is closed | App launches with event details (cold start) |

#### Android App Links
| Test Case | Expected Result |
|-----------|-----------------|
| Click `https://agora.events/events/{valid-uuid}` when app is installed | App opens with event details screen |
| Click `https://agora.events/events/{valid-uuid}` when app is not installed | Chrome opens with web version of event |
| Click link from Messages app | App opens if installed |
| Click link from Email app | App opens if installed |
| Click link while app is running (background) | App brings to foreground with event details |
| Click link while app is closed | App launches with event details (cold start) |

### 2. Malformed Event IDs

#### iOS Universal Links
| Test Case | Expected Result |
|-----------|-----------------|
| Click `https://agora.events/events/invalid-id` | App opens, shows not-found route or discover screen |
| Click `https://agora.events/events/123` | App opens, shows not-found route or discover screen |
| Click `https://agora.events/events/` | App opens, shows discover screen |

#### Android App Links
| Test Case | Expected Result |
|-----------|-----------------|
| Click `https://agora.events/events/invalid-id` | App opens, shows not-found route or discover screen |
| Click `https://agora.events/events/123` | App opens, shows not-found route or discover screen |
| Click `https://agora.events/events/` | App opens, shows discover screen |

### 3. Different URL Formats

| URL Format | Expected Result |
|------------|-----------------|
| `https://agora.events/events/{uuid}` | Opens event details |
| `https://agora.events/event/{uuid}` | Opens event details |
| `agora://events/{uuid}` | Opens event details |
| `agora://event/{uuid}` | Opens event details |

### 4. Edge Cases

| Test Case | Expected Result |
|-----------|-----------------|
| Link with query parameters (e.g., `?ref=web`) | App opens with event details, ignores query params |
| Link with tracking parameters | App opens with event details |
| Multiple slashes (e.g., `//events//{uuid}`) | App handles gracefully |
| Special characters in event ID | App validates and handles appropriately |

### 5. Fallback Scenarios

| Test Case | Expected Result |
|-----------|-----------------|
| App uninstalled, click web link | Web page loads in browser |
| App reinstalled after uninstalling | Links work again with app |
| Domain changes | Need to update app.json and associated files |

## Test Procedure

### iOS Setup
1. Install the app on a physical iOS device
2. Verify the app has Associated Domains enabled
3. Confirm `https://agora.events/.well-known/apple-app-site-association` is accessible
4. Test each scenario from the table above

### Android Setup
1. Install the app on a physical Android device
2. Confirm `https://agora.events/.well-known/assetlinks.json` is accessible
3. Run verification command:
   ```bash
   adb shell am start -a android.intent.action.VIEW -d "https://agora.events/events/{uuid}" com.agora.events
   ```
4. Test each scenario from the table above

### Web Setup
1. Verify `https://agora.events/events/{uuid}` works
2. Verify `https://agora.events/events/invalid-id` shows not-found
3. Verify the web page loads within 5 seconds

## Success Criteria

✅ Valid event links open the matching event detail screen in the app
✅ Malformed IDs show the not-found route or discover screen
✅ Cold-start app launches correctly with event details
✅ Already-open app brings to foreground with event details
✅ Fallback to web works when app is uninstalled
✅ No crashes or errors when handling malformed links

## Known Limitations

1. iOS Simulator doesn't support Universal Links - test on physical device only
2. Android App Links require proper domain verification - must test on physical device
3. links with invalid UUIDs are redirected to discover screen rather than showing an error

## Troubleshooting

### iOS Universal Links not working:
1. Check Associated Domains in Xcode
2. Verify apple-app-site-association is accessible
3. Check server logs for requests to `.well-known/apple-app-site-association`
4. Reinstall the app (Universal Links need re-verification)

### Android App Links not working:
1. Verify SHA256 fingerprint in assetlinks.json
2. Check server logs for requests to `.well-known/assetlinks.json`
3. Run verification command:
   ```bash
   adb shell dpm set-device-owner com.agora.events/.YourDeviceAdminReceiver
   ```
4. Reinstall the app

### Links opening web instead of app:
1. Verify domain association files are accessible
2. Check server configuration (must serve with correct Content-Type)
3. Test with a clean install of the app
