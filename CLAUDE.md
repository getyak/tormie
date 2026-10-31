# Working in Tormie

Read [AGENTS.md](AGENTS.md) first. It is the shared instruction source for this repository. Then read [the product baseline](docs/product.md), [decisions](docs/decisions.md) and the relevant source before changing behavior.

Read [DESIGN.md](DESIGN.md) before visual or product-copy work. Its current values are agent-selected working defaults, grounded in the migrated prototypes. They do not resolve the open character, production architecture or release decisions.

## Repository map

- `apps/web/`: live account client, bounded pages and realm-bound browser outbox; `?demo=1` is synthetic only.
- `apps/ios/`: live SwiftUI client, Keychain, account-bound cache/outbox, audio recovery and simulator tests.
- `server/`: authenticated shared API, SQLite originals/revisions, sync, OAuth, voice and bounded runs.
- `packages/`: streaming flomo importer, CLI, exports, MCP and the client harness.
- `design/`: shared visual tokens. `DESIGN.md` explains their roles and limits.
- `contracts/`: proposed record and provenance contracts, synthetic examples and validation.
- `scripts/`: local development and repository checks.
- `docs/`: product intent, decisions, migration provenance and implementation plans.

Read [the active API](docs/api-v1.md), [current acceptance](docs/delivery-2026-10-30.md) and [operations](docs/operations.md) before changing auth, sync, providers or deployment. Frozen research and proposal contracts are not runtime migrations. Historical names identify earlier explorations; current product copy uses Tormie.

## Local commands

Run these from the repository root. The foundation tooling defines the following entry points; consult `package.json` and the current command output before reporting success.

| Command | Purpose |
| --- | --- |
| `npm run design` | Rebuild the local brand specimen from shared tokens |
| `npm run dev` | Start the local shared service and Web client |
| `npm run check` | Check repository source and references |
| `npm test` | Run server, browser, importer, CLI/MCP and tooling tests |
| `npm run cli -- --help` | Read the CLI's scoped commands |
| `npm run mcp` | Start the scoped stdio bridge |
| `npm run backup -- ...` | Create or verify a server-owner private backup |
| `npm run test:ios` | Run the native core tests |
| `npm run build:ios` | Build the iOS prototype for a simulator |
| `npm run test:contracts` | Validate the proposed contracts and synthetic examples |

The iOS build needs the configured Xcode toolchain and an available simulator SDK. Read the iOS setup before building; do not copy personal signing settings or simulator data. Run browser interaction checks separately when a change affects input, reference reuse, media or layout. A command's existence is not evidence that it has passed.

Keep prototype implementation, proposed behavior and verified behavior explicit in changes and handoffs. Report the checks actually run and any platform or device coverage that remains open.
