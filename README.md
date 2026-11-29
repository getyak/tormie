# Tormie

A memory companion grounded in what you save.

Tormie is an English-first product being designed for quick, voice-first capture and an ongoing conversation with a long-term agent. Text, photos, video and files are also part of the intended capture model. Original words and files remain distinct from the agent's interpretation.

## Project status

Tormie now has a real shared service, a live Web client, a SwiftUI iOS client, CLI, scoped MCP and a bounded AI harness. The owner-private [running service](https://smile-m4-minimac-mini.tail25e61f.ts.net:18443/) uses the selected Mac mini and one account-scoped API. The supplied flomo archive has been imported and reconciled. See the [delivery and acceptance record](docs/delivery-2026-10-30.md) for actual checks and remaining gates.

The public [Tormie website](https://tormie.com/) presents the product and accepts TestFlight applications. The application service remains owner-private. Email/password login is active. Google and Apple are configured on the private service; owner linking and repeat Web sign-in were verified against the same account. Public Google availability, separate Apple private-relay cases and physical native sign-in remain unverified. A paper companion is the current visual implementation.

## Public website

The independent [official website source](apps/website/README.md) presents Tormie’s TestFlight stage with an interactive paper-world demonstration and an early-access application. It has its own Cloudflare Worker and application database; it does not expose the private application service or change TestFlight distribution. Actual public domain and deployment acceptance are recorded in [the website launch record](docs/website-2026-11-07.md). The later [iPhone presentation](docs/website-iphone-2026-11-07.md) records its motion and responsive acceptance.

## Working principles

- Capture should require little preparation. A successful save normally needs a brief status, not a long AI response.
- Preserve originals and explicit human edits with their versions.
- Treat Memory as a source-linked interpretation that can be corrected and rebuilt.
- Keep AI replies separate from the user's words. Bringing a note into a conversation must not fabricate a sent user message.
- Make continuity, privacy boundaries and exportability part of the product design.

## Project spaces

| Space | Purpose |
| --- | --- |
| [GitHub](https://github.com/getyak/tormie) | Product source and implementation review |
| [Linear](https://linear.app/getyak/project/tormie-2be70138d87b) | Planned work and delivery status |
| [Notion](https://app.notion.com/p/408a444a6c00817bbc4feb82b1dcd9d6?pvs=204) | Project knowledge and decisions |
| [tormie.com](https://tormie.com) | Public product website and TestFlight application |

Start with the [product baseline](docs/product.md), [decision record](docs/decisions.md), [design system](DESIGN.md) and [repository map](docs/structure.md). [AGENTS.md](AGENTS.md) is the shared working guidance; [CLAUDE.md](CLAUDE.md) is the Claude entry point.

The [November 7 source integration](docs/source-sync-2026-11-07.md) records recovered onboarding, reviewed chat tools and tag navigation, fresh combined-source checks, and separate deployment limits.

The [November 8 archive review](docs/untracked-archive-review-2026-11-08.md) records selected project-history recovery and publication provenance for the [research library](research/2026-10-30-agent-memory/README.md). The separate [native gesture correction](docs/reference-paging-direction-2026-11-08.md) documents leftward conversation paging, rightward Reference and the remaining UI acceptance gates.

The [iOS system-capture research](docs/research/2026-11-04-ios-system-capture.md) and [proposed experience](docs/superpowers/specs/2026-11-04-ios-system-capture-design.md) explore faster capture, quiet notifications and recording Live Activities. They are design proposals, not shipped integrations.

The [system-capture implementation record](docs/ios-system-capture-2026-11-04.md) describes the later branch implementation, extension packaging and bounded verification. System/device acceptance and distribution are recorded separately.

## Development

Use Node.js 22 or later:

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open [Web](http://127.0.0.1:4173). Normal startup redirects to the canonical shared HTTPS workspace used by the native clients, retaining its browser cookie and registered OAuth flows. It does not create another account database. `TORMIE_SHARED_SERVICE_URL` can select another explicit HTTPS service origin.

Use `TORMIE_LOCAL_SERVICE=1 npm run dev` only for an independent development service; a configured `TORMIE_PUBLIC_URL` also selects authoritative service mode. Existing local data is preserved and stays separate. Server-only keys use [.env.example](.env.example). In isolated service mode the [brand specimen](http://127.0.0.1:4173/brand/) and explicit `?demo=1` exploration remain available; the native synthetic entry uses `-demo`. Startup generates the specimen outside Git from [its portable source](scripts/render-brand.mjs).

```sh
npm run check
npm test
npm run test:ios
npm run build:ios
```

### Local test workspace

On the managed Mac, `tormie-local start` opens the dedicated test account in a loopback-only Web workspace. It uses the Keychain credential and stores its data on the verified encrypted AgentColdStore volume. The first start downloads the current Notes library. Later starts reuse the database and keep local drafts and changes. Media transfers can run separately, and cached originals are verified by size and SHA-256.

| Command | Result |
| --- | --- |
| `tormie-local status` | Show the saved source timestamp and note and original counts. |
| `tormie-local sync` | Refresh the source from the verified remote test account. |
| `tormie-local originals` | Download and verify the source originals, then make them available to the local workspace. |
| `tormie-local start` | Open or resume the default local workspace. |
| `tormie-local stop` | Stop the current default local workspace. |
| `tormie-local start fresh` | After stopping the current workspace, create a separate workspace from the latest saved source. |

The source contains active notes, their current saved versions, and referenced original metadata. Downloaded originals are cached by hash. Earlier remote revisions, account conversations, and processing grants are outside this snapshot. Local changes stay on this Mac. The preview starts with AI and audio transcription disabled. Each named workspace has a separate browser origin. The same CLI can run via `node scripts/local-test-workspace.mjs`. Set `TORMIE_LOCAL_REPO` on the installed launcher to select another checkout, then stop and restart the preview to load its server code.

Web and Mac consume the same desktop views, styles, sidebar/capture/column geometry, tag navigation and inline editor from `apps/web/desktop-*`. Host bindings retain browser cookies/outbox and native Keychain/system facilities. iOS retains SwiftUI and the same account API. The backend uses Node 22, SQLite WAL, signed OAuth verification and provider adapters. Browser tests use Playwright; iOS commands need macOS and Xcode with the iOS 26 simulator SDK. [Native setup](apps/ios/README.md) explains the build and platform limits. Optional [proposal-contract checks](contracts/README.md) remain distinct from real runtime tests.

Saved records, versions, originals and messages belong to the authenticated shared account. Clients retain separately labeled local obligations for retry/recovery. Private notes, imports, media, exports, provider keys and access tokens stay outside Git. Provider tests use synthetic material; importing history does not trigger AI or ASR.

Use [user stories](docs/user-stories.md), [active API](docs/api-v1.md), [operations/OAuth setup](docs/operations.md), [CLI](packages/cli/README.md) and [MCP](packages/mcp/README.md). [Migration provenance](docs/migration.md) and the [foundation checks](docs/verification.md) are historical; the [shared-service acceptance record](docs/delivery-2026-10-30.md) separates verified provider/service results from remaining device gates. [Reading and conversation refinement](docs/reading-conversation-2026-10-30.md) and [the multimedia composer](docs/conversation-composer-2026-10-31.md) record the later local acceptance. No end-to-end encryption, public production readiness or complete device-loss recovery is claimed.


## iPhone beta releases

The normal internal TestFlight pipeline starts from an annotated semantic-version tag. Version **0.1.17 (1018)** is verified and available in the existing Private Preview group, with direct Chat Photos permission and composed record/conversation image sharing. It retains the published Watch app, quick capture entrances, original-only incoming sharing, recording Live Activities and exact-version reminders. For this release, GitHub billing prevented hosted execution, so publication used the owner's approved serial local verification, signing/export and upload path. Apple processing and internal installability were read back independently. See [the release guide](docs/testflight.md) for source, artifact, workflow and physical-device boundaries. The app uses the approved private-network service.
