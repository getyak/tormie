# Quiet workspace, second iteration

Status: implemented and browser-verified locally; not deployed. The owner rejected the first content-first refinement as still too noisy and requested continued deep iteration.

## Product invariant

The visitor is a person returning to their own saved words, often without an intention to organize or discuss them. The workspace should make reading and leaving another note feel immediate. Originals, derived text and later conversation remain distinct. Opening a record never sends it to a model; referencing remains an explicit action.

The previous design satisfied many functional gates but repeated interface language at every level: a three-way view switch, Records heading/count, permanent search, per-record Open/Reference/version rows, and a complete capture form. On the phone these layers delayed the first original and occupied much of the bottom of the screen. Passing tests did not establish that this was quiet enough.

## Bounded direction tree

| Fork | A | B | Decision |
| --- | --- | --- | --- |
| Product metaphor | A page of words with an inspection layer | A journal with an inline action margin | Prefer A: tools should follow inspection rather than repeat beside every original. |
| Record interaction | Plain selectable text plus one quiet timestamp button opens the original inspector | A per-record disclosure expands Open/Reference in the stream | Prefer A: B retains repeated handles and shifts the reading flow when opened. |
| Capture | One idle line; tools and scope become visible during the capture task | Permanently expanded editor with quieter styling | Prefer A: B preserves the same default competition for attention. |

Synthetic A/B fixed-viewport concepts are stored under ignored `.local/quiet-concepts/`. The challenger is retained as a reference; it is not a second production mode. This is an application reading workspace, so the comparison uses a populated stream, attachment and action state rather than marketing sections.

## Implementation contract

- Default header: account/identity, Search, Conversation and one native view-options disclosure. Records/split choices, width, count, healthy sync and manual refresh remain available inside that disclosure.
- The record stream keeps readable original text and necessary attachment/derived labels. A native timestamp button opens the full original, date, version and explicit reference action. Do not make long original paragraphs into a button or intercept text selection.
- Search opens intentionally, stays visible while filtering, and clears the filter when explicitly closed. Escape and outside/menu dismissal restore useful focus. Shortcuts do not intercept typing, IME or modal interactions.
- Idle capture is one line with compact voice/add controls. Beginning input, recording or attaching media expands the current mounted form. Save is shown only for meaningful content. Do not lose drafts, recordings or original files on collapse.
- Preserve the brief-response behavior, but its checkbox and concise typed-text scope must be visible whenever a nonempty typed note can be saved. There must be no hidden default model dispatch. Empty and media-only capture never request a response without typed words.
- Default empty composer labels, constant shortcut text, large mascot, long disclaimers and normal sync text leave the reading surface. Accessible names/shortcuts, authorship, actual failure states and unsent-source scope remain available.
- Offline, unsynced obligations, save failures and model failures remain visible next to the affected operation. Cosmetic subtraction never changes storage acknowledgements.
- Keep three workspace views, exact cited versions, complete reference payloads, immutable originals and the existing API/outbox. No provider, native, deployment or private-data work is included.

## Verification focus

Compare before/A/B and final desktop/phone screenshots with identical synthetic content. Check visible hierarchy and default control count separately from functional gates. Verify all actions through the new visible entrances, not forced clicks on hidden legacy controls. Preserve keyboard/touch access, search/filter visibility, source-version navigation, draft/scroll/focus retention, ordinary-height Save visibility and short-height action reachability. Use the full repository checks plus scoped WebKit checks; physical device behavior remains unverified.

## Delivered evidence

Selected A after reviewing desktop, phone and inspector/inline-action comparisons. The default live view now has one navigation row, a plain original stream with timestamp inspection entrances and an idle capture row measured at 64px in the synthetic phone fixture. Original body text remains 16px. The visible reduction comes from removing the extra heading/search layer and repeated actions, not fading the original text.

Independent review caught a short-height privacy issue: Save could remain visible while its AI preference/scope was clipped. The final composer separates scrollable draft/media from a retained action area containing both the scope and Save. Actual 280/320px geometry, pointer hit and keyboard-save tests cover this boundary.

A WebKit trace also showed the blank message input shrinking between pointerdown and pointerup on reference actions. Referenced sources now keep the conversation draft active until the deliberate action completes; no delay or automatic send was added. The previously failing expansion/removal paths passed independent scoped review.

- `npm run check`: passed syntax, resources and maintained document links.
- `npm test`: 149 passed, zero failed.
- Scoped WebKit suites: 45 passed, zero failed, one synthetic microphone check skipped. Chromium covers that fake-microphone path.
- Independent review: no remaining blocker after scoped fix verification.
- Final desktop, phone and side-by-side screenshots contain only synthetic data. Comparison materials retain the previous design and the rejected inline-disclosure challenger.

No real model/ASR request, owner-private record inspection, native change, physical-device validation, commit or deployment was included. Prior foundation work remains preserved in the current checkout.
