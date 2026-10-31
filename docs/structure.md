# Repository map

This is a lightweight, multi-platform source layout. It is not a framework starter or a commitment to a production monorepo tool.

```text
tormie/
  apps/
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
