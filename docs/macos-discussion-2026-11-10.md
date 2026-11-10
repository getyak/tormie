# Resizable notes and focused Agent discussion

The November 10 owner iteration replaces the fixed-width Mac inspector with a flexible reading workspace. This is the existing AppKit/WKWebView application's actual entrypoint, not an alternate demonstration.

## Behavior

Notes and AI share the workspace through a visible, draggable divider. The preferred discussion proportion defaults to 44% and is saved only as a device-local ratio. Notes retain at least 320px and the discussion at least 300px. Below 680px of available workspace the discussion becomes a dismissible overlay; returning to a wider window restores the split without reopening a manually closed discussion.

The divider supports Left/Right in 10px steps, Shift for 1px steps, Home/End for the available limits and Enter or double-click to restore the default. Pointer cancellation, window blur and owner changes restore selection and cursor state. A second pointer cannot replace the active resize lease. Resizing changes geometry without replacing native writing fields. Same-owner refresh waits until an active drag or composition ends.

One Agent identity and execution location head the conversation. A compact cited-source chip keeps the exact version visible; derived transcripts retain their own label. Complete Markdown replies remain open, with readable paragraph and heading spacing. Setup versions, Activity and service receipts live under Details. Pending approval, failures, cancellation and verified files remain visible in the reply. Conversation actions retain deliberate Ask again and Invite another paths. Only the matching preview under the selected note is reduced while its complete reply is open.

The follow-up composer retains its recipient authority and independent per-thread draft. Selecting a different note, changing conversation or asking again preserves the departing draft. A delayed send clears only the exact submitted draft and cannot take the user away from a later conversation or erase newer writing. Legacy conversations requiring a current setup cannot send through refresh or keyboard shortcuts.

Source inspection resolves frozen text or the exact saved original version. Missing history is stated explicitly and cannot be copied as if it were an older version. An empty frozen source remains empty. Keyboard focus enters and stays inside the source dialog, then returns to its source chip. Editing from a narrow discussion exposes the original card before focusing its embedded editor. Input-method Escape does not dismiss the discussion. The minimum 380×280 window retains reachable source, close and Send controls even with an 80-character Agent name.

## Review and evidence

One independent fresh-context review identified six important issue families, plus a concurrent-pointer issue re-graded important because it could disable text selection throughout the application. All seven were addressed in one manual regression-driven fix pass. Thirteen new Chromium/WebKit cases failed before their fixes. The final combined discussion and existing recipient-interaction run passed 33/33.

Synthetic visual inspection covered balanced columns at 1480×1000, a widened AI column, a 650×650 overlay, a 1100×500 short window and the 380×280 minimum. These are rendered application states. A separate synthetic AppKit/WKWebView application verified a complete reply, exact source inspection, the source-to-inline-edit flow and native keyboard resizing from 414px to 444px while an unsent Unicode follow-up stayed intact. No provider/model request was sent during visual or native layout acceptance. Temporary service data and its isolated Keychain session were cleaned up.

Physical input-method candidate selection and physical multi-pointer hardware remain unverified. Browser composition/pointer events establish lifecycle behavior only. Existing Web/iOS service contracts and sharing capabilities are unchanged by this Mac presentation iteration; no service deployment, paid CI, TestFlight or App Store release is included.

Final local verification passed: `npm run check`; repository `npm test` 672 passed, zero failures and one existing private resident-overlay test skipped; complete serialized Mac suite 333/333 with zero failures or skips. The focused 33/33 run is included in that Mac coverage. The earlier failing runs are retained as regression evidence, not counted as passes.

## Installed local application

The existing local Mac preview was backed up, updated and reopened after all final checks passed. Eleven served frontend files and the static helper were verified byte-for-byte against the reviewed source. Its original runtime configuration and secure Keychain helper were preserved byte-for-byte; the same canonical dedicated identity restored automatically, retained its saved notes and reached `synced`. The local draft-store source was also verified. No private note content was opened or captured for this installation audit.

Hosted GitHub checks remain subject to the existing zero-spend Actions budget; local passing evidence does not assert hosted execution. The existing draft PR remains the review surface.
