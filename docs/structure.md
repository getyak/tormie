# Repository map

Conversational onboarding is owned by `server/onboarding.mjs`. Remote MCP connections use `server/connections.mjs` and its DNS-pinned `connections-network.mjs` transport, distinct from `packages/mcp/` exposing Tormie to other clients. Web surfaces are `workspace-onboarding.mjs`/`workspace-connections.mjs`; native policy and views are in `ConversationOnboarding.swift`, `OnboardingGuidance.swift` and `AgentConnections*.swift`. See the [delivery record](onboarding-and-connections-2026-10-31.md).

`server/run-tools.mjs` owns durable chat approvals and bounded tool continuations; `server/connection-catalog.mjs` supplies connection presets. `workspace-chat-tools.mjs` renders separate approval/result cards without creating user messages.

This is a lightweight, multi-platform source layout. It is not a framework starter or a commitment to a production monorepo tool.

```text
tormie/
  apps/
    website/         Independent public product site and TestFlight applications
    web/             Live shared-service client and bounded device outbox
    ios/             Live SwiftUI client, Keychain, recovery and platform tests
  server/            Shared API, originals/revisions, auth, sync and providers
  packages/          flomo importer, CLI/export, MCP and harness
  design/
    tokens.css       Shared visual vocabulary
    workspace.css    Apply that vocabulary to the migrated Web UI
  contracts/         Proposed shapes and synthetic validation examples
  scripts/           Preview server, brand generator and source checks
  tests/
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

`apps/website/` builds a separate public marketing site. `src/film-world.js` owns progressive Three.js paper depth; `src/film-motion.mjs` samples the persistent DOM objects’ continuous motion; `src/main.js` coordinates motion and the consented application form. `src/device-relay.js` and `src/relay-motion.mjs` own the continuous platform sequence using captured application interfaces. `worker/index.mjs` serves public assets and the bounded early-access endpoint. Its D1 schema, tests and deployment template remain within that directory; private application data and account-specific deployment state are excluded.

`src/playground.js` exposes the homepage’s continuous scroll film from `src/scroll-story.js`. `src/creative-package.mjs` keeps its selected originals, outline, illustrative captions and downloadable standalone gallery together. `src/playground/story.js` retains the earlier direct four-chapter case, and `story-data.mjs` owns their shared immutable fictional sources. The separate `playground/` Vite entry uses `src/playground/sample-api.mjs` to run the real Web client against isolated in-memory examples; `src/playground/mac.js` is the labeled browser recreation of the local Mac preview. `vite.config.js` confines client-label, asset and outbox adaptations to this public build. See [continuous-film verification](website-continuous-film-2026-11-11.md) and [earlier iteration boundaries](website-playground-2026-11-11.md).

The living companion, phrase streams, photographic assets and cross-platform capture provenance are recorded in [the platform film delivery](website-living-platform-film-2026-11-11.md). Public screenshots contain only new synthetic test content; the Watch screenshot is native visual evidence from a seeded production-view host, not paired-device transport evidence.
