# Tormie Web on Android · 2026-12-21

Handoff for the Android pass. The repository has no native Android app; Android coverage is the Web/installed-PWA client in Chrome on an emulator. Synthetic local accounts and local service only. No external provider or speech service was used.

## Environment

| Component | Value |
| --- | --- |
| Emulator | `Pixel_10_API_36`, Android 16 (API 36), 1080 × 2424, 420 dpi |
| Browser | Chrome 133.0.6943.137, `412 × 820` CSS px portrait, `924 × 308` landscape |
| Service | `scripts/serve.mjs` with `TORMIE_LOCAL_SERVICE=1` and `TORMIE_DATA_DIR` on the external SSD |
| Transport | `adb reverse tcp:4173 tcp:4173`; Chrome DevTools over `adb forward tcp:9222 localabstract:chrome_devtools_remote` |
| Toolchain | Android SDK and emulator on `/Volumes/DataSSD/AndroidSDK`; env loaded from `android-env.sh` |

## Verified journeys

| Journey | Result |
| --- | --- |
| Sign-up and guide | Created a synthetic account through the sign-in screen. The desktop workspace mounted with `[data-desktop-application]`, no console or page errors, and no horizontal overflow. "Skip for now" completes onboarding and opens the conversation pane (`account-onboarding.mjs:55`), which is a full-height pane on a narrow viewport, not a layout failure. |
| Notes write and reload | Opened the composer, typed Chinese text into the Vditor contenteditable, saved with `POST /api/v1/library/captures`, saw one record with the exact text and no overflow. Reloading kept the record. |
| Offline save and outbox | Set the page offline, typed and saved: the note was kept on the device (`Saved on this device.`), a "1 pending save on this device" queue entry appeared with Retry/Download controls, and the composer cleared. Reloading offline kept the sign-in and showed the recovery screen ("Tormie could not be reached. Your sign-in has been kept…"). Reconnecting and pressing "Try again" synced the queued note once with the same original; the account showed both notes after another reload. |
| Conversation send | Typed and sent a message online: `POST /api/v1/messages`, bubble shown, status "Message saved to your account." Sent another message offline: saved on device with "Account delivery did not finish… Retry uses the same original." Reconnecting auto-flushed one `POST /api/v1/messages` and displayed the offline message in the thread. |
| Landscape and dark layout | Real device rotation to landscape (924 × 308 CSS px) showed the expanded rail with Notes, Chat, Library and account; no horizontal overflow. The Web workspace is light-theme only on these surfaces (no `prefers-color-scheme` rules for the desktop workspace), so dark rendering was not accepted as a supported surface. |

## Keyboard fix

Before: opening the conversation composer auto-focused its textarea and raised the Gboard keyboard. The layout viewport stayed 820 px while the visual viewport shrank to 508 px and panned by 243 px, so the composer's action row (including Send) sat behind the keyboard and only the textarea line remained visible.

Change: [index.html](../apps/web/index.html) now declares `interactive-widget=resizes-content` on the viewport meta. On Android Chrome the layout viewport resizes with the keyboard. Verified on the emulator with real screenshots: with the keyboard open, `innerHeight` and `visualViewport.height` both become 508, the conversation dialog is 412 × 508, and the Send button is at `y=441..485`, fully above the keyboard. The Notes composer likewise keeps the editor, toolbar and Save button visible above the keyboard when it is open.

Regression: [conversation-layout](../tests/web/conversation-layout.test.cjs) now asserts the served viewport meta declares `interactive-widget=resizes-content` and checks the conversation composer at a 390 × 420 keyboard-height viewport in Chromium and WebKit. The focused test passed 2/2.

## Reconnect notice

After an offline request failed, the desktop status at the bottom of Notes kept showing `Cannot reach Tormie. Your unsaved words are still in this open tab.` even after the connection returned and the queued note synced. [desktop-application](../apps/web/desktop-application.mjs) now clears that exact offline notice when the `online` resume path runs, before refreshing notes, library, Agents and the delivery queue; a later failed request can still report the notice again. Regression: [desktop-application tests](../tests/web/desktop-application.test.cjs) cover the offline capture resuming once and the notice clearing after reconnect (2 focused pass).

## Checks run

- `npm run check` passed.
- `node --test --test-name-pattern 'full conversations align' tests/web/conversation-layout.test.cjs`: 2 passed (Chromium, WebKit).
- `node --test tests/web/compact-composer.test.cjs`: 7 passed.
- `node --test tests/web/account-conversation.test.cjs`: 122 passed.
- Real-device checks above used ADB taps/screenshots and Playwright over Chrome DevTools; device screenshots stay under ignored `.local/` files.

## Gaps and limits

- No physical Android device, installed-PWA standalone window, IME composing, camera/microphone permission or share-target journey was verified.
- CDP offline emulation resets `navigator.onLine` behavior after a reload, so the auto-retry on the browser `online` event was not observed on device; the explicit "Try again" path and outbox sync were verified.
- The conversation "Skip for now" jump to chat on a narrow viewport is existing onboarding behavior and was left unchanged.
