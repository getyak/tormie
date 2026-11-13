# Mac flow polish — November 13, 2026

## Requested behavior

Opening a card's Insight is navigation: show its exact saved source and existing discussion, or an unsent question with one default Agent. Do not ask the person to choose several Agents or admit work on opening. Ordinary note capture defaults to Save only. Advanced invitations remain deliberate menu actions.

Chat uses Enter to send and Shift+Enter for a new line. Native composition, mention selection, loading, active runs and repeated keydown events retain their existing authority boundaries. Capture keeps its separate Command/Control+Enter save shortcut.

Images can be pasted, dropped or selected in the existing note writer. A local Blob preview appears immediately. Originals are retained with account-owned local drafts, then the existing durable delivery queue uploads and saves them only after explicit Save. There is no separate upload dialog or processing step. Pasting or saving an image does not request AI or transcription. The authenticated service transport remains required for account synchronization; this change does not expose credentials or add a new provider.

## Implementation boundaries

- Card reopening matches record ID, saved version and original/transcript layer, excluding unrelated direct chats. Drafts remain separate for each exact card and layer. The first question uses a stable receipt and the reviewed version; changed or removed first-request text cannot reuse that receipt.
- Modern conversation context verification remains in force. Only explicitly confirmed older services without context management use the compatibility path: human Send creates a dedicated account conversation with a persisted creation receipt and frozen source. It cannot reuse an unmarked daily/history conversation. An existing compatibility binding remains stable after service upgrades. Frozen requests, feedback, Memory checks and source/version validation retain their previous contracts.
- A narrow navigation drawer makes background writing inert, contains keyboard focus and returns focus on dismiss. Sidebar and discussion resizing preserve editor identity, selection and drafts. Short windows use a compact, inspectable source header; wrapped capture tools keep Save at the trailing edge.
- Clipboard/drop handlers run before the rich editor handles file transfers. Only consumed file-only events stop propagation. Ordinary and mixed text, IME and pasted URLs retain native editing behavior. No remote image URL is fetched by this input helper.

## Verification and activation

Synthetic browser and HTTP tests cover direct Insight/no dispatch, exact sources, separate drafts, failed-send retries, keyboard/IME behavior, immediate image decoding, original-byte delivery, account boundaries and responsive focus/geometry. Screenshots are kept outside Git. Browser evidence and native-window evidence are recorded separately; a locked Mac prevents native mouse/resize acceptance until it is unlocked.

The owner also requested a 30-minute desktop flow audit. The active automation uses synthetic content, avoids concurrent changes and private records, and retains the zero-cost hosted-check limit.

Final local checks passed under Node 22: `npm run check`; `npm test` with 1,246 passed, zero failures and one existing private-resident-source environment skip; complete serialized Mac suite with 621 passed, zero failures and no skips. The Mac suite includes real AppKit window lifecycle and WK message-bridge tests. The native Mac bundle compiled successfully. Final screenshots cover immediate image previews and narrow/short layouts; the 380×280 discussion reading area increased from 31.5px to 69.5px while source inspection remains clickable.

Local activation preserves the existing runtime configuration and credential-helper bytes, verifies original/version and Agent-permission hashes, and compares packaged and running frontend resources against this source. Its machine-specific acceptance evidence remains outside Git. This work does not publish a service deployment, iOS build or public release. Manual native mouse dragging remains unverified while the Mac is locked.

## Follow-up: mixed image and rich-text clipboard

The recurring synthetic audit reproduced a mixed clipboard rendering the same image both as a retained original and through its HTML URL. The rich editor consequently fetched that duplicate URL before Save. File-backed rich pastes now retain the original once and relay the caption through the editor's existing paste pipeline without duplicate image markup. Caption formatting, ordinary links, image alt text and literal mentions remain text; pasted mentions never select Agents. Native textareas keep their original paste behavior. Saving retains the exact resulting Markdown and original file bytes. No new upload, processing or account authority is granted.

Mixed-clipboard regressions failed before the fix and passed in Chromium and WebKit after it. The complete follow-up suites passed: 1,246 repository tests (one existing private-environment skip) and 615 Mac tests. Native Swift sources are unchanged; local activation reuses the verified native executable with source-matched resources and strict bundle signing.

## Follow-up: pending save and follow-up feedback

Delayed text saves and follow-up sends previously kept their controls visually enabled until a response or unrelated input refresh. Request admission now refreshes the controls immediately, exposes `aria-busy` and shows `Saving…` for the original note, while retaining the same editable input and draft. Failures restore the controls and keep the same intent/source receipt for an unchanged retry. Pending cleanup is bound to the captured workspace; a retired save failure cannot clear the new workspace's pending state or surface its old error there. No request payload, model authority, source version or original bytes are changed.

Pending-control regressions failed before the change in Chromium and WebKit, then passed with exact retry receipts and unchanged drafts. The complete Mac suite passed 621/621 after its older completion waits were updated to distinguish pending-disabled from completed-empty controls. The repository suite passed 1,246 tests with the existing private-environment skip; the final cross-client integration passed 11/11 after the owner-error guard.

## Follow-up: short-window source actions

At the minimum window height, the source reader's vertical gaps clipped the lower edge of its Copy and Edit actions until scrolling. Source dialogs now use compact padding and gaps below 420px viewport height. Other dialogs and tall-window spacing retain their existing layout. Long sources remain fully scrollable; copying retains the exact source text and version, and Escape returns focus to the source control.

Both-browser regressions fail before the change and pass afterward. They check complete action visibility and hit testing at 380×280, 650×300 and 1200×280, then scroll and copy a long frozen earlier source without substituting the current card. Screenshots remain outside Git; manual native pointer acceptance remains unverified while the Mac is locked.

Complete follow-up checks passed: 1,246 repository tests with the existing unavailable private-environment skip, and 623/623 serialized Mac tests. Native Swift sources are unchanged; local activation preserves the verified executable and credential-helper identity with source-matched resources and strict bundle signing.
