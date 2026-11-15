# Chat recovery and Agent Space access

Status: local regression and isolated Simulator checks passed for GET-571; repository gates remain in progress. Distribution and shared-service deployment are separate gates.

## Observed causes

An iPhone report showed a rejected multi-tool response followed by a pending message and an unresponsive Tormie title button. The service requests serial tool calls, but providers can still return more than one. Both JSON admission and the SSE parser rejected that turn immediately. No rejected call was dispatched.

The native title and menu entry used the responder-switching guard even though their action only opens Agent Space. Recording, media preparation, local message saves and the undo commitment window could therefore silently disable inspection. Actual responder changes retain their existing guard.

The native run watcher also ignored terminal runs received through the messages page. A stale active watcher could keep a recovered outbox message waiting even after refreshed history reported failure. Terminal history now releases the tracked run immediately. Its old poll cannot publish after cancellation. An already visible partial remains until the exact final assistant message has been downloaded; the later message replaces it in the same timeline row.

## Recovery boundaries

The service rejects the entire multi-call turn and makes one corrective provider request within the same execution deadline and persisted model-turn budget. It does not choose, execute or approve any of the rejected calls. Existing completed tool receipts remain in the continuation ledger. A new operation still follows ordinary discovery, policy and exact-call review. Repeated invalid multi-call output ends with a saved-message retry explanation.

The title label has a 44-point hit region around its existing glass surface. Pending-message retry is shown only for that message’s delivery failure, rather than an unrelated earlier AI error. Opening Agent Space uses the existing presentation interruption path, which stops recording while retaining its original. Continue remains unavailable while recipient-sensitive composer work is committing. No account, source, permission or processing boundary changes.

## Verification

- Repository checks passed. The complete service/Web/tooling suite passed 1,566 cases, with nine conditional skips and zero failures, using dependencies matched to this source. An earlier run used stale shared dependencies and failed because `sharp` was missing; it is not counted as acceptance.
- The 59 focused run/tool cases passed, including JSON and SSE multi-call correction, no replay of an earlier completed operation and a subsequent operation that still requires approval.
- Native host checks passed: 42 shared-conversation continuity, 135 Agent conversation controller and 19 Reply cases. The two new recovery cases were observed failing before their corrections.
- Eleven native UI harness checks passed. The isolated synthetic Simulator App/test build and the complete voice/Agent Space interaction passed (one selected UI case, no skips). The first attempt inserted Agent Space into the earlier recording scenario and failed on a missing voice-review QA receipt; the new entrance is now checked afterward using its own original, and the complete original scenario passes. Failure evidence is retained separately. This uses a synthetic recorder, without a microphone or provider request. Independent source review has no remaining material finding.

The first actual worker run passed 1,565 cases, skipped nine and failed one browser fixture assertion: it inspected a visible but still read-only editor before draft restoration finished. A 200ms Agent-discovery delay reproduced the same failure. The fixture now waits for the existing editable state, then retains the original exact draft, IME and no-implicit-send assertions; all 12 card-discussion browser cases passed.

GitHub-hosted jobs did not execute because of the Actions budget. Actual latest-head CI, native UI, service deployment and TestFlight distribution are recorded separately. This fix covers tracked in-flight reply recovery; it does not add cold-start presentation for failed history without a tracked reply row. Synthetic fixtures only; no owner records or production model/ASR requests.
