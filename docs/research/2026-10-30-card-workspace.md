# Card workspace direction

Status: implemented and verified locally. The owner's latest flomo reference supersedes the previous open-stream and bottom-capture Web defaults. No remote deployment.

## Reference and product translation

Use the supplied screenshot for layout and interaction mechanisms only. Its private note content, account statistics and tags are not copied into source, fixtures or review images.

The main live Web workspace becomes a light left navigation, a readable feed with visible search, a top capture card and a continuous column of white note cards. Each note contains its quiet timestamp and one more-actions entrance. Source inspection, explicit reference and versioned editing remain real actions. Ordinary text remains selectable.

Tormie retains its ivory/warm-neutral canvas, white paper surfaces, dark ink, subdued sage actions, selected folded-paper identity and finite meaningful feedback. Borrow the reference's task structure and comfortable containment rather than introducing unavailable features, fabricated activity or another product's exact identity.

## Layout contract

- Desktop sidebar about 220px, with actual Records, Conversation and Account paths. Below the permanent-sidebar threshold use an explicit keyboard/touch drawer. Collapse it if it would compromise usable split-pane width.
- Main feed about 760–880px. Feed title is All records or Search results; counts keep the actual query scope.
- Search is always visible in the feed header. Its entrance focuses it; Escape clears the query and retains useful focus rather than hiding an active filter.
- Capture is the same mounted form moved before the record scroller. Desktop idle about 140–180px; phone about 88–120px. All media, drafts, callbacks, AI-response choice and action semantics remain mounted.
- The AI preference and concise typed-text scope remain visible whenever typed content can Save. Independent draft/media scrolling cannot hide the retained Save/scope region, including short windows.
- Note cards use 14–16px radii, roughly 22–24px inset, 12–16px gaps, warm faint lines and white surfaces on a warm-neutral canvas. Original body stays 16px/1.65 or greater leading.
- Timestamp is inside the card's top row, not a separate rail or repeated day heading. A clamped more-actions popover opens originals, references the exact version without sending, or edits explicitly as a new version. Long-note and actual attachment inspection remain direct.
- Conversation remains its own surface and persistent long-running context. Reflow/collapse navigation rather than squeezing records below about 440px and conversation below about 360px.

## Delivery constraints

Do not copy unsupported tag aggregates, heatmaps, streaks, Daily Review, Roam, AI Insights, pinning or browser import. Current search already supports text/tags; current-page tags do not become a fabricated account-wide index. No new framework, database or provider decision is included.

Preserve previous source/version, outbox, error recovery, motion/reduced-motion and original-versus-derived boundaries. Use synthetic review content only. The earlier independent 96-point review target remains an internal browser-scope threshold, not a production or user-research certificate.

## Implementation ownership

- Card workspace agent: new navigation/frame/menu module and CSS, persistent-search presentation and card navigation tests.
- Composer agent: existing composer module/CSS and tests for top-card dimensions, action stability, short-window scope, media and lifecycle.
- Root: live card rendering, controller integration, layout availability, packaging, existing flow-test migrations, documentation, independent review and current local preview.

## References consulted

- [flomo quick capture](https://help.flomoapp.com/basic/quick-input.html): direct capture and search access.
- [flomo desktop search](https://help.flomoapp.com/advance/search.html): explicit search interaction.
- [flomo tags](https://help.flomoapp.com/basic/tag.html): tags are content organization; an actual data index is required before navigation can claim completeness.

## Verification and independent review

- `npm test`: 211 passed, zero failed.
- Relevant serial WebKit suites: 56 passed, zero failed, one fake-microphone case skipped. Chromium covers the synthetic recording path.
- `npm run check` and whitespace checks passed.
- Independent non-author browser/design review: 95 → **97/100** after correcting doubled-type line overlap, brief-radius mismatch and clipped search hint. The review also rechecked later-card menus, exact originals, source/reference/edit semantics and no implicit messages/provider requests.
- Actual final fixtures show the 220px desktop navigation, bounded feed, 166px desktop / 110px phone capture, and common card edges. The full current main entry is used, not isolated CSS injection or only the historical demo.
- A real WebKit pointer trace exposed deferred estimated card-height changes between pointerdown/up after scrolling. Cards now lay out their real heights within the existing bounded 50-record page; no placeholder estimate can move the pressed control. Genuine later reading scroll still closes the menu.
- Search hint contrast on its gray capsule was independently calculated at 5.18:1. Metadata stays readable against white cards.

Remaining scoped deductions are explicit: a very long filename can require scrolling to local recovery, and a combined extreme of all visible text doubled plus a 390×320 viewport clips about 9.8px from Save's bottom. Its remaining target/center and actual unique save passed, and AI scope remains visible; no universal accessibility/physical-device certification is claimed. Ordinary short windows and doubled input text passed their own geometry checks.

All visual evidence uses generated synthetic notes. No supplied private screenshot text/statistics were copied. Originals, versions, unsent references and the original API/outbox remain intact. Local preview was restarted for the new fixed static route table; no native, provider, source commit or remote production operation was performed.
