# Built-in account Tormie on Mac — November 10, 2026

Status: implemented in the runnable local Mac preview and verified against the existing owner-private shared service. No iOS release or public distribution.

## Experience

The signed-in account’s real Tormie appears first in the common Agent list, with the existing companion artwork and Your account location. Pi contacts retain On My Mac. Both can receive an explicitly selected new card or be invited from an existing card. The later [direct-analysis refinement](macos-analysis-language-2026-11-10.md) removes the extra request dialog: choosing an Agent starts analysis with the exact-version original as a separate source. No historical imports are automatically processed.

Tormie uses the shared Agent module, saved account instructions/Skills/Memory and ordinary account conversation. Its profile reads the actual model, setup version and enabled Skill names; Refresh account setup reloads them. Cloud setup is frozen per service invocation, and the reply shows that actual version. It does not claim Pi’s fixed thread-configuration semantics. Account Memory references remain inspectable separately from the selected card. Local Library grants never silently become cloud authority. Account configuration editing remains in the existing iPhone/Web settings; cloud tools are not opted into by this Mac adapter.

Pi continues to own its local workspaces, Skills and selected service tools. This addition does not change existing Pi bindings, credentials or global Harness configuration. Pause on this Mac affects only this local entry.

## Transport and failure boundaries

Discovery and all calls use the verified signed-in AccountSync session and expected store/epoch. New captures wait for the current acknowledged cache object after upload. Stable message/conversation identities are saved before dispatch. Follow-ups reuse the admitted account conversation and exact source version. Unknown admission or polling outcomes are never automatically replayed. Cancellation handles cancelled, already-completed and failed service acknowledgements. Closing the Mac before a cloud reply is confirmed retains an interrupted local record; inspect the account conversation before asking again.

Examples create a new synthetic record and a separate account conversation. The current setup is refreshed first; examples require no enabled saved Memory. The real accepted run used account setup v0 with no Memory sources. This is evidence for that observed setup, not a server-side compare-and-swap guarantee against simultaneous configuration edits from another client.

## Actual acceptance

Server and saved session identity matched the dedicated assistant test account. Native discovery found the real Tormie identity and configured DeepSeek Flash service. The App created one new synthetic reading card, waited for its upload, and admitted an isolated cloud conversation. The first attempt exposed an existing provider parsing failure and was retained as failed evidence. After the scoped service compatibility correction, an explicit Ask again completed a short reply. A real typed follow-up requesting a ten-minute start also completed in the same isolated conversation.

Independent readback confirmed both successful remote/local reply texts match, both service runs are complete, both used account space v0, no saved Memory sources were used, source references point to the unchanged original version 1, and the example conversation differs from the account’s primary conversation. The account now has 5,025 records, including the new synthetic example. The editable invitation was inspected without dispatching another request. The QA filter was cleared; normal All notes showed 80 of 5,025, and the App was left on Tormie’s profile. Screenshots and synthetic evidence remain outside Git.

## Provider compatibility correction

The deployed provider returned valid visible-text chunks with optional reasoning_content=null. The active shared parser rejected null as a non-string reasoning delta. A metadata-only synthetic provider probe and an in-memory replay through the deployed parser reproduced the failure. The fix treats null as absence; invalid non-null types remain rejected.

Only that condition in the active release’s server/runs.mjs changed. The previous release was retained, an online database snapshot was saved, and activation checked that no shared runs were active. The derivative release is 20261110-tormie-null-reasoning. Service health and database integrity passed after activation; the original-revision digest was unchanged. No model, credential, account binding or schema was changed, and unrelated local service source was not deployed.

## Verification

- Mac prototype suite: 112 passed, no failures or skips.
- Repository checks: passed.
- Repository tests: 472 passed, one existing owner-private resident-overlay check skipped, no failures.
- Provider parser tests: 20 passed, including nullable reasoning and strict invalid-type rejection.
- Fresh read-only review found the replaced-pending-record wait, cancel/complete race and missing Memory provenance. All were corrected with regressions. The generic Connecting label was also corrected.
- Updated App resources were ad-hoc signed; native UI and actual shared-provider acceptance are separate from tests. No Swift source changed.
