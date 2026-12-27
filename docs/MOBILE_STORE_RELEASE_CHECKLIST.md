# Mobile Store Release Checklist

Maintainer checklist for reviewing an Agora mobile release in App Store Connect and Google Play Console. Complete it for each submission, and verify all metadata and disclosures against the exact release build and the stores' current requirements.

## Release build

- [ ] Confirm the release branch and commit contain the intended changes; run the mobile type check, lint, and tests.
- [ ] Verify the production API endpoint and other release environment settings. Do not ship development URLs or credentials.
- [ ] Confirm the public-facing app name, icon, splash screen, bundle identifier (`com.agora.events`), and Android package (`com.agora.events`).
- [ ] Set the release version in `apps/mobile/app.json`. Set and increment the platform build numbers (`ios.buildNumber` and `android.versionCode`) as required by the release tooling and each store.
- [ ] Build and install the exact release candidate on supported iOS and Android devices; check startup, sign-in, core ticket flows, deep links, and denied-permission behavior.

## Store listing metadata

- [ ] Review the app name, subtitle or short description, full description, keywords, category, and localization for accuracy and consistency.
- [ ] Confirm the listing does not promise functionality that is absent, unavailable in the release, or unsupported in a store region.
- [ ] Verify the app icon, phone/tablet screenshots, and any preview video show the current app and meet each store's latest format and size requirements.
- [ ] Check the age rating/content rating, target audience, ads declaration, and any other audience or content declarations.
- [ ] Confirm the privacy policy URL, support URL, contact details, and any required marketing URL are live, correct, and accessible to reviewers.
- [ ] Provide reviewer instructions and a working demo account or other access path when a feature requires authentication; ensure the instructions do not expose real user data.

## Permissions and privacy disclosures

- [ ] Review permissions requested by the built app, including permissions added by Expo plugins, native dependencies, and SDKs. Compare the iOS usage descriptions and Android merged manifest with the app's actual user-facing behavior.
- [ ] Confirm each permission is necessary, requested at the point of use where appropriate, and explained in plain language. Remove unused permissions and update purpose strings when behavior changes.
- [ ] Check current permission-related behavior in the app, including camera access for ticket scanning, photo-library access for image selection, notifications, and any location features. Verify the release build's actual permission set rather than relying only on this list.
- [ ] Re-audit app code, backend data flows, analytics, advertising, and third-party SDK behavior for every release. Record data collected, purpose, linkage to identity, retention, sharing, and deletion accurately.
- [ ] Complete Apple's App Privacy details and Google's Data safety form from that audit. Include collection or sharing by third parties where required; make the in-app behavior and privacy policy consistent with both declarations.
- [ ] Check whether the release adds tracking, account creation, sensitive data, or account-deletion requirements, and complete any applicable platform declarations and user flows.
- [ ] Verify the privacy policy explains relevant data collection, use, sharing, retention, security, and user choices, and matches the shipped app and store declarations.

## Submission and rollout

- [ ] Select the correct release build and verify its version/build number in each console before submission.
- [ ] Complete required export-compliance, content-rights, encryption, and regional availability questions accurately.
- [ ] Check release notes, phased/staged rollout settings, and supported OS/device availability.
- [ ] Review the final store previews and declarations, submit for review, and monitor review messages and rollout health.
- [ ] Record the submitted version/build numbers and any follow-up actions for maintainers.
