# Card research tools and authored Agent mentions

Implemented November 10, 2026 in the shared service, scoped MCP and Mac preview. The owner approved the earlier design and requested runnable implementation. This is a private prototype delivery, not an iPhone release or public production-readiness claim.

## What a person can do

Type @ in the capture or discussion composer and select an owned Agent. The visible recipient persists until changed. Save only retains the original words and removes dispatch intent. Multiple recipients use explicit Ask separately and independent conversations. Plain @ text, email, pasted quotations, code and tool output never supply routing authority. Unsupported rich-editor cursor mappings retain the draft and offer Markdown source rather than guessing a range.

Library includes Tormie cards and a versioned Card research instruction Skill. Each personal Agent selects its tools and chooses only the current card or the owned library. Library-wide reads explain provider exposure; adding a connection grants nothing automatically. Instruction Skills and tool authority remain separate. Tormie's own card policy is stored with the account. The Mac can review/change that policy; ordinary local Skills do not overwrite account Skills or Memory.

The composer stays light. Replies show a collapsed service receipt, exact-version source buttons, optional grouping/context and a reviewed Save topic action. Literal terms, retrieved candidates and included evidence have different counts. Derived collections never rewrite, merge or retag original notes.

## Eight tools

| Tool | Inputs | Useful result and boundary |
| --- | --- | --- |
| `tormie_notes_search` | query, mode, filters, limit, cursor | Owned literal previews with exact refs, match spans and resumable structural pagination. Semantic/hybrid explicitly falls back to literal. |
| `tormie_notes_read` | record_id, version, offset, length | Exact saved text/transcript chunk, snapshot hash and Unicode codepoint range. Attachments are separate. |
| `tormie_notes_on_date` | date or start_date/end_date, timezone, field | Inclusive calendar dates resolved into half-open timestamp bounds with IANA/DST support; field is capture/creation/modification. |
| `tormie_notes_terms` | refs, max_terms, language hint | Deterministic literal words and occurrence spans. No invented synonyms or extra model call. |
| `tormie_notes_related` | seeds, query, expansions, filters | Explicit lexical expansion, seed/duplicate exclusion and match evidence. Similarity does not imply agreement. |
| `tormie_groups_preview` | candidates and proposed title/member/rationale groups | Validated transient groups, duplicates and unassigned refs; inferred relationships remain labeled. |
| `tormie_context_build` | refs, pinned_refs, task, groups, byte_budget | Bounded exact excerpts, time coverage, actual bytes and omissions. No hidden summarizer. |
| `tormie_collection_save` | reviewed draft, title, expected_revision, optional collection_id | Versioned derived membership/evidence, payload-bound idempotency and separate human-approved write authority. |

All adapters share `server/card-tools.mjs`. Service/query results are structurally bounded to 4,000 UTF-8 bytes; MCP separately bounds the serialized envelope to 32 KiB. Cursors bind owner, query, data revision and policy generation, and sort by time/id/version. Shrinking a page never advances beyond its last returned item. No persistent historical index, embedding job, model enrichment or automatic ASR is created.

## Authority and recovery

The local Pi broker holds the login; Pi receives only a run-bound broker capability. Frozen and live grants intersect. Before each cloud model handoff and each Pi conversation model turn, exact evidence is revalidated, including successful arguments whose members were omitted from a smaller result. Deleted/revoked/missing sources stop reuse; edits preserve valid historical versions. Failed malformed calls remain correctable and cannot poison subsequent validation.

Pi's separate automatic-compaction model path is cancelled for these bounded research sessions. Start a fresh conversation with selected context when necessary. This avoids replaying a whole old tool history through an unguarded summarizer. New local captures wait for their synced source before card-tool/model dispatch. A fresh Agent branch receives the source ID, version, exact original and snapshot path; it receives no other Agent's discussion.

The shared run still allows eight actual tool calls and twelve model turns. Tool discovery and chunk/page reads consume their normal budgets. No broad grant or silent provider fallback is added. The installed Pi global default had an invalid provider key during acceptance; the existing Tormie Pi setup using DeepSeek Flash was explicitly selected and succeeded.

## Verification and runtime evidence

Synthetic tests cover owner/scope isolation, exact historic refs after edits, deletion/revocation, Unicode and DST, small structural budgets, cursor continuity across multiple versions, contradictory originals, grouping omissions, collection replay/revision conflicts, authored mentions/IME/paste/code and fresh-Agent source admission. Real Chromium/Vditor tests cover actual selection and independent recipient payloads.

Real service acceptance used three new synthetic notes in the verified `test@cubxxw.com` workspace. All eight tools succeeded; each result fit 4,000 bytes, opposing statements remained separate, originals stayed v1 and a reviewed collection was saved. Observed tool requests took 42–130 ms in this one local-network sample; this is not a general performance guarantee.

A real installed Pi used the same broker/runtime modules to read one synthetic original, extract terms and build context successfully. The actual Mac-preview WebView frontend was then exercised through its loopback browser surface: create Pi, choose its existing model, configure current-card tools, select @, save/sync, receive a real reply, open the exact original and review Save topic. Initial source-ID/sync/recovery defects found during that exercise were fixed and regression-tested. After desktop unlock, the native AppKit window showed the Pi profile, synthetic reply, @ picker and selected recipient. A fresh native follow-up, exact-source opening and topic save remain unverified because subsequent native focus could not be confirmed reliably. Browser evidence is not native-window evidence.

Private local evidence is under `~/.codex/outputs/tormie-card-tools/evidence/`; no account tokens, archive bodies, screenshots or runtime exports enter Git. The signed Mac bundle's resources are updated. Shared service activation preserved its resident reaction/personality/context overlay, took independently verified backups, checked all changed source hashes and original revision digests, and retained rollback releases. No DNS/email change or Apple distribution occurred.

## Limits

Semantic indexing is unavailable and explicitly reported. Context packs are bounded transient results rather than durable paged handles. The current Mac scope picker offers current card/library; arbitrary saved-view scope and explicit cross-Agent pack handoff remain later UI work. Phone dispatch and iPhone adoption of mentions are separate. Saved topics persist in the service; a dedicated collection browser is not yet implemented.

Final checks: `npm run check` passed; shared suite 511 passed / 1 existing environment skip; Mac prototype suite 143 passed; resident candidate 76 passed. A further 35 focused adapter/editor checks passed after the last recovery/display refinements. The accepted resident overlay is reproducible from `ops/private-service/releases/20261110-card-tools.json` and its patch. The successful synthetic contact/thread were installed into the existing native test workspace after identity comparison and a private local backup; no failed test discussion or private archive was copied into fixtures.

## Contact picker refinement — November 10

The owner's two visual references informed the implemented contact rows and composer-internal recipient pills. A shared avatar/tint ties the picker, selected pill and sidebar together. Rows show a short purpose, execution location and actual availability; selected contacts remain distinct from the keyboard-highlighted option. All matching owned contacts are reachable in the scrolling menu. Fine sage boundaries, restrained contrast and keyboard hints keep the writing surface primary.

Click a pill to change its recipient; its adjacent remove action leaves the draft text intact. Changing an authored mention replaces only the selected token and rebases its authority range. Spacing, tabs, line breaks and unrelated literal mentions are preserved. Changing a persistent recipient only changes routing metadata. The rich editor requires an exact detached parser round-trip before replacement and retains the draft if that mapping cannot be established. Reply pills keep the thread's exact card version visible. No selection sends a request automatically.

Real Chromium/Vditor acceptance uses synthetic content only. It covers rich/source editing, literal-versus-authored occurrences, persistent recipient switching, removal, explicit multi-recipient dispatch, 12 reachable contacts, Escape/arrows/Enter and popup/send bounds down to 380 × 280 quick-note windows. Runtime screenshots are exported outside Git. Mac prototype tests: 148 passed; syntax/resource/document checks passed. The installed App's Web resources match source and its deep/strict signature is verified. These latest visual interactions are browser-verified; fresh native-window interaction remains unverified.

The broader shared suite was also run: 510 passed, one environment skip and one failure in the Web peer-update timing check. An earlier full run timed out on cookie-persistence visibility instead; all three tests in that file passed when run alone. No shared Web/service source changed in this visual refinement. Full-suite timing stability is not claimed.
