# Repository map

```text
tormie/
  apps/
    website/         Independent public product site and TestFlight applications
    web/             Live shared-service client and bounded device outbox
    macos-prototype/ Native Mac shell, local host, Agent runtime and packaging
    ios/             SwiftUI client, Keychain, recovery and platform tests
    watch/           Apple Watch client
    windows/         Native WinUI desktop client
  server/            Shared API, originals/revisions, auth, sync and providers
  packages/
    cli-rs/          Rust CLI invoked by scripts/run-rust-cli.mjs
    public-cli/      npm launcher and bundled MCP entry
    cli/             JavaScript client and workspace helpers
    mcp/             MCP server for external tools
    importer/        flomo import
    knowledge/       Shared retrieval and tool contracts
  ops/               Service deployment and operations
  design/
    tokens.css       Shared visual vocabulary
    workspace.css    Apply that vocabulary to the migrated Web UI
  contracts/         Proposed shapes and synthetic validation examples
  scripts/           Preview server, brand generator and source checks
  tests/
    server/          Service behavior and account boundaries
    integration/     Cross-client behavior and CLI
    web/             Browser behavior checks with synthetic data
    tooling/         Preview server boundaries
  docs/              Product, decisions, migration and verification
  AGENTS.md          Shared collaboration and product rules
  CLAUDE.md          Claude entry point and actual commands
  DESIGN.md          Brand, visual system and interaction guidance
```

## Responsibility boundaries

GitHub owns source and review. Linear owns planned delivery work. Notion owns project knowledge and decision context. Their current project links are in [setup.md](setup.md). No team membership, organization permissions or external workspace settings are changed by this source migration.

The Web and iOS clients consume the active `docs/api-v1.md` API. The selected backend is described in `docs/adr/0001-shared-service-and-client-boundaries.md`. `contracts/` retains frozen architecture proposals, not executable runtime migrations. `server/` owns the actual schema and transactional behavior. Keep proposed Memory/permission/deletion graphs distinct from implemented boundaries.

Keep source records, media, transcripts, reference snapshots, later interpretations and action approvals separate in future implementation. Referencing a source does not authorize sending a message or executing a tool. Production persistence, conflict resolution and permissions require their own implementation decisions.

## Runtime entry points

`scripts/serve.mjs` serves the browser shell and selects the service mode. `server/http.mjs` creates the API application. `apps/web/boot.js` loads `workspace.mjs` for every application launch. The public website builds separately. Its illustrations and the companion specimen are isolated from account capture.

### Client entry points and Agent authority

- Web has one account shell. The worker caches public assets only. The former browser-only store is never imported, sent or erased by startup.
- iOS simulator and device share `apps/ios/TormieReleaseApp.swift`. Build configuration selects the service and app identity. Synthetic media belongs in tests.
- Mac starts in `TormieMac.swift`. The loopback helper in `server.mjs` is inert until `account-sync.mjs` selects a verified account or opens a pre-existing local archive. `local-store.mjs` owns persistence. The historical bundle identifier, Keychain scope, data path and archive draft key preserve upgrades. No new archive is seeded.
- Connection checks availability. Setup stores a profile. Opening Chat restores the editor. Sending a message or inviting an Agent admits work. An explicit rule can separately route future captures. Reopening a source, importing and synchronizing never imply an invitation.
- The unmodified bundled planning method is retired by fingerprint. Customized versions, historical profiles, source versions, messages, receipts and files stay with their owner. A running response takes precedence over a queued follow-up. The open discussion owns the details for its note.

[Zed’s external Agent workflow](https://zed.dev/docs/ai/external-agents) separates installation from threads. [ACP session setup](https://agentclientprotocol.com/protocol/session-setup) distinguishes creating and loading sessions. Tormie uses the same separation of user intent while keeping [Pi RPC](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md) behind the local adapter. Connecting a client does not require a trial prompt or a protocol change.

### Shared desktop

The account desktop is owned by `apps/web/desktop-application.mjs`, with `desktop-notes.mjs`, `desktop-feed.mjs` and `desktop-capture-controller.mjs`. Web uses `browser-desktop-entry.mjs`; Mac uses `web/mac-desktop-entry.mjs` and `web/shared-workspace-host.mjs`. `desktop-assets.json` is consumed by static serving, the public offline shell and Mac packaging. The installed Mac client mounts the account desktop as soon as its session is restored. Local Agent chat, Agent setup, and the local originals view use a pane inside that same desktop. Optional service capabilities control features within the desktop. The explicit examples and sign-in entry have their own rendering paths. See the [shared desktop design](superpowers/specs/2026-11-14-shared-desktop-application-design.md).

Add shared desktop modules and styles once to `apps/web/desktop-assets.json`. The Web server and offline worker consume it directly. Mac serving and packaging use `apps/macos-prototype/desktop-assets.mjs`, which adds Mac-only inline attachment drafts. Keep browser-only resources in the Web routes and worker. Run `node --test tests/tooling/shared-desktop.test.mjs apps/macos-prototype/tests/package-runtime.test.mjs tests/web/note-order-worker.test.cjs` to check delivery.

Pure shared domain rules imported by the service, packages or Mac local host live beside the shared desktop assets in `apps/web/`: `note-filter-terms.mjs`, `card-citation-core.mjs`, `record-link.mjs`, `record-text-layer.mjs`, `record-tags.mjs`, `note-location.mjs`, `featured-places.mjs` and `reply-excerpt.mjs`. These leaf modules contain no imports, DOM or presentation code, are listed in `desktop-assets.json` and are delivered through preview serving, the offline worker, self-hosted staging and the Mac package. Their DOM-bearing companions (`card-citations.mjs`, `desktop-card-menu.mjs`) re-export the exact shared rules. [Shared domain checks](../tests/tooling/shared-domain.test.mjs) guard service imports and all four delivery paths before adding more.

## Feature ownership

`server/gmail.mjs` implements the bounded first-party Gmail tools and canonical MIME/review. `server/connections.mjs` owns account connection storage, independent Agent grants, OAuth and single-use prepared calls; `server/run-tools.mjs` binds cloud chat approval to persisted exact tool requests. The Mac `account-connections.mjs` projects credential-free shared connections and routes Pi through the same service. See [shared connections and Gmail](shared-mcp-gmail-2026-11-11.md).
Card discussions use `server/conversation-contexts.mjs` for owned bindings, workspace listing and work projection, with additive association migrations in `server/conversation-context-schema.mjs`. `server/conversation-tools.mjs` and `server/conversation-evidence.mjs` implement bounded account reads and current evidence checks. `packages/conversation-tools/contract.mjs` defines the common tool arguments, excerpts and pagination shared by the service and Mac reader. CLI and MCP delegate account reads through the service.

The shared Web conversation controller lives in `apps/web/workspace-conversations.mjs`. `account-conversation.mjs` owns the actual editor, delivery and recovery UI. On Mac, `apps/macos-prototype/web/conversation-directory.mjs` projects local rows and federates them in the host. The shared editor opens beside that directory on wide windows. `local-conversation-reader.mjs` and `conversation-connection.mjs` keep local Pi history and account retrieval separate.

Shared voice processing is owned by `server/voice-jobs.mjs` (durable explicit ASR admissions and current-record progress), `server/audio-waveform.mjs` (bounded deterministic cached amplitude envelopes) and `server/asset-stream.mjs` (owned original byte-range delivery). `apps/web/voice-player.mjs`/`.css` provide one text-first waveform player for Web and the macOS host; native integration lives in `apps/ios/VoiceWaveform.swift` and the existing service/store/player files. See the [shared contract](superpowers/specs/2026-11-11-shared-voice-waveform-design.md).

Built-in collaboration lives in `server/agent-collaboration.mjs`, with session-bound outbound host routes in `server/collaboration-http.mjs`. `server/web-search.mjs` adapts the official DeepSeek Search/Fetch APIs. Both reuse `server/run-tools.mjs`. The Mac helper's `agent-host.mjs` registers local Pi contacts, claims tasks and persists result acknowledgements without passing an account credential to Pi. See the [dated tool assessment](tools-exploration-2026-11-11.md).

Conversational onboarding is owned by `server/onboarding.mjs`. Remote MCP connections use `server/connections.mjs` and its DNS-pinned `connections-network.mjs` transport, distinct from `packages/mcp/` exposing Tormie to other clients. Web surfaces are `workspace-onboarding.mjs`/`workspace-connections.mjs`; native policy and views are in `ConversationOnboarding.swift`, `OnboardingGuidance.swift` and `AgentConnections*.swift`. See the [delivery record](onboarding-and-connections-2026-10-31.md).

`packages/knowledge/card-schema.mjs` shares dependency-free card wire schemas with the service and offline CLI discovery. Rust command parsing lives in `packages/cli-rs/src/cli.rs` and retrieval in `packages/cli-rs/src/knowledge.rs`. The portable `skills/tormie-cli/SKILL.md` guides terminal Agents.

External agent workspace inspection is shared by CLI/MCP in `packages/cli/workspace.mjs`; `packages/mcp/errors.mjs` projects redacted operation/retry outcomes. MCP pins the verified account and requires caller-owned keys for writes. See the [agent interface record](agent-interface-2026-11-10.md).

`server/run-tools.mjs` owns durable chat approvals and bounded tool continuations; `server/connection-catalog.mjs` supplies connection presets. `workspace-chat-tools.mjs` owns approval decisions without creating user messages. The editable `apps/web/assistant-ui/` React island renders replies and tool cards through the existing external store; `workspace-chat-attachments.mjs` stages unsent original files. `scripts/build-chat.mjs` bundles the island for the fixed Web resource allowlist.

`server/record-activity.mjs` reads bounded, interactive-only source-linked work. `apps/web/workspace-record-work.mjs` owns contextual state/result disclosures, a dedicated result reader and draft-only cross-record review preparation. Styling is in `design/workspace-record-work.css`; original saving and dispatch remain in `workspace.mjs`.

## Templates

- Agent guidance: one shared `AGENTS.md` with a short `CLAUDE.md` entry point, to avoid conflicting duplicate rules.
- Design: the design-consultation document structure, adapted to the record workspace and actual platform typography. The visual direction is informed by the design-judgment lenses.
- Changes: small pull requests using `.github/PULL_REQUEST_TEMPLATE.md`; record checks and unverified behavior. Linear remains the planning source rather than duplicating every task as a GitHub issue.
- New proposals: describe status, alternatives, data boundaries, acceptance evidence and open decisions in a focused document. A prototype is evidence for an interaction, not proof of a production architecture.

## Agent module

`server/agents.mjs` is the shared agent ownership/identity/space/conversation interface. `server/agent-space.mjs` owns versioned configuration and bounded saved context; `server/agent-tasks.mjs` owns deliberate service scheduling. All invocations use the existing `server/runs.mjs` through the Agent module. Native models, persistence and views are in `apps/ios/AgentSpace*.swift`. See [ADR 0002](adr/0002-shared-agent-module.md).

## Record tag navigation

`server/tags.mjs` parses and normalizes derived tag navigation without rewriting source text. `server/store.mjs` owns current-record index maintenance, account-scoped hierarchy counts and exact paginated filtering; `server/http.mjs` exposes the tag scope echo and catalog. Web integrates in `workspace.mjs`/`workspace-cards.mjs`. Native `RecordTags.swift`/`RecordTaggedText.swift` preserve full-source tag spans, and `RecordTagScope.swift` isolates server results, request identity and cached-only fallback from the accumulated account cache. See the [delivery record](tag-navigation-2026-11-01.md).

## Public website

`apps/website/` builds a separate public marketing site. `src/home.js` and `src/home-sections.js` own the homepage. The scroll film lives at `/story/`. `src/film-world.js` owns progressive Three.js paper depth; `src/film-motion.mjs` samples the persistent DOM objects’ continuous motion; `src/main.js` coordinates motion and the consented application form. `src/device-relay.js` and `src/relay-motion.mjs` own the continuous platform sequence using captured application interfaces. `worker/index.mjs` serves public assets and the bounded early-access endpoint. Its D1 schema, tests and deployment template remain within that directory; private application data and account-specific deployment state are excluded.

`src/main.js` mounts `src/scroll-story.js` on the story page. `src/creative-package.mjs` keeps its selected originals, outline, illustrative captions and downloadable standalone gallery together. `src/playground/story.js` retains the earlier direct four-chapter case, and `story-data.mjs` owns their shared immutable fictional sources. The separate `playground/` Vite entry uses `src/playground/sample-api.mjs` to run the real Web client against isolated in-memory examples; `src/playground/mac.js` is the labeled browser recreation of the local Mac preview. `vite.config.js` confines client-label, asset and outbox adaptations to this public build. See [continuous-film verification](website-continuous-film-2026-11-11.md) and [earlier iteration boundaries](website-playground-2026-11-11.md).

The living companion, phrase streams, photographic assets and cross-platform capture provenance are recorded in [the platform film delivery](website-living-platform-film-2026-11-11.md). Public screenshots contain only new synthetic test content; the Watch screenshot is native visual evidence from a seeded production-view host, not paired-device transport evidence.

## Device sessions

`server/session-devices.mjs` owns credential-free interactive-session activity/history. Shared settings use `apps/web/account-devices.mjs` and `.css`; Mac admits those assets and the bounded device API through its existing host. Native models/service methods live in `ServiceClient.swift`; `DeviceSettings.swift` is the App settings destination. See [delivery and verification](devices-2026-11-12.md).

## Remote Agent conversations

`server/remote-agent-chat.mjs` owns human-sent remote tasks, bounded historical excerpts, installation-wide execution slots and confirmed shared replies. `server/agent-collaboration.mjs` owns authenticated host presence and the existing separate delegation ledger; `collaboration-http.mjs` routes the outbound host transport. Mac `agent-host.mjs` persists receipts and `server.mjs` admits fresh tool-free remote runtimes. Native `AgentSpaceViews.swift` owns the paged Agent selector; `WorkspaceStore.swift` owns availability, per-Agent drafts and actual-payload send/recovery policy. See [delivery evidence](mobile-local-agents-2026-11-12.md).

Account capability setup is owned by `server/capability-library.mjs`, immutable text packages by `server/skill-library.mjs`, migration by `server/capability-migrations.mjs`, and HTTP administration by `server/capability-routes.mjs`. `packages/capabilities/tool-alias.mjs` preserves exact connection/tool identities. The shared Web/Mac editor is `apps/web/capability-settings.mjs`; native models and views are `apps/ios/Capability*.swift`. Mac execution composes account projection, a private capability MCP bridge, invocation leases, local ceilings and task-bound host-local receipts without copying credentials into model input. See `docs/unified-capabilities-2026-11-13.md` for acceptance evidence.

Native settings starts in `apps/ios/AppSettings.swift`: a compact home, scoped AI/capture preferences, device/sync and help destinations. `AccountSettings.swift` owns account actions; `DeviceSettings.swift` retains device sessions and the canonical provider consent/data-deletion controls. Account navigation retires with the authentication epoch.
