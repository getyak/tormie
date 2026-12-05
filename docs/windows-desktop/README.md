# Tormie Windows desktop overnight handoff

December 5, 2026 · Source reviewed at `f78441bfacfa03aa1679c98ac79fbf2dac596499` · Proposed Windows implementation and acceptance criteria.

## Start here

> Build the native Tormie Windows desktop client on the current remote main. Take it from an empty profile through an installed, end-to-end run on Windows 11. Use the shared Tormie account API and prove the actual user flow through the installed app, the disposable service and an independent client. Preserve originals, account isolation, offline recovery and exact-source authority. Execute every applicable Eval, repair reproducible failures, rerun the exact final build, and leave evidence, a reproducible installer and a reviewable PR. Keep going through independent work when an external prerequisite is missing. Report each remaining gap with the exact failing observation or missing prerequisite.

- [Architecture, native stack and compatibility boundaries](architecture.md)
- [Product behavior Evals](product-evals.md)
- [Windows native quality and macOS comparison Evals](native-evals.md)
- [Full-system, isolation and release Evals](system-evals.md)

**Primary target** — An installed x64 Windows 11 candidate with usable native Notes, quick capture, writing, offline recovery, sync, Chat, source inspection, configured Agents, private Spaces and account settings. It must serve daily use by keyboard with a working Chinese IME, accessible controls, stable window behavior and appropriate Windows integration. Real microphone/audio and packaged upgrade have their own explicit checks. Follow runtime capabilities for optional service behavior and existing feature flags.

**Stretch target** — Demonstrate a meaningful Windows advantage over the current installed Mac in matched user tasks, such as quick capture, keyboard-only source-to-Chat, or long-note editing with concurrent sync. Claim the improvement only for the measured tasks and declared comparison conditions. See W-N050.

## Work order and checkpoints

Times are relative planning checkpoints. Keep the end-to-end loop running for as much of the session as possible. If a checkpoint slips, retain the last proven package and continue the shortest path to a first full user journey. Assign separate workers only where ownership and disposable state can be isolated. Keep one integration owner for the candidate package and Eval ledger.

| Checkpoint | Implementation work | Verify before advancing |
| --- | --- | --- |
| T+0–30m | Fetch current main. Create an isolated branch/worktree. Record the exact environment and declared lanes. Bring up a disposable Tormie service with private storage, two synthetic accounts and distinct observer sessions. Start the persistent fixture launcher described in the system matrix. Run source baseline checks and record existing failures. | Baseline commit, actual config and two distinct synthetic session receipts, persistent fixture manifest and provider counters. W-S001–002 run after the native product surfaces exist. |
| T+30–90m | Prove the Windows stack. Restore/build the smallest native slice, install when possible, launch from Start, and exercise a real editor, Pinyin, file selection, draft persistence and one account save. Pin the toolchain and package identity. | Live UIA tree for the slice, native editor and IME/undo, immutable source read and first package attempt. Use [W-N013](native-evals.md#w-n013--chinese-pinyin-composition-never-submits) as the IME procedure. Score W-N001/W-P001/W-P005 when all of their steps can run. |
| T+90m onward | Build Notes and local delivery first. Implement native browse, quick text/media capture, editing/history, copy/export, outbox and sync by normal entry points. Use exact-version references as the bridge to Chat. | Notes open quickly, save is visible only after local commit, process death preserves drafts/media, and reconnect yields exactly one projected note. W-P005–019, W-P024, W-N008, W-S005–010. |
| First full package | Implement Chat, live run state, source inspection and scoped approvals. Add capability-backed account surfaces and maintain the Windows platform behavior through the complete journey. Run the first installed day-in-life as soon as the pieces join. | [W-S016](system-evals.md#w-s016--first-launch-through-a-complete-shared-workspace-journey), W-P026–056 as applicable, W-S001–002, W-N001/W-N010/W-N017/W-N018, and real desktop media evidence. |
| Remaining time | Run the whole declared matrix, high-risk negatives, sustained use, clean package install and upgrade. Fix findings, record exact-package comparisons with Mac when available, and check applicable PR gates. | W-S019 and W-S023–025, native latency and resource budgets, scope ledger, independent review, and clean install/retest at the reviewed head. |

Each implementation slice adds the smallest failure assertion that proves its highest-risk case, verifies the failure on the relevant baseline, fixes the normal product path, reruns focused cases and checkpoints a reviewable commit. On every change to behavior, service contract, binary or packaging, invalidate and rerun affected evidence from the final head. Use pre-change failure evidence to distinguish an existing product issue from a new Windows regression. Prefer event/state barriers and explicit timeouts for faults and concurrency. Use the exact failing setup on one reduced test before modifying several components.

## 1. Initialize the job

- Fetch `origin/main` and verify the implementation branch base before editing. Preserve this handoff when its documentation branch is newer than main. Create a separate branch such as `codex/windows-desktop`. Keep the workspace clean and use the machine's existing workspace, dependency, storage and credentials policy.
- Record hostname, real hardware/VM, supported Windows build and display session, CPU and OS/process architecture, RAM, storage class/free capacity, monitor scale/refresh, power mode, .NET and MSBuild, Windows SDK and Windows App SDK, Node, FFmpeg and relevant browser dependencies. Confirm whether the session permits input, microphone, Narrator, install trust, elevation and WPR. Keep identity metadata out of publicly attached artifacts.
- Declare available test lanes before running. A supported Windows 11 x64 desktop is the first native lane. Record the real OS/runtime architectures on ARM64 or emulated machines. A headless runner can build or run unit/contract tests. An interactive Windows session is required for installed UIA plus OS-input claims. A VM can provide valid Windows-native observations within its actual hardware and display limits.
- Create a private artifact root outside the repo. Record `run_id`, fixture seed, app and service commit, package/version/hash, start state, executed commands and case results. Use a fresh data root, unused loopback port and synthetic fixtures. Generate credentials through the fixture harness and OS vault.

From a fresh dependency install, these are existing repository commands. Rerun the service, Web and native gates applicable to changed contracts or code. Record any shell, dependency or toolchain-specific failure and continue on a supported runner where appropriate.

```powershell
npm ci
npx playwright install chromium webkit
npm run check
npm test -- --test-concurrency=1
node --test tests/integration/product-eval.test.mjs
```

Use the disposable service from the system matrix when it can cover the needed capability and fault. For a provider-free loopback smoke, run this in a dedicated PowerShell session after checking port 4173 is free, replacing the port if necessary. Start from a clean checkout and shell with no production origin, provider credentials, or private .env loaded. The baseline `scripts/serve.mjs` listener binds to `127.0.0.1`.

```powershell
$env:TORMIE_LOCAL_SERVICE = '1'
$env:TORMIE_AI_PROVIDER = 'none'
$env:TORMIE_PORT = '4173'
$env:TORMIE_DATA_DIR = Join-Path ([IO.Path]::GetTempPath()) ('tormie-win-eval-' + [guid]::NewGuid())
npm run dev
```

Make the candidate's selected test origin visible. Permit plaintext only for the explicit loopback QA lane. Verify `GET /api/v1/config` at that address, then identify each synthetic account independently in Windows and the observer. Use the normal app or harness to sign in. If Node/FFmpeg or a platform-specific repo suite fails on Windows, record the exact failure and rerun the canonical suite on the supported host. The Windows app still needs a real local or authorized QA service for product acceptance.

## 2. Exercise the whole system

| Lane | Required evidence |
| --- | --- |
| Unit and contract | Declarative state transitions, exact receipts, access negatives, real HTTP and storage. An injectable provider may control timing and output. |
| Installed Windows plus disposable service | UIA, selected screenshots/recordings, independently read service IDs/versions/hashes and before/after counts. Validate the normal signed test package path if available. |
| Existing clients | Keep an observer Web session open before Windows mutations. Use the affected Mac/iOS entry points on authorized hosts when a shared contract changes. Record a WebKit/helper probe, Simulator, installed macOS app and physical device as distinct observations. |
| Dedicated production QA | Verify the actual intended service and designated QA identity using project account rules. Before any write, apply W-S021 to prove automatic feedback, voice processing and Spaces organization are inactive or excluded. Before real AI/ASR, apply W-S022 to prove the admitted scope is synthetic. Clean up only the run’s resources. Credentials and copied history stay private. |
| Provider, hardware and distribution | Exercise each advertised live provider, physical microphone/device, target architecture and package trust channel where available. Record missing external access separately. Deterministic fixtures can verify application behavior and fault recovery. |

Start with W-S016 as the top-to-bottom normal-path user scenario. Keep Web open on the same account before starting. Confirm a clean installed first launch, sign in, open Notes, use app-scoped Quick capture and save, create offline and relaunch, reconnect and see canonical originals arrive, edit and reopen an earlier version, reference it without sending, intentionally send a Chat message, check one well-attributed reply, exercise an approved scope or Spaces flow when configured, and end with sign-out and relaunch. Keep a separate cross-account observer for leak assertions. Verify one canonical ID, version counts and attachment digests directly. Preserve a source-linked recovery trace when a fault is observed. Use the detailed Evals for branch conditions and exact invariants.

Run failures around durability, identity and authority early. In particular, test source loss after apparent save, post-commit response loss, kill during cursor apply, out-of-order replies, reset/renewal with requests in flight, stale approvals and cancelled provider completion. Record which boundary actually failed. Use synthetic files, notes, recordings and loopback providers in captured evidence. Keep sampled logs payload-free. Do not put bearer headers, secrets, private note content or full traces in Git. Use the Windows host's approved private evidence location and retain a small portable summary.

## 3. Measure the native experience

Use W-N042–049 for absolute quality and W-N050 for comparison. Measure the installed Release build with an identified machine/OS, scenario fixture, sample size, warm-up policy, cold/warm definition, power/display state and tracked timing boundaries. Report raw samples or a private CSV, median/p95, failed samples and notes on network/provider timing. Use WPR/WPA when available. Monotonic app markers and process counters can verify the boundaries they observe. Retain ETW-dependent frame, scheduling and I/O diagnoses as open when those signals are unavailable. [Windows Performance Recorder](https://learn.microsoft.com/en-us/windows-hardware/test/wpt/windows-performance-recorder)

Use the same synthetic records, operations, service conditions, starting state and success assertion on Windows and the installed Mac. Record Mac host and exact build separately. Compare task time, action count, focus and draft retention and accessibility. Keep absolute latency within each platform's hardware and runtime context. Prefer a demonstrated improvement in task completion or input handling over drawing platform-wide conclusions from dissimilar hardware. A passing UIA scan needs a separate keyboard/Narrator run for the actual daily flow. [Windows accessibility testing](https://learn.microsoft.com/en-us/windows/apps/design/accessibility/accessibility-testing)

## 4. Record results and determine the claim

Use a JSON Lines ledger with one row per case and declared lane/configuration. Choose positive or negative assertions as specified in the case. Repeated attempts can have distinct attempt numbers. Link the final attempt for each case to the final reviewed commit and exact artifact. The following is an example shape with synthetic identifiers.

```json
{"id":"W-P005","priority":"P0","lane":"installed-windows-loopback","configuration":"win11-x64","status":"PASS","attempt":2,"run_id":"win-eval-example","app_commit":"<full-sha>","service_commit":"<full-sha>","package_sha256":"<sha256>","fixture":"tiny-notes-v1","expected":"Exact original plus one canonical record","observed":"One immutable original and one record; digests match","evidence":["ui/W-P005.json","service/W-P005.json"],"next_action":null}
```

- **PASS** requires the expected observation in the stated lane with evidence attached. Fields that do not apply to a lane, such as a package hash for a pure server test, use `null`.
- **FAIL** means an observed mismatch or an intended behavior missing from the candidate. Add the first known failing assertion, reproduction, severity and corrective action.
- **BLOCKED** means the prerequisite or requested evidence is missing. Name the step already attempted, the exact dependency and the single next action needed. An unrun applicable case is blocked.
- **NOT_APPLICABLE** means a documented condition is genuinely outside the declared claim, such as a separate optional architecture or provider lane. Record the condition. A feature in scope with missing runtime capability remains blocked or fails the applicable assertion.
- **P0** protects data, account, authority, durable operation and build integrity. **P1** is a required target flow or quality gate. **P2** denotes optional enhancements or expansion. Conditional priorities in each case apply to that case's explicit target lane.

Before stopping, account for every case ID in all three matrices. Record exact denominators and status counts by lane and priority. Show the normal installed journey once and the high-risk negative cases on the final exact build. A local integrated candidate claim needs the installed system journey and all applicable local P0/P1 cases passed. A scoped development build is still a deliverable if a gate blocks, with the gap explicitly linked to evidence and the last known-good candidate identified. Record an exact-head Windows GUI build and test job for the implementation. Add Windows GUI CI for restore, build, unit/contract and package validation before merging an implementation PR. The existing Windows CLI job cannot exercise these GUI gates. Retain interactive installed Evals separately. A release claim additionally requires the advertised platform, provider, hardware and distribution lanes, appropriately trusted package, clean install and upgrade, the latest required CI, and independent review with confirmed P0/P1 resolved. Broad parity or measured Mac advantage requires its corresponding evidence.

## 5. Morning handoff

Return the branch, PR, exact reviewed commit, artifact filename and SHA-256, whether it is a development package/test-signed MSIX/production-signed package, and repeatable install and launch commands for that channel. Include the most recent verified operating system and SDK versions, declared feature coverage, case counts and a link to the evidence index. Name every remaining P0/P1, any baseline failure and the action needed for each blocked case. Put a compact technical summary in the PR. Leave user-data, signing secrets and full diagnostics in their approved private locations.

Review the final diff and check all applicable status results at the exact head. Correct verified release-blocking findings and reissue the candidate after any source or package change. Use the repository's branch and merge gates for the reviewed implementation. Public distribution, Store submission, production deployment and use of production signing credentials require the channel's existing authorization.
