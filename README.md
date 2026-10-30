# Tormie

A memory companion grounded in what you save.

Tormie is an English-first product being designed for quick, voice-first capture and an ongoing conversation with a long-term agent. Text, photos, video and files are also part of the intended capture model. Original words and files remain distinct from the agent's interpretation.

## Project status

The live SwiftUI iPhone client and version-tag TestFlight pipeline are implemented. The first internal preview, 0.1.0 (1001), passed cloud compilation, signing, Apple processing and private-group distribution. It uses the approved private service; a connected private network is required. Physical-device interactions and native provider completion are not fully verified.

The name **Tormie** and domain **tormie.com** were selected on October 30, 2026. The domain is registered; registration does not mean that a product is deployed. The current beta uses the folded-paper companion. Public infrastructure and production readiness remain separate decisions.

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
| [tormie.com](https://tormie.com) | Registered product domain; no application deployment is claimed |

Start with the [product baseline](docs/product.md), [decision record](docs/decisions.md) and [setup record](docs/setup.md). Repository working guidance is in [AGENTS.md](AGENTS.md).

## Development

Native checks: `bash apps/ios/test.sh` on macOS with Xcode. Release builds use the generated Xcode project in `apps/ios/project.yml` and the allowlisted assets in `design/assets/tormie/`.


## iPhone beta releases

Push a semantic-version tag such as `v0.1.1` to build, sign, upload and distribute the app through internal TestFlight automatically. See [the release guide](docs/testflight.md) for credentials, retries and verification boundaries. The first verified workflow and subsequent runs are available in [GitHub Actions](https://github.com/getyak/tormie/actions/workflows/testflight.yml).
