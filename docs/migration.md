# Prototype migration

Historical import inventory. The [current entry points](structure.md#client-entry-points-and-agent-authority) supersede these runtime and resource lists.

Date: October 30, 2026 (Asia/Singapore).

## Source and selection

The source was the October 2026 `moray-parallel` prototype exploration. Tormie is the current product name. Older names identify source history.

| Source subtree | Destination | Scope |
| --- | --- | --- |
| `01-web/v3/` | `apps/web/` | Eight final runtime files; English copy and Tormie storage identity |
| `03-ios/native-v8/` | `apps/ios/` | Native source, core tests, build commands and three synthetic resources |
| `04-architecture/` | `contracts/` | Three proposed JSON documents and an adapted validator |

The file allowlist and source/destination checksums are in [migration-manifest.json](migration-manifest.json). These identify source code and approved synthetic assets. They contain no browser data, simulator data, credentials or private record exports.

Web v1/v2, native v6/v7, comparison screenshots, build products, simulator containers, logs, recordings, AX dumps, generated reports, work directories and domain administration evidence remain outside Git. The old brand package includes superseded naming and character proposals; it is not imported as an approved brand.

## Adaptations

- Use Tormie in visible names and a separate browser, cache and native application namespace. This does not migrate users' earlier local records.
- Translate interface and fictional fixture copy for the English-first audience. Preserving production originals remains a product requirement; these translated fixtures are synthetic source examples.
Keep the existing plain Web and SwiftUI implementations. Later service decisions appear in [ADR 0001](adr/0001-shared-service-and-client-boundaries.md). The repository is available under the [Apache License 2.0](../LICENSE).
- Replace links to unimported local comparison artifacts with current design guidance. State offline readiness according to actual cache state.
- Keep browser checks portable and rerun native core tests and a simulator build from the new location.
- Preserve Chinese source text in the proposed contract fixtures so exact UTF-8 byte spans and hashes remain reproducible.

## Synthetic media provenance

Native resources originated in the earlier `shiri-concept` v6 sample. Its acceptance document explicitly identifies the people, records, image and video as fictional; the video uses a camera movement over a generated photograph. Its asset-description record states that no assets were captured from an external application. The PNG and MP4 are retained as synthetic demonstration material, with source hashes recorded. They are not photographs or recordings of a real user's life. No bundled system font files are imported.

## Verification boundary

Historical handoffs mention earlier checks; those counts are not carried forward as current results. [verification.md](verification.md) records only commands and checks run against this migrated repository. Real devices, VoiceOver, production accounts, live AI, real recording, backend permissions, sync, encryption and disaster recovery need separate work.
