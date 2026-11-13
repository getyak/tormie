# Codex card tools in the daily Mac app — November 12, 2026

Status: merged into main and activated in the owner's existing daily Mac application. Real provider/tool acceptance used the dedicated test account and new synthetic content only. No shared-service deployment, iOS distribution, private-account operation or imported-history model dispatch was performed.

## Source and integration

[PR #66](https://github.com/getyak/tormie/pull/66) merged as `7b023a75eceadebc52ec0adf077405973814947d`. Its tree equals the final tested integration tree. Main had advanced since the original prototype; the integration preserves the latest note-grounded conversation, remote scoped JSON protocol, Pi runtime isolation, startup cancellation and Codex reconnect behavior. Remote Codex conversations do not receive the local card broker or its end-of-run lease hooks.

The shared catalog now contains ten tools. This delivery deliberately permits only the original eight for local Codex. `tormie_notes_list` and `tormie_eval` remain outside this Codex grant and outside its Abilities selection UI.

## Daily installation

The actual updated application is `~/Applications/Tormie.app`, using its existing runtime settings and data directory. A signed candidate was prepared from the installed bundle and activated only after the app had no pending uploads, review conflicts or active runs. The old bundle and quiescent local state were retained privately for rollback.

The installed runtime was newer than the original feature base and carried local quiet-navigation changes. Runtime modules were reconciled with the latest main instead of blindly replacing that application. Its custom app module changed only the Abilities connection-filter projection. Quiet navigation, tag hierarchy, sidebar/surface styling and the complete runtime configuration, including the preferred Pi model, were retained. Existing native binaries were reused. The new Skill and private MCP modules were added; the final bundle passed deep/strict signature verification and resource-hash readback. The app was restarted and the new native-owned helper was identified at the installed path.

All pre-existing locally cached originals retained their exact text and content versions after restart. No original was removed. The ordinary installed application, rather than a separate prototype/helper process, supplied the acceptance HTTP surface.

## Existing Codex setup

The existing daily Codex contact now selects `Card insight` version 1 and the original eight card tools. Its read scope is **current card**. Source access is still intersected with the frozen run and current grant; enabling the Skill supplies instructions, never additional authority. Derived collection permission does not auto-approve saving: `tormie_collection_save` always waits for its exact separate review. No collection-save automatic grant is present.

The contact's name, workspace, instructions, routing, tags and unrelated grants were retained. Other Agents and the Tormie account's card policy were not broadened. No whole-library grant was introduced for these tests.

## Real acceptance in the running daily app

The server and native helper both verified the registered dedicated test identity before data operations. A fresh explicitly synthetic card was saved and synced before asking the existing Codex contact to analyze it.

1. A normal single-card insight completed with the selected Skill, a tentative experiment, a competing explanation, exact source/version attribution and honest coverage. The full original was already supplied by the host, so this particular response made no additional tool calls and explicitly said that no saved version had been independently retrieved. Tool use remains task-dependent; every insight is not forced through all tools.
2. A separate, explicit bounded acceptance request executed all seven research tools successfully: `tormie_notes_search`, `tormie_notes_read`, `tormie_notes_on_date`, `tormie_notes_terms`, `tormie_notes_related`, `tormie_groups_preview` and `tormie_context_build`. Related candidates may be empty in current-card scope; this is not a claim of whole-library recall.
3. An actual `tormie_collection_save` request entered the native waiting-for-review state. Decline returned a declined receipt without executing the save. A separately requested save waited again; approval returned a confirmed collection receipt. Review arguments remained unchanged through the decision.
4. All eight distinct tools therefore have actual successful native/service receipts in this installed-app acceptance, including the approved save. The synthetic original remained version one with unchanged text. The final grant remained current-card-only, the Skill remained enabled and collection saving still lacked automatic approval.
5. The shipped Abilities renderer was checked against actual installed state: it displayed exactly the original eight service tools and the insight Skill, with neither of the newer two tools exposed for Codex.

Acceptance exercised the running native application's helper and shipped settings renderer. It does not claim manual pointer, accessibility or physical-device interaction. Source-level scope denial, revocation, cancellation, frozen Skill preservation and library-positive behavior were additionally covered by the real local HTTP/MCP composition tests.

## Checks and publication boundary

- Final merged tree: `npm run check` passed.
- Complete `npm test`: 1,074 cases, 1,073 passed, zero failed and one existing environment skip.
- Focused latest-main remote/Codex/real-service/Skill tests: 151/151 passed after installing the current lockfile into a dedicated dependency directory. The original checkout's dependencies were not modified.
- Actual daily Mac/installed Codex: all eight tools succeeded; normal insight, Skill selection, source preservation and separate decline/approve saves passed.
- Installed signature, reviewed runtime resources and retained local UI/runtime checks passed.

Hosted Actions were deliberately skipped to keep the owner's zero-cost CI policy. No hosted success, Apple release or new provider account is claimed. Private acceptance scripts, synthetic receipts, source/resource manifests and recovery copies remain outside Git. Earlier prototype/full-suite limitations remain historical evidence in [the initial verification record](codex-card-insights-2026-11-12.md); the fresh merged-tree results above are the publication evidence.
