# Mac capability library — November 9, 2026

Status: implemented and accepted locally in the existing native Mac preview. No shared-service deployment, iOS release or public production claim.

## Delivered experience

Capture remains the primary surface. Library adds restrained list views for Skills and Connections, with usage, version and actual connection state. Every Agent has an Abilities tab for instruction versions, individual tools and explicit per-tool approval. Forms retain typing through ordinary stream updates; clean drafts rebase on accepted configuration and conflicting edits offer Reload saved setup. Keyboard focus, narrow layout, dependency repair and reduced-motion styles use the existing paper/sage design.

Skills are account-bound reusable instructions. Edits create immutable versions; applying a new version is a separate per-Agent choice. Existing threads retain their instructions and source versions. Selected local SKILL.md files migrate once; referenced executable packages are not imported. Selected instruction bodies are frozen into Pi’s system context, so they remain usable without file-read permission.

Connections perform actual MCP Streamable HTTP discovery. No-auth and bearer-token connections support literal loopback services or public HTTPS with pinned DNS and no redirects. Tokens use account-specific Keychain namespaces and never reach Pi. In-place token repair retains the connection identity, increments its generation and resets automatic approvals. Agent grants and current service state intersect the frozen run snapshot before every call. Exact decisions and completed, declined, blocked or uncertain service receipts are inspectable.

A pending connection check cannot revive a disconnected connection. A tool call is rechecked after asynchronous discovery; changing automatic permission back to Ask prevents dispatch. Calls persist identity before dispatch, reuse exact duplicate acknowledgements and never silently retry an uncertain external effect. Required connections are checked at admission and queued dispatch. Earlier unversioned conversations with unrecoverable Skill provenance explicitly require a new conversation.

## Native acceptance

The saved and server-confirmed dedicated assistant test identity matched before data operations. Only a newly created synthetic record was sent to the provider and temporary synthetic service.

The native UI created Calm reading v1, a local synthetic reading-service connection, and a separate Reading companion using real Pi 0.87.1. Its grants included workspace read/write and only the service’s reading_hint tool with Ask each time. An explicitly invited synthetic twenty-minute reading card produced an exact approval request for minutes=20. Allow once released one real MCP call; Pi then created reading-plan-20-min.md and completed the reply.

Independent filesystem verification confirmed the original exact text and version 1, one completed service request, the service verification marker in the file, and identical live-file, recorded SHA-256 and immutable-preview bytes. The other Pi Agent retained no external-service grant. The native UI then created Calm reading v2: Reading companion stayed on v1 until Update and Save abilities. The completed run still contained v1 after the Agent moved to v2.

Library, per-Agent grants, the exact approval and verified result were captured as synthetic-only screenshots outside Git. Medium/expanded window transitions preserved the note flow. The temporary service was disconnected through the UI and its owned fixture stopped. The disconnected dependency remains honestly visible on the sample Agent; reconnecting requires a running service. Completed results remain readable. The QA startup filter was removed after acceptance.

## Checks and review

- `node --test apps/macos-prototype/tests/*.test.mjs`: 99 passed, no failures or skips. Includes real SDK transport tests, HTTP integration, token replacement, delayed-check/disconnect, automatic-approval revocation, legacy provenance, immutable dependencies, path authorization and resource-form navigation regressions.
- `npm run check`: passed.
- `npm test`: 471 passed, one existing owner-private resident-overlay check skipped; no failures.
- Native bundle dependency closure packaged successfully; updated resource bundle launched and completed the real-provider flow. Ad-hoc signature verified with deep/strict verification. No Swift source changed or new native build claim was made.
- Fresh independent review completed. Concrete findings were fixed and covered by regressions, including Pi extension allowlisting, selected Skills without read tools, revocation/check races, form revision handling, path authorization and frozen follow-up dependencies.

## Current boundaries

Only Pi executes here. OAuth, stdio/process-based MCP, executable Skill packages, other Harness adapters, phone-to-Mac dispatch and shared configuration/reply/file synchronization are not implemented. Library scope is the signed-in account on this local helper. The existing shared account and original-record synchronization continue through their established service contract. No credentials, private records, local account identifiers or screenshots were added to this repository.

## Follow-up: normal account note list

The running acceptance window still had the one-time capability-demo filter after the runtime startup setting was removed. This made a correctly synchronized 5,024-record account look like a test-only list. Clearing the filter immediately restored the newest 80 notes. The fix removes the consumed preview query from the address, identifies Search results, offers Show all notes, and resets filters on Notes navigation. Reset invalidates pending search responses and preserves the capture draft. The feed now shows visible count versus full account total.

Native relaunch restored the dedicated test account, opened with no search query and showed 80 of 5,024 notes. Earlier notes advanced that to 140 of 5,024. The clear-search control returned from the synthetic result to the full feed. No original was changed, no historical card was sent to an Agent, and private note bodies were kept out of evidence artifacts. The follow-up suite passed 102/102 prototype tests; repository checks passed and repository tests passed 471 with the same one existing skipped check.
