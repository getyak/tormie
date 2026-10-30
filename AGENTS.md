# Working in Tormie

## Start here

Read `docs/product.md`, `docs/decisions.md` and the relevant files before changing behavior. Keep the distinction between confirmed decisions, proposals, implementation and verification explicit.

## Product boundaries

- Tormie is the current product name. Mori, Moray, Jotvale and Midge are historical design explorations, not alternative production names.
- Preserve original inputs. Do not replace raw records with transcripts, summaries or Memory.
- Keep originals, transcripts, later interpretations, proposals and outcomes distinguishable.
- AI interpretations need inspectable source references and a correction path.
- Quoting a note is not permission to send a user message or run a tool. Reopening the same cited version should reuse its reference context.
- Default capture feedback should be brief. Avoid streaks, emotional pressure and automatic long commentary.

## Repository workflow

Use small, reviewable changes. Product-facing text and repository documents are English-first. Do not select a framework, database, hosting platform or license as a side effect of editing the project scaffold.

The live iPhone client and tag-driven internal TestFlight pipeline exist. Read `docs/testflight.md` before releasing. Run native checks and verify a simulator or device build for native changes. Report checks actually run, Apple processing/distribution status and unverified device behavior separately. This does not establish public production readiness.

Keep credentials, private records, account-specific administration links, local exports and temporary assets out of Git. Use synthetic content when a demonstration needs data, and label it as synthetic.

The domain is registered. DNS, email and deployment changes are separate operations and should follow the user's current authorization and the actual environment.
