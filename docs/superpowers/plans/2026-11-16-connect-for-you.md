# Connect For You Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development for the independent server and native tasks. Execute continuously under the owner's established authorization, then obtain independent whole-branch review.

**Goal:** Deliver the selected quiet directory and an actual AI setup proposal inside the existing iOS conversation.

**Architecture:** A read-only suggestion endpoint uses the configured provider and current owned catalog. Native suggestion state remains separate from original messages and applies only through existing per-Agent capability reviews.

**Tech Stack:** Existing Node/SQLite service, SwiftUI and Foundation. No new dependencies.

**Spec:** docs/superpowers/specs/2026-11-16-connect-for-you-design.md

## Global Constraints

- English-first product copy; preserve originals and normal message drafts.
- AI consent and owning interactive session required; proposal is not a permission write.
- Never include records, history, credentials, connection URLs, local paths or Skill instructions in suggestion requests.
- Notes use selected scope; automatic external calls, collection saves and host grants are never inferred.
- Use exact live catalog identity, schemas and immutable Skill versions; preserve existing grants and separate connected from enabled.
- Temporary builds and tests use the registered DataSSD artifact and serial native sessions.

## Review Focus

- Account switch, logout/login to the same account, and Agent switch during suggestion/review.
- Unavailable provider, revoked consent, response overflow, malformed or invented model IDs/tools.
- Existing custom/workspace/conversation-only setup must be preserved until exact review.
- Disconnected/authorization-required entries and failed catalog reads must not masquerade as ready.
- Small screens, keyboard and accessibility sizes must retain usable search and actions.

### Task 1: Validated suggestions without authority

Files: new server/setup-suggestions.mjs and tests/server/setup-suggestions.test.mjs; integrate server/http.mjs.

Interface: POST /setup-suggestions body `{goal,agent_id}`. Response `{suggestion:{summary,setup:{connections,skills,links:[]},presets:[{id,reason}]}}`. Connections contain exact reviewed schemaHashes, selected note scope, false collection save and no automatic calls. Suggestions include only currently connected account capabilities. Presets come from authenticated service presets. Return 4xx/5xx honestly for unsupported requests, consent, provider or catalog changes.

- [ ] Write failing provider/validation and HTTP identity/consent tests.
- [ ] Implement bounded provider request, strict validation, unchanged-catalog and reauthentication checks; advertise `setup_suggestions` capability.
- [ ] Run focused server tests, then npm check/test through the normal suite.

### Task 2: Quiet directory and setup conversation

Files: ConnectAppsCore/View, new SetupAssistantCore/Model/Views, LiveWorkspace, LiveChatComposer, WorkspaceStore, CapabilitySettingsView/SetupModel, ServiceClient, native test/build manifests.

Interface: decode the Task 1 response. Shared AccountWorkspace setup assistant binds to account epoch + selected Agent. Connect Apps requests setup mode without sending ordinary messages; inline setup composer and proposal card use shared state. Review seeds an additive proposal into the existing CapabilitySetupModel; unresolved preset suggestions open the existing Connect Apps secure flow.

- [ ] Write failing catalog recommendation and proposal merge/retirement tests.
- [ ] Implement curated For You and header count, flat rows, bottom search, built-in notes and reachable Skills/Mac setup.
- [ ] Implement owned AI request, temporary conversation row/composer, adjustable proposal and existing exact review/save.
- [ ] Run focused native checks and full native suite; build for simulator and inspect real synthetic QA UI.

### Task 3: Review and delivery

- [ ] Independent review both task diffs and final integration; fix confirmed defects.
- [ ] Record actual tests/acceptance, update DESIGN/decisions and link GET-576.
- [ ] Push PR, satisfy current CI and repository gates, merge when green. Keep issue open until the actual acceptance boundary is met; read back its final status.
