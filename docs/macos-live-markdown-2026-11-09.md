# Mac live Markdown and capture comparison

Status: implemented and tested in the local Mac preview, November 9, 2026. This does not describe a public release or a change to the shipped iOS/main Web client. See the [design](superpowers/specs/2026-11-09-live-markdown-capture-design.md).

## What changed

The Mac icon uses the original muted green tile, retaining the latest enlarged, large-eyed folded-paper companion and rounded macOS exterior. iOS artwork is unchanged.

The capture surface defaults to Vditor 4.0.0 Instant Rendering. Headings, bold, lists, quotes, code and tables appear inside the writing surface. A quiet `</>` control exposes Markdown source. Save freezes the current Markdown document; it never runs existing historical records through the editor. Live editing serializes Markdown and may normalize blank lines, marker conventions or the trailing newline. Source mode remains available for exact source editing. This is not a claim of byte-for-byte keystroke retention by a rich-text editor.

One editor instance belongs to one workspace and account generation. Ordinary app updates and window changes move the existing document, keeping selection and undo history. Account replacement immediately destroys it and rejects late callbacks. Library cache is disabled. A slow editor startup waits for an in-progress source IME composition before taking over. A late save acknowledgement retains text written after submission.

Vditor resources and the pinned markdown-it 15.0.3 reading renderer are served locally from a fixed allowlist and packaged with the app. There is no CDN, optional media/chart renderer, remote upload endpoint or model call caused by typing. The existing strict script policy remains in place. If the library cannot start, source input and explicit Save remain usable.

## Research and choice

| Project | What it contributes | Fit for this preview |
| --- | --- | --- |
| [Vditor](https://github.com/Vanessa219/vditor) | Explicit Typora-like Instant Rendering, plus source and rich-text modes | Selected: native JavaScript integration, pinned 4.0.0 and local parser |
| [Milkdown Crepe](https://milkdown.dev/docs/api/crepe) | Configurable rich editor with Markdown output | A strong longer-term document editor; broader integration than this capture surface needs |
| [CodeMirror decorations](https://codemirror.net/examples/decoration/) | Precise source editing with custom inline presentation | Useful if exact source preservation becomes the priority; a complete Typora-like layer needs substantial custom work |
| [Muya](https://github.com/marktext/muya) | MarkText's live editor | The original repository is archived/moved; its README warns about evolving APIs, so not selected as a new standalone dependency |

[Typora](https://typora.io/) supplies the interaction reference: one surface instead of a separate source/preview split. [flomo's official input guide](https://help.flomoapp.com/basic/quick-input.html) explicitly avoids full Markdown and documents lightweight capture and keyboard conventions. Its strongest reference here is the capture flow, not a complete Markdown renderer.

Saved note and Agent presentation now use markdown-it with raw HTML disabled, readable nested lists, read-only task markers, strikethrough, links, escaped table cells and fenced code. Remote image syntax is presented as a label without an automatic request; original uploaded attachments retain their existing media surface. `Aa` offers Heading, Bold, List, To-do, Quote, Code and Table; Command-B applies bold. Saved task markers are read-only so interacting with a card cannot silently alter an original. Formula rendering, diagrams and syntax coloring are not claimed. See the parser's [official safety guidance](https://github.com/markdown-it/markdown-it/blob/master/docs/safety.md).

## Hands-on comparison

The owner permitted opening the private flomo list. Only newly entered synthetic text was used for comparison; private memo bodies are omitted from this document and deliverable screenshots.

Observed in flomo's actual Mac interface: a title-free composer above the card feed, low-emphasis formatting controls, an active-input outline and a visually distinct enabled save control. A multiline synthetic Markdown draft displayed literal bold/list markers in the inspected input state. This pasted/set draft observation does not establish how every character-by-character shortcut behaves. Native keyboard/formatting trials were repeatedly interrupted by foreground changes and are not accepted as complete. Main capture was cleared and synthetic edit panels were cancelled. Some synthetic test records appeared in the list. The native card menu could not be operated reliably; after authorizing cleanup, the owner permitted continuing or skipping. Cleanup was skipped and transfer to Trash is not claimed. flomo showed an offline/unsaved warning, so neither successful cloud save nor complete cloud cleanup is verified. No private historical memo was intentionally edited.

Observed in Tormie: live headings, bold, lists, quote, table and inline-code rendering before Save; source/live switching; selected-word Bold without duplication; undo surviving a surrounding app render; Chinese text paste; one keyboard save; blank composer with focus after acknowledgement; compact 380×280 input with reachable Save. The native Mac flow saved three new synthetic Markdown notes into the dedicated test account. The first had an exact source match; all three finished in `synced` state with zero model runs. A WebKit range-restoration error after a rich save was reproduced, guarded against stale offsets and retested successfully with tasks and a table. The final input was restored to an empty live editor. Actual Chinese IME interaction remains unverified; the slow-start/IME and late-owner boundaries have automated event tests.

## Product implications

Keep capture as the first action and the compact window as a complete writing surface. Reveal formatting on demand, preserve the writing position through ordinary updates and keep Save reachable as content grows. Separate successful storage from Agent progress. The existing per-note receiving preference remains visible and typing alone does not invoke an Agent.

Next proposals, not implemented here: account-scoped durable draft recovery across app restarts, inline tag completion, and a less prominent receiving preference after a person establishes their default. Do not copy flomo's prominent memo/day totals into Tormie's capture-first surface; they compete with the current thought.

## Verification

- Local browser: live rendering, source toggle, selected-word formatting, undo after app render, keyboard Save, Chinese text paste, table/code presentation and compact layout. No console warnings/errors were observed in the inspected local session.
- Native Mac: successful Swift build, bundled editor loading in WKWebView, source/live switching, keyboard save, test-account sync and retained native window expansion. Only synthetic note content was used in deliverable screenshots.
- Automated: focused editor ownership, delayed startup/IME commit, retired callbacks, delayed save acknowledgement, source preservation and vendor allowlist checks; 24 focused prototype tests passed; the repository suite passed 471 tests with one skip, and `npm run check` passed. The final range guard was additionally retested in the native window.
- The generated ICNS is bundled and the app's ad-hoc signature verifies. No public deployment or distribution signing is claimed.
