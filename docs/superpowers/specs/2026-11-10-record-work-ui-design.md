# Quiet records and visible work

Date: November 10, 2026. Status: implementation design under the owner's request to proceed with design and implementation; service deployment and native delivery are separate.

## Intent

Keep the Web Records surface calm while making controls readable and linking each deliberate AI request to its original sources, actual state and next action. Preserve the existing paper/ink/sage system and the separate continuous conversation.

## Approach

Use one bounded record column, the existing sidebar and top capture card. A permanent third Agent panel would compete with writing; a general dashboard would detach work from the records. Neither is needed. Contextual work disclosures reuse saved messages and runs rather than introducing a second transcript or a new report store.

## Presentation

- System sans: 16px/1.65 for writing and reading, 14px controls, 12px metadata. Near-black originals, readable secondary controls and sage actions.
- Keep one Save primary, disabled for empty input. Keep the visible, optional typed-text feedback preference and its actual scope. Preserve media and offline recovery.
- Ordinary records carry no Agent badges. Source-linked work appears below the relevant original with Tormie attribution, real status and a response excerpt. Expand short responses in place; longer responses have a dedicated reader with exact-version source actions and a deliberate route back to conversation.
- Review records selects from the currently loaded page, bounded to eight records. Preparing a review creates only unsent references and a prompt. Existing drafts are preserved; explicit Send is the only dispatch action. Reusing an already cited record version returns to its context.
- Do not invent percentage progress, render raw record HTML or automatically promote a generated result into Memory. No external service, credentials or private notes are needed for UI acceptance.
- A saved result can reopen its owned conversation through a bounded message-context read, including results outside the latest message page. Explicit conversation changes preserve separate in-memory drafts and references; normal Conversation navigation returns to Tormie's primary conversation. Reader and selection labels distinguish original text from derived transcripts.

## Runtime boundaries

Recover saved source-linked results from messages. Track active runs using existing run responses and explicit source metadata. Add an interactive, account-scoped record activity read if necessary to recover pending/failed state after reload without changing original records or relaxing token scopes. Show retry only for a deliberate, safely retryable feedback request; never replay external tool actions.

## Verification

Exercise ordinary records, source-version changes, pending/completed/failed work, same-place expansion, dedicated reading, draft-safe review preparation, no dispatch before Send, save focus, desktop and narrow layouts. Use synthetic data only. Run npm run check and npm test. Screenshots and temporary preview data stay outside Git.

## Verified implementation

- `npm run check` passed. Final `npm test`: 493 tests, 492 passed, zero failed, one skipped. The skipped pre-existing resident-overlay check requires owner-private source unavailable in this checkout.
- Added account/scope, bounded activity/context, version-conflict and idempotent feedback acceptance. Browser acceptance covers ordinary versus processed notes, inert generated HTML, exact cited versions, pending/failed restoration, deliberate retry, eight-record review limits, no dispatch before Send, draft preservation and context return from old results and capture feedback.
- Chromium screenshots reviewed at 1440×960 and 390×844; existing layout tests include 280×280 and short-height windows. A doubled-type header overlap was reproduced and corrected with a dedicated assertion. Final browser console: zero warnings or errors.
- Independent review found old-result navigation and transcript-label issues; both were corrected, along with the capture-feedback context route. The result reader renders a deliberately limited inert Markdown subset.
- Preview uses only synthetic records and a local synthetic provider. No private workspace was opened, no production provider or ASR was called, and no service deployment or native release was performed.
