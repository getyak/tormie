# Client reliability tests and acceptance

When a save fails or a user changes accounts, check three facts independently. What can be reopened from disk? Which bytes can the client send again? Which account and session can authorize that send? A success banner alone proves none of them.

## Running the suite

Use a Mac with Node.js 22+, npm, Xcode and Python 3. Install dependencies with `npm ci` and the matching browser engines with `npx playwright install chromium webkit`. Run from an unchanged checkout. The fixtures use disposable workspaces, synthetic originals, loopback servers and stubbed providers.

```sh
npm run --silent eval:reliability > /tmp/tormie-reliability.json
npm run --silent eval:desktop
npm run --silent eval:ios
```

The first command runs the desktop, cross-client and native groups and emits one JSON report. Check exit code zero, `complete: true` and `pass: true` together. A failed assertion can still have complete scenario coverage. Missing, repeated or unexpected case IDs invalidate the result. The [desktop gate](../scripts/eval-desktop-reliability.mjs) also rejects skipped or pending cases. Its test count includes related sync, Trash and delivery regressions. The [native gate](../apps/ios/Tests/reliability_eval.py) counts scenario IDs independently of Swift assertion totals. Test both evaluators with `node --test tests/tooling/reliability-eval.test.mjs` and `python3 apps/ios/Tests/reliability_eval_tests.py`.

Keep the full checks in place with `npm run check`, `npm test`, `bash apps/ios/test.sh` and `bash apps/ios/build.sh`. The Mac host tests need access to a login Keychain and the Rust toolchain. Use the [iPhone acceptance procedure](ios-reliability.md) for separate device evidence. The aggregate host command does not install software on a phone.

## Historical failures and evidence

The [desktop scenarios](../tests/web/desktop-reliability.test.mjs) use production adapters. WEB-01 runs Chromium against the real preview and HTTP service with a synthetic account. Its first POST fails at the browser network boundary. Set `TORMIE_EVAL_CHROME_CHANNEL=chrome` to use local Chrome for that scenario. WebKit exercises the Mac chat navigation path independently.

| Cases | Interruption | Required result |
| --- | --- | --- |
| MAC-01, MAC-02, MAC-04 | Fail a disk save. Send an empty jump, repeated sequence, reversed page, wrong owner or unrelated record detail. | Never acknowledge a missing event. Replay the old cursor after a failed commit. Allow gaps between valid global sequence numbers. A foreign tombstone cannot remove a note. |
| MAC-03 | Reject the same create three times with HTTP 503 while a peer writes. | Pull the peer change, retain the queued original and receipt, and avoid claiming the outbox is synced. |
| DESK-01 | Stop retrying 100 rejected messages, including audio. | A fresh note can enter the queue. The earlier audio remains readable. |
| DESK-02…04, WEB-02 | Drain from two instances, lose a request, encounter conflict, change sessions or defer both Chat and Notes. | Honor retry deadlines and Retry-After. Stop automatic conflict retries. Never deliver a stale session callback. Keep independent timers. |
| WEB-01 | Stay on the same visible tab after the save fails. | Retry with identical bytes and key. Verify the returned ID and exact text including trailing whitespace. Read back an empty IndexedDB queue. |
| PRODUCT-14 | [Card evidence waits for capability discovery](../tests/web/desktop-delivery.test.mjs). | Preserve the exact queued source request. |
| DESK-05 | [Share one synthetic note across Web and Mac renderers](../tests/web/desktop-mirror.test.mjs) in Chromium and WebKit. | Read, search and edit keep exact text, keyboard focus and one explicit write; no other service mutation occurs. Per-engine visual baselines stay under `.local/parity/desktop-mirror/<engine>/`; set `TORMIE_UPDATE_VISUAL_BASELINES=1` after reviewed changes. |
| NAV-01 | [Archive and reopen the same Mac chat](../tests/web/conversation-layout.test.cjs). | Interact with the newly mounted header. Restore the chat and its named draft with selected notes. |
| PERMISSION-01…02 | [Lose a revocation receipt](../tests/web/quiet-settings.test.cjs) or [restore a permission to Ask](../tests/web/chat-tools-integration.test.cjs). | Reconcile individual permissions without invoking a service tool. |
| SOURCE-01 | [Submit each platform's text, save-only note and derived transcript](../tests/server/proactive.test.mjs). | With consent, built-in proactive mode can enroll original text from all three. Custom new-note tasks use Web and Mac. Neither enrolls save-only or derived text. No model call is required. |
| PARITY-01…02 | [Use Swift, Web and Mac against one service](../tests/integration/native-client-parity.test.mjs). | Preserve exact originals, edits, citations and reactions. Reuse one voice job, keep corrections separate and start no model run. |
| Native | [Storage, drafts, deletion, offline capture, Chat, media and scale](ios-reliability.md) | Preserve originals and account isolation through interruptions. Check logical draft bytes independently of history size. |

## Boundaries

[AccountSync](../apps/macos-prototype/account-sync.mjs) advances each sync cursor at the local save boundary. A failed save restores the previous cursor. Already merged in-memory rows can remain visible until replay. This is not a transaction across UI events and files. Transient responses to a create or edit permit pull progress. A hung upload can still delay that cycle.

[WorkspaceDelivery](../apps/web/workspace-delivery.mjs) keeps the original request and retry deadline in the owner-bound queue. Foreground work is rechecked after visibility or connectivity changes. It does not depend on a background browser wakeup. Only a pending original receives the new automatic retry policy. A separate transcript or feedback request retains its existing admission rules. Withdrawn copies occupy no active slot. Original text and media still contribute to the 128 MiB budget. This is a payload guard, not an exact measurement of IndexedDB overhead.

The current release work excludes a full database migration, bulk media deletion, real-account mutation and changes to Agent authorization. Mac draft writes can still serialize the local workspace. A future migration needs a restart and rollback test covering outstanding operations and protected originals before it can become authoritative.
