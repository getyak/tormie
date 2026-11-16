# Working in Tormie

## Start here

Read `docs/product.md`, `docs/decisions.md` and the relevant files before changing behavior. Keep the distinction between confirmed decisions, proposals, implementation and verification explicit.

Read `DESIGN.md` before visual changes. `docs/structure.md` describes the repository layout; `docs/migration.md` records prototype provenance.

## Product boundaries

- Tormie is the current product name. Mori, Moray, Jotvale and Midge are historical design explorations, not alternative production names.
- Preserve original inputs. Do not replace raw records with transcripts, summaries or Memory.
- Keep originals, transcripts, later interpretations, proposals and outcomes distinguishable.
- AI interpretations need inspectable source references and a correction path.
- Quoting a note is not permission to send a user message or run a tool. Reopening the same cited version should reuse its reference context.
- Default capture feedback should be brief. Avoid streaks, emotional pressure and automatic long commentary.

## Repository workflow

Use small, reviewable changes. Product-facing text and repository documents are English-first. Do not select a framework, database, hosting platform or license as a side effect of editing the project scaffold.

Live Web/SwiftUI clients and an owner-private shared service exist; the earlier synthetic demos are explicit alternate entry points. The native tag-driven internal TestFlight pipeline is documented in `docs/testflight.md`; public production readiness is not claimed. Read `docs/api-v1.md` and `docs/delivery-2026-10-30.md` for actual runtime and acceptance boundaries. Use `npm run check` and `npm test` for server/Web/tooling changes, and native tests plus simulator build for native changes. Frozen proposal-contract changes need their optional validator. Report checks actually run and distinguish provider, service, simulator and physical-device evidence.

Keep credentials, private records, account-specific administration links, local exports and temporary assets out of Git. Use synthetic content when a demonstration needs data, and label it as synthetic.

The owner authorized the supplied private flomo archive for import and local reconciliation. That does not authorize putting its contents in fixtures, screenshots, logs, telemetry or automatic model/ASR calls. New capture feedback and explicit transcription remain separate visible actions. API tokens require source/history read scopes before they can include those data in a write or model request.

The domain is registered. DNS, email and deployment changes are separate operations and should follow the user's current authorization and the actual environment.

## Account boundaries

The assistant testing account and the owner's private account are distinct accounts. Different email addresses must not be linked or merged. Multiple sign-in methods may share an account only when their verified email matches that account. A previous cross-email binding is an error, not authorization to use private data.

Routine testing uses the dedicated assistant test workspace and synthetic content. Private-account operations require the owner's specific authorization. Never use a workspace with unresolved account ownership for testing; limit necessary boundary audits to identity metadata.

On November 14, 2026, the owner separately authorized copying their 5,025 notes and 203 original attachments into the production assistant test account; see [the scoped copy record](docs/test-account-note-copy-2026-11-14.md). Those copied records remain private content. This authorization does not permit publishing them in fixtures, screenshots, logs or telemetry, bulk model/ASR processing, or merging the two accounts. Continue using synthetic inputs for new test captures and provider checks.

The legacy mixed binding was separated and verified on November 1, 2026; see [the dated isolation record](docs/account-isolation-2026-11-01.md). Resolve the dedicated test email against the intended service before data operations, and verify that its UUID differs from the private account. Do not reuse legacy shared-identity UUIDs, import plans or token tools.
