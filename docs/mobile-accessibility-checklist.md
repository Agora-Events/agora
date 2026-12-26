# Mobile Accessibility Verification Checklist

Use this checklist before merging or releasing mobile UI changes. It complements
the automated mobile type-check, lint, and Jest suite; screen-reader,
dynamic-type, focus, and touch-target checks require manual verification on a
physical device or a platform simulator.

## Test setup

Run the app with:

```bash
cd apps/mobile
pnpm start
```

Use at least one iOS device or simulator and one Android device or emulator
for the flows below. Native permissions, camera behavior, and screen-reader
gestures differ between platforms.

### iOS VoiceOver

1. Enable VoiceOver in Settings > Accessibility > VoiceOver.
2. Practice the one-finger swipe left/right navigation and double-tap activation.
3. Set the system text size in Settings > Accessibility > Display & Text Size.
4. Test at normal text size and at the largest size that remains usable.

### Android TalkBack

1. Enable TalkBack in Settings > Accessibility > TalkBack.
2. Practice the one-finger swipe left/right navigation and double-tap activation.
3. Set font size and display size in Settings > Display > Display size and
   Font size.
4. Test at normal display/font settings and at the largest supported settings.

For both platforms, run the relevant flow once with screen-reader gestures and
once with normal interaction. Do not substitute a simulator-only announcement
inspection for a manual device check.

## General checklist

- [ ] Every interactive control exposes a concise, useful label and has a
  button, link, header, or image role appropriate to the control.
- [ ] Labels describe the action or content rather than a visual position,
  implementation detail, or raw identifier.
- [ ] Hints explain what happens after activation and are used only when the
  label is not enough.
- [ ] Selected, disabled, expanded, and loading states are announced and are
  visually consistent.
- [ ] Screen-reader navigation follows visual and task order. The focus order
  does not jump behind a dialog, modal, camera view, or collapsed section.
- [ ] Tappable controls have at least a 44 x 44 pt target on iOS and a
  48 x 48 dp target on Android. Padding and spacing do not create accidental
  overlapping targets.
- [ ] Text remains visible at enlarged text settings. Labels, hints, buttons,
  cards, and status messages wrap or reflow instead of clipping or overlapping.
- [ ] Long or dynamic values do not hide their full meaning; use a sufficient
  accessible label or expose the value in readable text.
- [ ] Contrast and status are not communicated by color alone. Use text,
  icons, borders, or state attributes together with color.
- [ ] Alerts and errors are identified as alerts or announced through an
  appropriate live region. Announcements occur once, then stop.

## Ticket and group navigation

- [ ] Each ticket card is a single actionable element with event name, date,
  seat or section, and an action hint.
- [ ] Event group headers are announced as buttons and expose expanded or
  collapsed state.
- [ ] Expanding a group exposes the ticket cards in reading order and does not
  unexpectedly move focus.
- [ ] Collapsing a group removes its ticket content from navigation and does
  not leave focus on a hidden child.
- [ ] The grouped/all-tickets view toggle reports its current state and changes
  label or state clearly after activation.
- [ ] Network, loading, refresh, and retry states are understandable without
  visual color or icon-only cues.

## Rotating ticket QR

- [ ] The QR view has an image role and a label such as "Ticket QR code."
- [ ] The refresh hint is understandable and does not read raw QR payload data.
- [ ] QR payload rotation does not repeatedly announce or refocus the QR view.
- [ ] The refresh hint changes only when the actual refresh interval or
  availability changes, not on every payload rotation.
- [ ] Success, failure, and hide/lock actions are reachable by screen-reader
  navigation and have clear labels and hints.
- [ ] The biometric or passcode prompt is not bypassed or dismissed when focus
  moves to or from the QR screen.
- [ ] Large text does not hide the QR container, Hide QR control, or surrounding
  status text.

## Camera and scanner states

Test both the organizer QR scanner and, where available, the NFC gate scanner.

- [ ] The camera permission prompt and denied state explain why camera access is
  needed and provide accessible retry and dashboard actions.
- [ ] If permission is denied permanently, the app directs the user to system
  settings without claiming that another prompt may appear.
- [ ] Camera initialization, permission checking, and hardware error states
  have readable text and are announced when they begin or change.
- [ ] Check-in and check-out controls expose a button role and selected state.
- [ ] Torch and zoom controls expose their current state or current percentage.
- [ ] Manual lookup fields have visible and accessible labels.
- [ ] Scanner success, duplicate, invalid, expired, replay, and network error
  states announce a concise result once.
- [ ] Success or error text remains readable and focusable long enough for a
  screen reader to complete it.
- [ ] The scanner does not repeatedly announce every camera frame or barcode
  candidate while it is waiting.
- [ ] After processing, focus returns to a sensible retry or scanner control;
  it does not remain on a hidden result or stale input.
- [ ] Rejected and accepted scans use text and icon or role/state changes in
  addition to color or haptic feedback.

## Permission prompts and dialogs

- [ ] Native permission prompts preserve an understandable app context and
  explain the purpose of the request.
- [ ] Modal dialogs keep focus inside the dialog while open.
- [ ] Closing or completing a dialog restores focus to the control that opened
  it, or to the next logical task.
- [ ] Destructive actions are clearly labeled and do not rely on color alone.
- [ ] Long legal, wallet, or transfer content scrolls and remains navigable
  under large text.

## Platform differences

Record platform-specific behavior:

| Area | iOS/VoiceOver expectation | Android/TalkBack expectation |
|---|---|---|
| Activation | Double-tap activates a focused control | Double-tap activates a focused control |
| Swipe navigation | Swipe left/right moves through accessibility elements | Swipe left/right moves through accessibility elements |
| Expanded state | "Expanded" or "Collapsed" follows the element label | "Expanded" or "Collapsed" follows the element label |
| Dynamic text | Settings text category scales app text | Font and display size scale app text |
| Permission prompt | Native VoiceOver presentation is used | Native TalkBack presentation is used |
| Touch target | At least 44 x 44 pt | At least 48 x 48 dp |
| Camera controls | Native camera and permission behavior may differ | Native camera and permission behavior may differ |

Some gestures and text scaling are controlled by the operating system and may
not exactly match an Expo development build, simulator, or Expo Go. Physical
devices should be used for the final release check.

## Manual verification evidence

Attach or link evidence in the pull request or release record. A checkbox with
no observation is not sufficient.

Capture:

- app build or commit;
- iOS and Android OS versions;
- device or simulator names;
- VoiceOver or TalkBack enabled and text size used;
- route or feature tested;
- pass/fail for each relevant checklist section;
- observations of labels, roles, state announcements, focus order, and target
  size;
- any clip, overlap, missing announcement, unexpected refocus, or duplicate
  announcement;
- screenshots or a short recording only when they help illustrate a failure.

Do not record secret wallet keys, private QR payloads, ticket identifiers,
attendee personal data, or authentication tokens in evidence.

## Pull request and release workflow

For a mobile pull request:

1. Run `pnpm typecheck`, `pnpm lint`, and `pnpm test` from `apps/mobile`.
2. Complete this checklist for every changed screen or shared interaction.
3. At minimum, verify the normal and large-text states on one iOS and one
   Android configuration.
4. For scanner, QR, dialog, or permission changes, verify both platforms with
   the relevant screen reader enabled.
5. Record evidence in the PR description using the template below.

```text
Mobile accessibility verification
- Commit/build:
- iOS device/OS + text size:
- Android device/OS + font/display size:
- VoiceOver/TalkBack:
- Routes/flows:
- Checklist sections:
- Findings:
- Evidence location:
```

For releases, a release manager should confirm that each changed accessibility
flow has passed or that an explicit exception is listed with an owner and fix
target. CI-only passes do not replace the manual checklist.
