# Tormie

A memory companion grounded in what you save.

Tormie is an English-first product being designed for quick, voice-first capture and an ongoing conversation with a long-term agent. Text, photos, video and files are also part of the intended capture model. Original words and files remain distinct from the agent's interpretation.

<a href="https://tormie.com/watch/"><img src="apps/website/public/watch/poster.jpg" alt="Watch the Tormie product tour, 5 minutes and 8 seconds" width="560"></a>

**[Watch the full tour · 5:08](https://tormie.com/watch/)** · Mandarin narration, English and Chinese subtitles · [YouTube](https://www.youtube.com/watch?v=-3Mno01r5Ms) · [哔哩哔哩](https://www.bilibili.com/video/BV1LY2gzWEzi/)

Follow the [agent’s search and citations](https://tormie.com/watch/#t=81.255), [correct a learned preference](https://tormie.com/watch/#t=154.975), or [read a specific note version from the CLI](https://tormie.com/watch/#t=211.215). The final section covers [running Tormie on your Mac](https://tormie.com/watch/#t=252.925).

## Project status

See [Tormie Docs](https://tormie.com/docs/) for platform availability and user guides. The [product help contract](docs/product-help.md) covers the shared Chat tool and publishing workflow.

Tormie includes a shared account service, Web and macOS clients, a SwiftUI iOS client, a CLI, scoped MCP and a bounded AI harness. Email sign-in is available, and deployments can configure Google and Apple sign-in. The [shared-service acceptance record](docs/delivery-2026-10-30.md) documents the scope of earlier verification.

Visit the [Tormie website](https://tormie.com/) for the product and download options. The hosted app uses the [Tormie account service](https://api.tormie.com/).

## Local workspace on macOS

- Capture text, recordings, photos and files to this Mac first. Note edits, including attachment changes, are saved locally and synchronize in the background. If another device has already changed a note, Tormie keeps your edit for review alongside the newer saved version.
- Open and search downloaded Notes and recent Library entries while the workspace refreshes. Previously opened originals, available image previews and the recent Main chat page can be read offline with a previously verified, unexpired session. Content this Mac has yet to download needs a connection.
- Open the exact saved version behind a reference. Synchronization preserves original wording and media. Library settings can enable Tormie's separate organization pass for newly saved text notes. See the [macOS workspace guide](apps/macos-prototype/README.md#sign-in-and-synchronize).

## Public website

The [official website source](apps/website/README.md) includes an interactive paper-world demonstration and an early-access application. The [website launch record](docs/website-2026-11-07.md) and the later [iPhone presentation record](docs/website-iphone-2026-11-07.md) cover its published behavior and responsive design.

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
TORMIE_LOCAL_SERVICE=1 npm run dev
```

Open the [local Web client](http://127.0.0.1:4173/). This starts an independent service with its own data. Set server options using the keys in [.env.example](.env.example). A configured `TORMIE_PUBLIC_URL` also selects service mode. Running `npm run dev` without either setting opens the shared HTTPS workspace through the local Web entry. Set `TORMIE_SHARED_SERVICE_URL` to use a different HTTPS origin.

In local service mode, the [brand specimen](http://127.0.0.1:4173/brand/) is available. Web and iOS use their connected workspace in all builds. Startup generates the specimen outside Git from [its portable source](scripts/render-brand.mjs).

```sh
npm run check
npm test
npm run test:ios
npm run build:ios
```

Run `npm run --silent eval:reliability` for [cross-client failure scenarios, acceptance criteria and separate iPhone checks](docs/reliability.md).

### Move Notes with the CLI

```sh
tormie export --local --output .private/notes
tormie import --local --input .private/notes --apply
```

`--local` selects the configured local test workspace. Without it, the CLI uses the configured account. `--notes` exports active notes and their referenced originals from that account. `--text-only` exports or imports text without needing original files. Omit `--apply` to validate an import offline. An existing saved Notes snapshot (`source.json`) is also accepted directly.

Import checks original file checksums, creates missing notes, and applies a newer source version when the destination still matches its last import. A full import can fill originals after a text-only import. The report shows identical replays, older source versions, and conflicts with the IDs and versions needed to review them. Destination edits are preserved on conflict. The transfer covers note text, capture time, tags and referenced originals. Earlier source revisions, conversations, and credentials stay outside note transfers. The existing full export and `tormie import flomo` remain available.

Web and Mac consume the same desktop views, styles, sidebar/capture/column geometry, tag navigation and inline editor from `apps/web/desktop-*`. Host bindings retain browser cookies/outbox and native Keychain/system facilities. iOS retains SwiftUI and the same account API. The backend uses Node 22, SQLite WAL, signed OAuth verification and provider adapters. Browser tests use Playwright; iOS commands need macOS and Xcode with the iOS 26 simulator SDK. [Native setup](apps/ios/README.md) explains the build and platform limits. Optional [proposal-contract checks](contracts/README.md) remain distinct from real runtime tests.

Saved records, versions, originals and messages belong to the authenticated shared account. Clients retain separately labeled local obligations for retry/recovery. Private notes, imports, media, exports, provider keys and access tokens stay outside Git. Provider tests use synthetic material; importing history does not trigger AI or ASR.

Use [user stories](docs/user-stories.md), [active API](docs/api-v1.md), [operations/OAuth setup](docs/operations.md), [CLI](packages/cli/README.md) and [MCP](packages/mcp/README.md). [Migration provenance](docs/migration.md) and the [foundation checks](docs/verification.md) are historical; the [shared-service acceptance record](docs/delivery-2026-10-30.md) separates verified provider/service results from remaining device gates. [Reading and conversation refinement](docs/reading-conversation-2026-10-30.md) and [the multimedia composer](docs/conversation-composer-2026-10-31.md) record the later local acceptance. No end-to-end encryption, public production readiness or complete device-loss recovery is claimed.


## iPhone beta releases

Run native checks locally. Internal TestFlight uploads require a separate release step. See the [release guide](docs/testflight.md) for native build, signing, distribution and device verification.

## License

Tormie is available under the [Apache License 2.0](LICENSE). Third-party assets and dependencies retain their respective licenses.
