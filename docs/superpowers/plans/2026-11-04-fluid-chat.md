# Fluid chat implementation plan

> **For agentic workers:** Implement in this session; use an independent reviewer for the final code and evidence.

**Goal:** Make native chat readable and stable from input focus through a real Markdown reply, with explicit reply quoting.

**Architecture:** Keep SwiftUI/UIKit and the existing service contract. Use one keyed timeline for queued, acknowledged and responding messages. Preserve quoted reply text as visible, editable Markdown in the ordinary message body; a conversation-local message link can reopen the original. No record, transcript or Memory is rewritten.

**Tech Stack:** SwiftUI, UIKit, Foundation Markdown, existing Node service.

**Spec:** The owner's November 4 request and DESIGN.md. Agent-selected details: pale sage sent bubbles, white bordered assistant bubbles, restrained status inside the responding bubble, interactive keyboard dismissal. A cosmetic-only change leaves the reported state and scrolling failures unresolved; a replacement chat framework adds unnecessary migration risk.

## Global constraints

- English-first product copy; synthetic content only in evidence.
- Existing assistant test account; confirm identity before any workspace request.
- Respect the host pause marker and exclusive iOS session. Do not displace another test.
- Provider, host tests, simulator, physical device, CI and distribution are separate evidence.
- A score above 96 requires independent rendered and interaction evidence; missing evidence remains unscored.

## Review focus

- A delayed message fetch must retain the partial reply until its replacement is ready.
- Sending acknowledgment must retain the same row identity and bubble layout.
- Keyboard resizing must not queue repeated scroll corrections or lay out the hidden records page.
- Quoting and cancelling must preserve the typed draft and never send on selection.
- Long Markdown, large text, reduced motion, failed/offline sends and history reading remain usable.

## Tasks

1. Add native regressions for quote round trips, malformed links, Unicode truncation and Markdown cache consistency. Keep the original quoted message intact.
2. Replace raw-to-Markdown swaps with cached parsed blocks and preserve the rendered document during incremental parsing. Improve code, table and quote containment.
3. Unify timeline identities and reply appearance. Apply final reply and remove transient state in the same actor turn, after network waits.
4. Add Quote reply, a removable draft preview and a conversation-local original action. Keep quoting separate from record references.
5. Reduce redundant viewport settlement and hidden-page layout. Run meaningful host tests and syntax checks first.
6. Send a real synthetic Markdown request in an isolated test conversation. Save the exact synthetic response outside Git. Once resource gates permit, inspect fresh simulator screenshots/recording, run native gates and obtain independent scores; iterate before claiming the target. Open a linked PR and only merge after applicable gates pass.
