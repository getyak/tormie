# Companion Brand Integration Implementation Plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> **For agentic workers:** Use focused parallel implementation for assets, the Web specimen and native integration. The parent owns the shared Web component, application integration and acceptance checks.

**Goal:** Expand the selected anime page-pal into a consistent character library, restrained interactive motion and integrated Web/SwiftUI companion surfaces.

**Architecture:** Keep the existing plain Web and SwiftUI applications. Share generated PNG assets under `design/assets/tormie/`. Use a reusable Web custom element and a reusable SwiftUI view; actual application state remains the source of feedback.

**Tech Stack:** Existing JavaScript, CSS, SwiftUI and Playwright; built-in image generation. No new framework or service.

**Spec:** The owner's selected second icon and request for a more anime-like character, followed by batch imagery, motion and App/chat integration. Read `DESIGN.md` and the product baseline.

## Confirmed direction and implementation defaults

- Confirmed: the paper-pal direction, big eyes, anime character qualities, batch assets, motion and App integration.
- Implementation defaults: seven transparent poses (idle, wave, listening, thinking, saved, rest, photo), existing green app icon, gentle finite motion, interactive character specimen.
- Each generated pose preserves the folded forelock, ivory paper body, big green eyes and dark contour. This is generated brand art, not captured user content.
- Character belongs in identity, companion profiles, conversation authorship, empty states and short input/save feedback. Originals remain readable without a mascot on every record.
- Saving and sending remain separate. A success pose requires successful storage; recording simulations keep their labels. No new automatic replies or network calls.
- Motion is opt-in per state; normal App idle is static. Reduced motion is static with readable labels. Explicit loops belong only in the user-controlled specimen.
- Final production icon selection and deployment are outside this implementation.

## Review focus

1. Storage failure must not show a saved character or successful-save label.
2. Reduced motion, keyboard controls and 320px layouts must retain state meaning.
3. Missing or unknown character states must have an idle fallback and safe fixed asset URLs.
4. References must not become sent messages or overwrite originals.
5. Preview asset routing must not expose repository files or prompts.

## Tasks

- [x] Generate and visually inspect seven independent transparent poses; save exact prompts, provenance and manifest. Copy the selected icon without overwriting source explorations.
- [x] Add `apps/web/companion.js` and `companion.css`. Element contract: `state`, `motion=none|once|loop`, optional accessible `label`; no label means decorative.
- [x] Integrate identity, chat avatar, composer, local save and voice-demo feedback into existing Web surfaces; preserve connected and demo boundaries.
- [x] Add the interactive `/companion/` specimen with sizes, states, controllable motion and synthetic chat/media scenes.
- [x] Allowlist the new public resources in the preview server and offline shell. Keep prompts and repository internals private.
- [x] Add reusable SwiftUI character views, bundle resources, finite motion and minimal native identity/chat/profile integrations.
- [x] Run `npm run check`, `npm test`, native core tests and simulator build. Inspect fresh desktop/mobile screenshots, keyboard interactions, reduced motion and save failures.
- [x] Update design/product decision documentation to distinguish the owner's direction from implementation defaults and checks actually run. Deliver local previews and source assets; no deployment claim.
