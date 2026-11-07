# Beautiful sharing

Status: implementation defaults selected by the agent under the owner's request to autonomously improve all sharing. Tracked in GET-394. Not evidence of runtime or distribution acceptance.

## Intent

A shared note should feel worth keeping. Sharing opens a local visual studio, with a real preview and a clear image action. A record and a single or explicitly selected group of chat messages use the same design vocabulary. The recipient should understand the words and authorship without needing the app.

## Approaches

- Improve system text/file sharing only: cheap, but does not address the owner's rejection of uncomposed files.
- A local card studio (selected implementation): exact preview/export geometry, distinct typography and composition, offline image rendering, no public-content service.
- Public hosted share pages: potentially useful later, but needs publication, access and revocation decisions absent from this request.

## Experience and visual system

Open with the selected content rendered as a card. Six styles: Paper (warm letterpress), Editorial (large serif quotation), Botanical (sage inset), Midnight (dark reading), Terracotta (clay accent), and Postcard (blue border). These differ in composition and typography, not just background color. Use local system fonts; no remote assets, model calls or network rendering.

Three 1080px-wide image formats: Portrait 4:5, Square 1:1 and Story 9:16. Keep body text readable rather than shrinking indefinitely. Paginate full text; expose page navigation and total count. Export one current PNG or all pages sequentially with bounded memory. Never silently truncate, rewrite, summarize or add invented text. Preserve intentional line breaks and Unicode graphemes. PNG content must match the preview.

Controls: style swatches, format, text size, optional capture/message date, optional quiet Tormie signature. Default date off, signature on. Copy complete original text remains secondary. A system share cancellation keeps the studio intact. Show actual image preparation/download failure with a retry path. No claim that a system share completion proves recipient delivery.

## Content boundaries

Record cards use exactly the selected record's text, with a derived-text label when applicable. Empty media notes explain that the original can be exported from inspection; never fabricate content. Chat cards contain only selected saved message bodies, in their current display order, with You/Tormie authorship. Preserve message boundaries and label continued fragments. Do not include source quotes, Memory, system prompts, replies outside the selection, attachments or private file names automatically. A user-authored quote already in a selected message remains part of that message. Share text is the exact selected text, not a stripped Markdown replacement.

No writes to saved records, account data or remote publishing. Clear owner-bound share presentations on account changes. Temporary rendered files have task-scoped lifetimes; system sharing retains images until activity completion and then removes only those generated files. Explicit original audio/video/file recovery remains available and separate.

## Accessibility and verification

Native controls use semantic fonts and 44pt targets. Expose the full selected words as accessible text. Web supports keyboard focus, labelled controls, responsive narrow layout and scrolling long settings. Respect reduced motion. Cover long Chinese/English, emoji, blank lines, unbroken tokens, multi-message selection, hidden source data, cancellation, failure and owner replacement with synthetic tests.

Host pause prevents heavy runtime verification until lifted. Distinguish source checks, host unit tests, browser acceptance, native tests, simulator build, CI, private service deployment and physical-device acceptance.
