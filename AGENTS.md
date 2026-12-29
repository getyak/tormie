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

## Desktop Notes cards

Use the shared `desktopCard` template in `apps/web/desktop-view.mjs` and its stylesheet in `apps/web/desktop-surface.css` for desktop Notes. The feed, search, filters, local archive, and inline editing share the card frame, timestamp row, typography, padding, and list spacing. Picture, attachment, and transcript layouts belong inside the shared frame. Let each card grow with its content, keep the desktop column width capped, and let search highlight text without changing its layout. When changing a card, compare the same note across its reading, search, and editing entry points.

## Repository workflow

Use small, reviewable changes. Product-facing text and repository documents are English-first. Keep the project's [Apache 2.0 license](LICENSE) and any third-party notices with redistributed source.

Read `docs/api-v1.md` for the shared service and `docs/delivery-2026-10-30.md` for dated verification. The local native checks and manual TestFlight pipeline is documented in `docs/testflight.md`. Use `npm run check` and `npm test` for server, Web and tooling changes. Use native tests and a simulator build for native changes. Frozen proposal-contract changes need their optional validator. Report checks actually run and distinguish provider, service, simulator and physical-device evidence.

Use the [CI verification guide](docs/ci-checks.md) for updates. Check the plan and final `check` status for the exact PR revision. After a squash, verify the resulting tree and the main workflow's reuse decision before scheduling duplicate checks. Run relevant tests outside the shared inventory on their own platforms. Keep native verification and publication separate.

Keep credentials, private records, account-specific administration links, local exports and temporary assets out of Git. Use synthetic content when a demonstration needs data, and label it as synthetic.

For owner-authorized Agent evaluations, retain the test account, isolated workspaces and receipts for later inspection. Follow the [evaluation guide](scripts/agent-eval/README.md). Give the owner one private entry point for the results and usage. Report total campaign usage separately from one person's capture and conversation usage.

Keep imported originals private. Imports must not trigger model or speech processing. New capture feedback and explicit transcription remain separate visible actions. API tokens require source and history read scopes before they can include data in a write or model request.

## Local updates and releases

When the owner requests a Tormie update, rebuild, or release, review the entire local repository before choosing the build source. Inspect the primary checkout, local branches, and every linked worktree for uncommitted changes, new source files, unpushed commits, and unmerged work. Check for changes already integrated under a different commit. Reconcile the latest local code for Tormie into the build source, including plugin, extension, and shared asset changes. Preserve divergent work and surface unresolved conflicts or exclusions before presenting the update as complete.

Build and verify each requested destination from the reconciled source. Check that separately packaged plugins or extensions are included or updated through their own build and installation paths. In the handoff, identify the exact source revision and installed build for each destination, with any components that are still pending. Keep delivery within the destinations the owner requested.

## Account boundaries

Use a dedicated test workspace and synthetic content for routine checks. Confirm the service origin and authenticated account UUID before touching account data. If account ownership is unclear, limit checks to identity metadata. Account operations on a user's data require their specific authorization.

Different email addresses require separate accounts. An explicitly linked sign-in method may reuse an account only after verified identity checks. See [account isolation](docs/account-isolation-2026-11-01.md) for the migration and recovery boundaries. Notes transferred between workspaces retain their privacy. See [workspace copy safeguards](docs/test-account-note-copy-2026-11-14.md).
