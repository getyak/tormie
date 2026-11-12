# Direct Analysis and Reply Language Implementation Plan

**Goal:** Remove Tormie's extra request dialog and make preferred reply language work for all Mac Agents.

**Architecture:** Share a finite pure language catalog/instruction module between the local server and settings UI. Persist preferences in the existing account-owned LocalStore and freeze them at run admission. Reuse existing Pi/cloud prompts, exact sources, conversations and tool policies.

**Tech Stack:** Existing Node local helper, WebView UI and AppKit bundle.

**Spec:** `docs/superpowers/specs/2026-11-10-direct-analysis-language.md`

## Global constraints

- Preserve source versions, authored text and existing tool/data permissions.
- Interface localization is a disabled placeholder; do not imply cross-device language sync.
- Settings alone never start model/tool calls. Private imported notes never enter QA requests or screenshots.

## Review focus

- Invalid language codes cannot become arbitrary prompt instructions.
- Changing account cannot save a delayed preference or reuse another account's preference.
- A setting change while queued does not alter admitted work; subsequent follow-ups use the new choice.
- Existing discussions and exact-version source context survive language changes.
- Failed preference saves retain understandable recovery; direct Agent clicks do not duplicate admission.

## Tasks

- [x] Pin persistence, language admission and Pi/cloud prompt behavior with failing tests; implement shared catalog and local API.
- [x] Pin direct Agent selection and settings save behavior; implement quiet Language settings and remove Ask Tormie dialog.
- [x] Verify browser interaction and real synthetic model replies, install/sign bundle, document evidence and remaining gates.

Execute sequentially in the current isolated worktree. No additional agent delegation is needed.
