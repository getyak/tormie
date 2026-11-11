# Mac Agent work refinement

Status: implemented locally. The owner approved adapting the inspected CrommaCode mechanisms on November 11, 2026. This is a refinement of the existing Mac notes workspace; no service deployment or installed-app replacement was performed.

## What changed and where

| Surface | Implementation | Result |
| --- | --- | --- |
| Note feedback | `apps/macos-prototype/web/work-card.mjs`, integrated in `app.mjs` | Existing Agent reply entrance becomes a compact work summary with real executor, location and run state |
| Evidence | Native Sources / Activity / Results disclosures | Default closed; each disclosure and focused summary survives state updates, including closed service calls and expanded exact arguments |
| Source inspection | Shared exact snapshot helper and delegated-source list | Current edits never replace an older cited source; delegated quotes are explicitly selected excerpts and every supplied source is inspectable |
| Tool approval | Existing capability dialog opened directly from work card | Exact arguments remain reviewable; opening a dialog is not a tool decision or dispatch |
| Keyboard access | Modal focus restoration and visible-control cycling | Approval receives focus; Tab stays inside, source links and argument blocks remain reachable, Escape returns to the original action |
| Agent identity | Sidebar, Agent contacts, Pi profile and discussion | Existing folded-paper/initial avatars remain consistent; sidebar displays actual readiness text rather than an invented online claim |
| Material hierarchy | Shared tokens in `work-ui.css` | Selected navigation, recipients, settings controls and pending decisions use restrained raised surfaces; original notes and reading typography stay flat |
| Runtime delivery | Explicit `work-card.mjs` route in Mac helper | New module loads through the actual helper and packaged Mac resources |

The implementation keeps original notes, generated interpretation, external service receipts and verified local files separate. It reuses the existing result reader and artifact inspection/reveal actions. There is no new scheduler, automatic historical processing, tool authority, provider fallback or model request on disclosure opening.

## Reference decisions

CrommaCode's inspected raised selected controls, adjacent identity/state and grouped task views informed these changes. Tormie retains its existing white/sage palette, system sans-serif reading text and folded-paper identity. The reference's pixel world, rankings and many persistent tabs were deliberately not transferred: they would compete with capturing and returning to a note.

The initial rendered pass caught a capability primary-button color collision. The selector now excludes capability primary/quiet buttons, and browser verification checks that the approval label differs from its surface. Review also caught approval focus escaping into the background and receipt state resetting on refresh; both have Chromium/WebKit regressions. The explicit focus-cycle fix initially skipped Markdown source links; its control list now includes anchors and summaries, with an additional regression in both engines.

## Rendered acceptance

The flow under test is: notes workspace → inspect Agent work or review a requested tool → read an exact source/result → return with the writing draft and focus preserved.

Browser plugin availability: absent. Used the repository's Playwright Chromium and WebKit fixtures, plus a separate real-helper WebKit run with a synthetic Pi executable. No private account, original archive or provider credentials were used.

| Check | Evidence |
| --- | --- |
| Page identity / meaningful content | Tormie title and notes render through fixtures and actual helper |
| Framework overlay / page errors | None in the verified flows |
| Source version and authority | Old transcript snapshot, multiple selected delegation excerpts, no mutations while inspecting or reviewing |
| Keyboard and state updates | Approval focus, Tab/Shift+Tab, source link reachability, nested exact arguments and retained capture/reading position |
| Responsive layout | 1200 × 820 desktop, 720 × 760 narrow work/approval, existing 380 × 280 quick capture |
| Actual local run | Synthetic record → completed Pi task → verified artifact visible → exact source inspection → back to note; HTTP 200 for the new module |
| Screenshot inspection | Desktop, narrow, approval and result frames plus actual-helper WebKit evidence; all synthetic, retained outside Git |

## Executed checks and limits

- `npm run check`: passed.
- Full server/Web/tooling suite with `--test-concurrency=2`: 558 cases, 557 passed, one existing owner-private overlay skip, zero failures. The first default-concurrency attempt encountered unrelated Web browser timeouts and a stuck browser teardown; it was stopped. Account-context tests separately passed 9/9 before the complete bounded rerun.
- Mac suite with `--test-concurrency=2`: 181/181 passed. All focused review regressions also passed independently in Chromium and WebKit (4/4).
- Mac application build: succeeded; refreshed resources and ad-hoc signature verification succeeded. The separate preview uses an isolated synthetic workspace and fixture Pi, with no remote service connection.
- No Swift source changed. No iOS build, physical-device acceptance, real DeepSeek retrieval, paid provider call, production activation or TestFlight publication was performed for this UI refinement.

Evidence is retained outside Git in `~/.codex/outputs/tormie-work-refinement-20261111/`. The Mac preview is a local review artifact, not a published release. The provider adapter and owned-Agent collaboration contracts remain described in their November 11 documents.
