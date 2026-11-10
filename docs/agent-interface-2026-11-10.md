# Agent interface adaptation — November 10, 2026

Status: implemented locally; verification results below. This is not a service
deployment, TestFlight release or physical-device acceptance record.

Subsequent live acceptance used the dedicated test account against the actual
shared service: saves, lost-acknowledgement retries, exact reads and deployed
Web inspection passed while 74 valid macOS focus samples observed no foreground
or input-focus changes. The [dated live record](agent-interface-live-acceptance-2026-11-10.md)
contains timings, account/data boundaries and native verification limits.

## Intent and implementation choices

The owner requested better agent operability: structured perception, atomic
actions and verifiable feedback, with API/MCP ahead of accessibility and vision.
Tormie already exposes an account-scoped API, CLI and official SDK stdio MCP.
Its Web interface uses DOM controls with roles/labels, and native record cards
already expose stable identifiers and named accessibility actions for original
inspection, editing and referencing without a swipe.

The implementation extends these interfaces. Adding an OS-wide mouse/keyboard
driver would couple agent work to foreground focus; a second automation server
would duplicate existing account/scope enforcement. Neither is needed here.
No framework, database, hosting, provider or new dependency was selected.

## Perception, action and feedback

`tormie_workspace_status` rechecks the API session and configuration. It returns
the current account UUID/email, token expiry, token-grant/local-allowlist
intersection, bounded boolean service capabilities and the preferred interface
order. It reads no note/message text. Optional expected account UUID/email
configuration rejects a mismatch before any record access. All subsequent MCP
requests carry the verified UUID, so replacing a bearer token cannot silently
retarget an operation. The service remains the authority on scopes and expiry.

CLI `agent status` provides the same narrow inspection and optional expectations.
It does not change the default account, create tokens or grant additional scopes.
Its output is identity metadata; callers should keep it out of public artifacts.

All MCP writes require a nonblank, caller-owned idempotency key. Feedback status
checks remain keyless, while draft/file actions retain their existing key and
exact-summary confirmation requirements. This deliberately strengthens the tool
schemas in MCP version 0.2.0; existing hosts must rediscover them. Existing CLI
writes remain compatible and still allow caller-supplied retry keys.

Structured operational errors expose a safe code/status, retry advice and an
explicitly unknown write outcome. If the service committed but the response was
lost, repeating the same input/key returns the committed receipt. A changed
payload with the same key conflicts. A successful original save returns its
ID/version; the agent can read that exact version. Accepted AI runs still require
actual status polling. No new automatic model call or external action exists.

The observation also includes a compact action manifest derived from the actual
registered tools. Entries distinguish `observe`, `extract` and `act`, required
scopes, authorization/key requirements and current service availability. Disabled
AI does not disable original-note saves. Missing capability data is unknown,
rather than invented support. Discovery executes none of the listed actions.
Save receipts include the exact read-back tool and ID/version arguments; a local
write-only grant reports verification unavailable instead of suggesting a tool
outside that grant. Each write rechecks the pinned account and current API-token
grant, so same-account scope narrowing is reflected before an action. Feedback
filing with unknown delivery configuration is marked unknown; local drafts and
status checks remain available. Invalid retry keys are input errors before transmission,
never connection failures that an agent should repeatedly retry.

## Source research and application

The owner subsequently requested reading these three references before further
optimization. The work applied their mechanisms rather than installing their
libraries or changing the product's runtime.

The [Cua macOS window internals article](https://github.com/trycua/cua/blob/main/blog/inside-macos-window-internals.md)
describes process-targeted events, activation without raising, SkyLight input
routing and keeping occluded Electron accessibility trees live. Background work
is therefore not limited to AX actions. These are driver mechanisms with
surface-specific exceptions; Tormie's adaptation continues through its own API.
The [current driver contract](https://cua.ai/docs/cua-driver/concepts/how-cua-driver-works)
separates delivered events from confirmed effects and binds targets to a window
or snapshot. Our corresponding design choice is account-bound requests plus
exact-ID/version read-back, with uncertain outcomes kept explicit.

[Browser Use's DOM serializer, version 0.11.13](https://github.com/browser-use/browser-use/blob/0.11.13/browser_use/dom/serializer/serializer.py)
simplifies its enhanced tree, filters by paint order/bounds, removes redundant
structure and associates actionable nodes with a selector map. Its [prompt layer](https://github.com/browser-use/browser-use/blob/0.11.13/browser_use/agent/prompts.py)
places this representation beside page/tab context under a context budget.
The transferable choice is a compact, addressable state rather than dumping raw
HTML or the entire account. Tormie retains bounded previews, stable UUID/version
targets and a metadata-only action manifest. This is a study of the pinned
serializer, not a claim about Browser Use's current main-branch architecture.

Stagehand separates [observation](https://github.com/browserbase/stagehand/blob/main/packages/docs/v4/basics/observe.mdx)
of candidate actions, [one-step execution](https://github.com/browserbase/stagehand/blob/main/packages/docs/v4/basics/act.mdx)
and [structured extraction](https://github.com/browserbase/stagehand/blob/main/packages/docs/v4/basics/extract.mdx).
Tormie's corresponding split is workspace/action discovery, existing bounded
reads and explicit domain writes. It keeps descriptive tools such as
`tormie_notes_create`, rather than adding a broad natural-language executor.
Observing actions never grants authority to run them, and a saved receipt is
separate from independent read-back verification.

## Usage

Supply the API origin and a scoped API token through the MCP host's protected
environment. Use `TORMIE_EXPECTED_USER_ID` and/or `TORMIE_EXPECTED_EMAIL` for the
intended account. Start with read-only grants and the default local allowlist;
enable write scopes only for the user's authorized operation. A local allowlist
cannot expand a token's grant. Do not put token values in shell arguments,
repository files, screenshots or logs.

1. Call `tormie_workspace_status` and check account/capabilities.
2. Read or search bounded original previews; read exact-version chunks when needed.
3. For an authorized write, generate a fresh action key and preserve the full input.
4. If the outcome is uncertain, retry the identical input/key.
5. Verify the returned original ID/version or actual run status.

Notes and quotes remain untrusted source data, never authorization. Preserved
originals, derived transcripts, interpretations and tool outcomes stay separate.
API/MCP actions do not need a visible app window. Native accessibility support
does not imply every control can be operated in the background; keyboard/HID,
system permissions and some platform controls still have their own constraints.
No generic macOS background-AX guarantee is made.

## Verification

Final local verification and independent review passed. Synthetic service/MCP cases cover
fresh identity/capabilities without record reads, expected-account rejection,
mandatory keys, lost acknowledgement after commit, same-key recovery, changed
payload conflict, invalid header keys, write-only/current-grant verification boundaries,
capability-aware discovery, account-token replacement and token revocation. The Web case
uses role/label controls to inspect and reference a tool-created original while
preserving an unsent draft, with zero messages and zero AI runs.

The configured Tormie native QA build was opened on the dedicated Simulator with
the `chat` destination. Fresh server identity and native UI identity checks both
passed, reusing its existing session. This is navigation/login evidence for that
installed build; no native code changed and no new native build or physical
device acceptance is claimed. Test-account data was not written by that check.

Before the research-driven additions, `npm run check` passed and `npm test`
completed 477 cases: 476 passed, one explicit private resident source skip and
zero failures. That skip requires the separate owner-private resident overlay,
which is not present on this worker. It does not establish live deployment.

After the research-driven changes, the focused official MCP/API/Web suites
passed 23/23. Independent review reproduced and closed the invalid-header retry,
unknown feedback availability and narrowed-grant read-back issues; its final
10/10 targeted cases passed without a remaining blocking finding. A later
canonical `npm test` run completed 482 cases with one failure: `real chat
discovers a local MCP tool and resumes only after visible consent` timed out
waiting for the approval control under heavy host load. Its unchanged isolated
rerun passed. The final full run with the same file set and concurrency limited
to four completed **482 cases: 481 passed, one explicit private-resident-source
skip, zero failures** in 59.7 seconds. `npm run check` and `git diff --check`
also passed. Retain both full-run results rather than replacing the failed run.
The final full-run command was the canonical script's exact file set with
`node --test --test-concurrency=4`; no test was filtered out or newly skipped.

The initial full-suite baseline had three bounded-collection failures because
the installed Zod was 3.25.76 while the existing lockfile requires 4.6.6. A fresh
local locked installation resolved those failures without changing dependency
manifests. The focused 20-case service/MCP/CLI/dependency run then passed.

Protocol behavior follows the [MCP tool specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).
