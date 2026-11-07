# Apple Watch design review

Design proposal for [GET-390](https://linear.app/getyak/issue/GET-390/design-voice-first-apple-watch-capture-and-quiet-notifications). No watchOS implementation or release is included.

- [Overview](overview.png): eight synthetic concept screens, rendered offline. This is an illustration, not a browser or native screenshot.
- [Clickable design](preview.html): self-contained HTML; open directly in a browser and scroll to Try the flow. No server, package install, microphone, network, service or model is required. `?view=board` hides the interactive section for presentation.
- [Full design contract](../../docs/superpowers/specs/2026-11-05-apple-watch-design.md): reference audit, flows, identity and delivery states, notification boundaries, implementation slices and acceptance gates.

The HTML uses platform system fonts. The offline illustration uses static Arial as a rendering stand-in because the available canvas renderer mishandled the Mac's variable SF font files. Native implementation should use semantic SF Compact styles and SF Symbols. The generic reminder screen is a content/action concept; watchOS owns the actual notification chrome.

Icons are upstream Lucide SVG sources, pinned to revision `91a1359b5ea235f620ba3a9682015ab8d6ada3af`, stored in [icons.json](icons.json) and embedded in the HTML for offline use. [Upstream license](lucide-LICENSE.txt).

To regenerate the PNG using a Node runtime that already provides `@napi-rs/canvas` and `sharp`:

```sh
node design/watch/render-board.cjs /absolute/path/to/node_modules
```

Verification: repository `npm run check`; JavaScript syntax check; 21 synthetic interaction/artifact checks in a DOM stub; offline PNG inspected visually; independent builder review and targeted follow-up. Browser `file:` navigation was rejected by the browser's protocol policy, so the HTML was not browser-rendered or visually validated. No alternative browser or local HTTP workaround was used. No native build, physical-device, microphone, provider or real notification evidence is claimed.
