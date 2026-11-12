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

Synthetic acceptance covers many inline links without prefetch, exact-version/layer/hash admission, safe original text, keyboard dismissal/focus restoration, narrow viewports, scrolling dialog hit-testing, cancelled/late-account responses and preservation of unsent drafts. Provider, installed-app and publication evidence is recorded below after delivery checks complete.

## Consolidation verification — November 13

The active author checkout was read without changing its files or Git state. The first 37-file snapshot is preserved in `d714659`; its integration with consolidated card sessions is `610d313`. A second coherent 46-file snapshot, captured on November 12 at 15:56:05 UTC from `35b75bc`, is preserved in `8b2a69a`. Both captures compared file hashes before and after copying, including nonignored new files. The author's subsequent `67909e9` commit is integrated as an ancestor, including its conditional citation guidance and collision-safe preview IDs. Further author edits are reported separately from this cutoff.

Integration retains revisioned card contexts, eligible history and Memory manifests, typed Reply quotes, frozen admission/retry payloads, source-read scopes, quiet navigation, rich batch retrieval and the existing Codex tool guards. A citation preview supplies only record ID/version to its selected permission scope, while keeping coordinate/hash in the exact read arguments. Both Mac and Web preview paths were checked against a disposable real service: an older original and transcript remain readable, incorrect hashes and another account's records are rejected, and a late logout result cannot display source text.

Citation admission recognizes both the service and Mac connector identifiers. Rich batches admit only returned text members, excluding metadata, candidates, failures and continuation references. Explicit fresh contexts retire earlier runtime receipts and supplied excerpts while keeping older replies inspectable. A completed reply's citation catalog is authoritative even when a recent receipt contains an omitted read. Cloud compilation and remote admission/claim carry inspected citation provenance separately from broad permission dependencies, so a search candidate cannot become a citation through a later follow-up. The service citation projection remains a subset of saved sources; the source-bound conversation and sync read gates remain intact.

Local verification passed 161 focused service/host/tooling tests and 22 distinct citation rendering/interaction checks (20 browser checks across Chromium and WebKit, plus two pure renderer checks). These include keyboard navigation, Escape, narrow viewports, top-layer modal hit-testing, delayed account responses, previous-Agent history and unsent-draft preservation. The assistant bundle, TypeScript, source syntax, local resources and document links passed. No SwiftUI source changed relative to the consolidation base; no native build, provider call, installed-app test or publication was performed for this integration.
