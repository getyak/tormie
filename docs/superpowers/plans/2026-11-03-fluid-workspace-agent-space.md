# Fluid workspace and Agent space implementation plan

> For agentic workers: use subagent-driven-development for the independent Agent port and an independent whole-change review.

**Goal:** Remove scroll chrome and page-transition stalls, restore the owner's previously implemented Agent space, and validate with the dedicated test account before merging.

**Architecture:** Start from remote main `f4890ad`. Keep the dirty original checkout intact. Separate scroll chrome state from record/chat page content; use native directional paging and explicit snap completion. Port only the existing owned/versioned Agent module and its native configuration interface, adapting it to current auth, feedback and sync behavior.

**Tech stack:** Existing SwiftUI/UIKit iOS 26 client and Node/SQLite service.

## Global constraints

- Preserve original records, versions, references and account isolation.
- Test only the dedicated test email after verifying that it has a distinct identity from the private account; do not access private records.
- Never commit credentials, account identifiers, private record text, content screenshots, runtime exports or account-specific administration links.
- Skills remain explicitly labeled instruction text; links require deliberate opening; tasks start paused and do not gain tool or messaging authority.
- Retain current main's feedback pipeline, sync responsiveness and source permissions.
- Product text and repository documentation are English-first.

## Review focus

- Rapid scroll direction reversals must not relayout the record list or chatter chrome state.
- A cancelled horizontal drag returns to the nearest page; a completed drag settles reliably while preserving vertical scrolling and card swipes.
- Slow/offline sync and late former-account results must not block capture or expose another account.
- Agent version conflicts preserve drafts; older services must expose an honest unavailable state.
- Reduced motion, VoiceOver and recording navigation retain deliberate controls and safe capture recovery.

## Tasks

- [x] Establish baseline native/server checks and reproduce scrolling/paging with synthetic UI data; measure live test-account API timing without exporting original content.
- [x] Port the owned/versioned Agent service and native space from the original local implementation; run its targeted regressions and full Node checks. Return workspace title/sheet integration details to the coordinator.
- [x] Isolate chrome rendering and native page settling based on measured/root-cause evidence; add meaningful policy/interaction regression coverage and verify native tests plus simulator build.
- [x] Verify populated/empty states, slow/offline and account races through the declared host and Simulator checks; retain physical-device and untested accessibility limits.
- [x] Review the complete change independently, resolve findings, and record final repository/native/UI validation and its limits.

## Landing

The owner authorized submission and merge. [PR #13](https://github.com/getyak/tormie/pull/13) is the canonical final CI/merge record; source landing does not publish the private service or TestFlight.

## Execution record

- Remote main fetched on November 3 (Asia/Singapore); the original checkout was left intact.
- Existing design decision confirmed in local `docs/agent-module-2026-10-31.md` and ADR 0002; this is restoration of the owner's selected direction.
- No USB iPhone detected at initial discovery. User was asked to connect one while independent work continues.
- The owner selected simulator-only acceptance. No physical-device acceptance is claimed.
- The dedicated live test identity was freshly proved separate from the private identity. Read-only listing/sync covered 5,012 records; actual pooled native first-page median was 61.18 ms versus the original 249.69 ms. Original content stayed in process memory and temporary sessions were revoked.
- The actual UIKit delegate regression failed on the old left-drag handoff and passed after correction. The keep-alive HTTP regression failed before transport reuse and passed with explicit cookie/cache/account/cancellation checks.
- Independent reviews found and closed v0 task-result scopes, default-conversation reassignment, missing inspectable curated Memory sources, inaccurate runtime tools copy and native account-wide sync mixing Agent conversations. The last issue was independently reproduced, observed failing in native regressions, then verified with persistent primary scope, legacy/cache cleanup and cursor/outbox preservation. Both final reviews have no remaining actionable findings.
- Pre-integration full checks: `npm run check`; 305 Node tests; 358 Swift assertions (including five chrome-observation checks); three Python fixture helper tests; six UIKit delegate checks; three distribution checks; arm64 iOS 26 simulator build. All passed.
- The original baseline touch acceptance passed. Five candidate scrolling signpost intervals were 0.8493–0.8502 s, versus baseline 0.8491–2.8169 s. These are animation durations on a simulator, not individual frame times or zero-hitch proof.
- Final two-test UI runner produced five assertion failures. The host was then explicitly confirmed locked by computer-use tooling. That run is not accepted as UI verification; the owner has been asked to unlock the Mac, and final interactive acceptance/merge remain pending. No attempt is made to bypass the lock.
- Offline test-log review identified one harness mismatch: the short gesture was a fast flick that UIKit correctly treats as a page change. Cancellation acceptance now uses a slow short drag with a settling hold, and Agent controls are queried through their actual combined accessibility elements. The corrected XCTest bundle built successfully; at that stage, presentation and the complete UI rerun still required the unlocked host.
- The owner unlocked the Mac. Actual title activation opened the Agent space; the corrected two-test UI acceptance then passed. These observations resolve the pending presentation gate without assigning a definite cause to the earlier unobserved tap.
- Before final landing, fresh remote main included `ae1da29` / PR #12. Its newer text-only tap recognition and actual UIKit swiped-state observation were retained exactly in both overlapping production files. The inherited audit harness now supports current/baseline title identifiers, reads the requested revision's own Swift file list, and isolates generated source by phase. Its four host boundary/source regressions passed; its optional runtime coordinator utilities were unavailable here and were not bypassed.
- Final integrated-source checks: `npm run check`; 306 Node tests; 358 Swift assertions; three Python fixture helpers; six actual UIKit delegate checks; four audit-runner host tests; three distribution tests; standard arm64 iOS 26 Simulator build. All passed.
- Final integrated UI acceptance passed both expanded cases: Soul save/reopen, instruction Skill creation, safe-link creation without opening, paused task creation, space reopen persistence, separate App settings entry, chrome hide/restore, slow short-drag cancellation, bidirectional page settling and rapid reading reversals. Agent case: 73.105 s; reading case: 30.380 s. The fixture held 5,000 synthetic originals with AI disabled.
- Final merged-source scrolling sampling completed five iterations: 3.042794, 0.850880, 0.850991, 0.850022 and 0.849242 s. The first/cold sample remained an outlier; the earlier uniformly warm result is not substituted for it. This Apple metric records animation intervals, not individual frame times or a zero-hitch guarantee.
