# Content-first workspace audit

Date: October 30, 2026. Scope: the live Web entry point, not the historical synthetic demo or native client.

The owner approved records-only, adjacent records/conversation and conversation-focused views, then requested a complete surface audit and parallel implementation. Their explicit correction is to remove the separate time rail: content leads; time remains available as secondary metadata. This supersedes the previous date-rail working default.

## Design and behavior contract

The workspace starts with records. An intentional reference opens an adjacent conversation when space permits and the conversation surface on small windows. A user can choose conversation focus. Changing views preserves the mounted content, unsent drafts, source snapshots and scroll positions. Manual closure is respected when the window grows. View preferences contain layout only, never record or message text.

Records use one content axis. Date groups remain; each record's time moves below its body with a full timestamp accessible. Default origin/version metadata moves to details; derived transcripts remain explicitly identified. Long records have a clear full-note action. Attachment-only records have identifiable filenames and a path to the original.

Conversation reference previews can collapse their display without truncating the exact-version payload. References can open that version and can be removed before sending. AI authorship stays distinct. Selecting or referencing a record never sends a message or starts a tool.

Capture and message composers have separate labels and primary actions. Empty input cannot trigger a misleading save/send action. The optional brief-response preference reflects configured AI capability. Durable local saving, account acknowledgement and AI results remain separate states. Transcription stays explicit and explains audio upload before dispatch.

Common reading and recovery actions must be reachable by keyboard and touch. Reduced motion suppresses transitions. Large text, long filenames and small windows must reflow without clipped controls. Only synthetic data is used for screenshots and tests.

## Surface inventory

| Surface | Intended delivery and refinement | Implementation owner |
| --- | --- | --- |
| Workspace views | Records / adjacent / conversation; visible open, close and focus actions | Layout |
| Pane separator | Bounded resize, keyboard operation and a non-drag width choice | Layout |
| Toolbar | Account and view choice first; maintenance stays secondary | Layout + integration |
| Date groups | Local-date grouping consistent with rendered local time | Records |
| Record time | Secondary inline footer with semantic datetime; no left rail | Records |
| Record text | Open white surface, original whitespace, readable line length | Records |
| Long record | Explicit full-note action; no silent display-only truncation | Records |
| Attachment-only record | Readable original filename/type and original access | Records |
| Record actions | Original and reference actions remain discoverable without hover | Records |
| Original detail | Original first, historical HTML/versions folded, exact version retained | Records |
| Reference draft | Identifiable excerpt, expandable preview, open source, remove, not-sent state | Records |
| Sent source | Distinguishable snapshot excerpt and version; exact-version navigation | Records |
| Conversation message | Clear authorship, preserved line breaks, bounded sources | Records |
| Conversation empty state | Concrete route to browse records without losing message drafts | Records + layout |
| Search | Explicit clear action; useful zero-result state | Integration |
| Record pagination | Hide meaningless empty paging; preserve bounded API reads | Records |
| Capture composer | New-note label, meaningful enabled state, one Save action | Composers |
| Message composer | Message label, meaningful enabled state, one Send action | Composers |
| Voice recording | Actual recording state, explicit upload/transcription, retained original | Composers |
| Selected files | Readable sizes, unsaved state, remove and original download | Composers |
| Save and connection states | Accurate device/account/AI scope next to the affected surface | Composers + integration |
| Read failures | Retry in the affected records or conversation region | Integration |
| Import instructions | Honest instructions in Account; no pretend browser importer | Integration |
| Account, queue, recovery | Useful actions first; technical identity/export scope in details | Integration |

## Scope and verification

This change does not introduce browser archive import, Memory generation, new model dispatch, provider setup, native redesign or deployment. Existing API, persistence, account isolation, media recovery and idempotency behavior remain the authority.

Verify the required Node/browser suite and source checks, then inspect fresh synthetic desktop and phone screenshots. Exercise view changes, resize, long content, exact-version source navigation, empty/error states, draft retention, IME shortcuts and reduced motion. Report browser evidence separately from real service/provider/device evidence.

## References

- [Material supporting panes](https://developer.android.com/develop/adaptive-apps/guides/build-a-supporting-pane-layout): related content side by side on large windows and one pane at a time on small windows.
- [VS Code chat relocation](https://code.visualstudio.com/updates/v1_99): user-controlled chat placement.
- [WCAG Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) and [drag alternatives](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements): usability requirements rather than fixed product ratios.

## Implementation review

The inventory above is implemented in the live Web client. Layout and composer behavior are isolated modules, with scoped styles for layout, records and composers. The original API/outbox remains responsible for persistence and dispatch. No browser importer or production deployment was added.

Independent review found that long transcripts, attachments and keyboard-height windows could hide Save/Send. Composers now have bounded scrolling, short windows avoid competing reference scrolling, and focus is revealed inside its own composer on view and height changes. Regression tests exercise real pointer reachability and focused-input geometry, not just horizontal page overflow.

Existing-context lookup still searches the loaded conversation page, rather than proving deduplication over all historical messages. This refinement does not claim full-history retrieval or physical-device keyboard acceptance.

## Verification result

- `npm run check`: passed syntax, JSON, local resources and maintained document links.
- `npm test`: 133 passed, zero failed. This includes synthetic route fixtures and actual isolated local-service/outbox checks; no owner's private records or real model/ASR calls were used for this refinement.
- Targeted Playwright WebKit polish suites: 29 passed, zero failed, one fake-microphone case skipped. Chromium covers that synthetic microphone path.
- Independent review: original clipping, nested scrolling and focus findings were fixed and reverified; no remaining review blocker.
- Synthetic visual inspection: 320/390/768/1099/1100/1440/1920px widths, plus landscape and short-height composer states. Normal capture shows Save without input-area scrolling; long-content and short-height states keep actions reachable through bounded scrolling.

Changes remain local and uncommitted on `codex/workspace-content-polish-20261030`, preserving the pre-existing foundation work. No deployment, native build, physical-device, real microphone or screen-reader speech acceptance was performed in this refinement.
