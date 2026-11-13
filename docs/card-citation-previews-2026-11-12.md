# Inline card citations — November 12, 2026

The owner requested many source-card links within an insight, with a quiet hover preview of each card. This extends the existing exact-version source reader rather than creating a report store or another Agent permission.

## Reading behavior

Assistant observations can carry short source links next to the relevant claim. The host recognizes `[short label](#tormie-source/UUID/VERSION/COORDINATE)`, with `original_text` and `derived_transcript` kept distinct. The URL is only a source selector: the host resolves its immutable hash and source metadata from trusted evidence. An unknown ID, a different version/layer, or conflicting revision hashes cannot become a working link. Authored originals, code blocks and ordinary external links keep their existing behavior.

Hovering briefly or focusing a citation opens one compact preview with the source date when supplied, the cited text layer/version, readable preserved line breaks and an Open cited version action. Moving into the preview keeps it open. Escape dismisses it; Arrow Down from a focused citation reaches its open action. Clicking the citation also opens the existing exact-source reader, including on touch surfaces. Small windows keep the preview within the viewport. Browser top-layer placement prevents scrolling result dialogs from clipping it; reduced-motion settings remove its entrance animation.

Rendering an insight with many links does not fetch every card. A preview reads only its selected saved version, with a bounded Unicode text length and an abort signal. Preview text is plain text, never executable markup or an automatically loaded remote image. Closing the preview, replacing its reply, leaving the account or retiring the workspace discards pending results. No preview text is stored in browser storage.

## Evidence and authorization

Sources come from explicit frozen source excerpts and successful exact reads/context packs. Search candidates, term occurrences and inferred groups do not independently establish that an original was inspected. Successful reads from earlier turns remain available only in their existing conversation; a later run cannot authorize an older reply retroactively. Delegated and remote excerpts retain their known text layer and remain excerpts.

An inline link never grants an Agent additional access. A person's deliberate preview uses the existing authenticated source-read surface with a selected exact reference; ownership, deletion and revision-hash checks still apply. Original-card and library grants, tool budgets, account isolation and the separate exact-content collection-save confirmation are unchanged. Citation quantity follows the evidence needed for the answer, not a forced number of tool calls or sources. Existing shared-service source-count and quote budgets still apply.

The bundled Card insight instructions and host prompts describe this format. Existing selected Skill versions and customized instructions remain immutable; the host supplies the citation convention to current runs without changing their grants. The Mac shared Tormie adapter supplies the same formatting convention to newly admitted requests while retaining already frozen requests.

## Surfaces and verification

The shared Markdown renderer, Mac conversation/result reader, shared Web conversation, streaming assistant-ui replies, expanded record results, independent result reader and previous-Agent conversation all use the same citation and preview behavior. This is a desktop browser/WebView interaction; no SwiftUI iOS interface or physical-device acceptance is implied.

Synthetic acceptance covers many inline links without prefetch, exact-version/layer/hash admission, safe original text, keyboard dismissal/focus restoration, narrow viewports, scrolling dialog hit-testing, cancelled/late-account responses and preservation of unsent drafts.

## Daily Mac delivery verified November 13

[PR #68](https://github.com/getyak/tormie/pull/68) carries this implementation. The owner's existing `~/Applications/Tormie.app` was updated and restarted with its original runtime configuration, native executable code and quiet-navigation overlay preserved. Thirteen reviewed runtime resources match the candidate manifest; deep/strict signature verification passed. The previous application and quiescent local state remain available privately for rollback. All 5,063 originals present before the first activation retain their exact text and content versions; the new synthetic acceptance card is separate.

Fresh native and server identity checks matched the registered dedicated test account before creating that explicitly synthetic card. The existing Codex contact retained its original eight tools, current-card scope and selected insight Skill. Its normal insight generated two canonical source links. A separate explicit acceptance request performed a real `tormie_notes_read` and generated three nearby links to the correct saved version. The installed application's own HTTP surface and shipped assets were then exercised in WebKit: hover returned the exact original, Open cited version showed that same text, and the unsent draft remained intact. These two deliberate source reads succeeded without dispatching another model request. Collection saving still lacks automatic approval and retains its separate review.

The installed check caught a request-contract mismatch that browser-only fixtures had accepted: selected scope permits record ID/version only. Both preview clients now keep coordinate/hash in the read arguments while narrowing scope with record ID/version. A real `CardToolRoutes.scope` and `CardTools.execute` regression covers original and transcript layers, hash mismatch rejection and the unchanged scope contract. No service permission rule was loosened.

Final verification:

- `npm run check` passed.
- Complete `npm test`: 1,107 tests, 1,106 passed, zero failed and one existing owner-private-overlay environment skip.
- Focused Mac coverage: 89 passed; separate capture regressions: 25 passed.
- Final scope-contract and affected browser/Mac HTTP checks: 67 passed.
- Actual installed Codex/provider and shipped WebKit hover/open/draft acceptance passed. Synthetic browser cases also exercised eight distinct card versions and 90 inline references without prefetch.

Two prompt-budget regressions found during the full run were corrected by loading detailed citation instructions only for source analysis. The existing input, tool-loop and feedback-context budgets remain unchanged. Final source checks passed after that correction and the scope-contract fix.

Hosted Actions were skipped to preserve the owner's zero-cost CI policy. This delivery updates the daily Mac application and shared Web/service source; it does not claim a shared-service/Web deployment, native iOS release, physical-device interaction or private-history model dispatch. Installed acceptance used a WebKit browser against the native-owned helper and actual shipped resources, not a claim of manual pointer testing inside the Cocoa window. Private receipts, resource manifests and synthetic screenshots remain outside Git.

## Consolidation verification — November 13

The active author checkout was read without changing its files or Git state. The first 37-file snapshot is preserved in `d714659`; its integration with consolidated card sessions is `610d313`. A second coherent 46-file snapshot, captured on November 12 at 15:56:05 UTC from `35b75bc`, is preserved in `8b2a69a`. Both captures compared file hashes before and after copying, including nonignored new files. The author's subsequent `67909e9` commit is integrated as an ancestor, including its conditional citation guidance and collision-safe preview IDs. Further author edits are reported separately from this cutoff.

Integration retains revisioned card contexts, eligible history and Memory manifests, typed Reply quotes, frozen admission/retry payloads, source-read scopes, quiet navigation, rich batch retrieval and the existing Codex tool guards. A citation preview supplies only record ID/version to its selected permission scope, while keeping coordinate/hash in the exact read arguments. Both Mac and Web preview paths were checked against a disposable real service: an older original and transcript remain readable, incorrect hashes and another account's records are rejected, and a late logout result cannot display source text.

Citation admission recognizes both the service and Mac connector identifiers. Rich batches admit only returned text members, excluding metadata, candidates, failures and continuation references. Explicit fresh contexts retire earlier runtime receipts and supplied excerpts while keeping older replies inspectable. A completed reply's citation catalog is authoritative even when a recent receipt contains an omitted read. Cloud compilation and remote admission/claim carry inspected citation provenance separately from broad permission dependencies, so a search candidate cannot become a citation through a later follow-up. The service citation projection remains a subset of saved sources; the source-bound conversation and sync read gates remain intact.

Local verification passed 161 focused service/host/tooling tests and 22 distinct citation rendering/interaction checks (20 browser checks across Chromium and WebKit, plus two pure renderer checks). These include keyboard navigation, Escape, narrow viewports, top-layer modal hit-testing, delayed account responses, previous-Agent history and unsent-draft preservation. The assistant bundle, TypeScript, source syntax, local resources and document links passed. No SwiftUI source changed relative to the consolidation base. These focused checks did not include a native build, provider call, installed-app test or publication. The final combined source checks are recorded in [the consolidation report](source-consolidation-2026-11-12.md).
