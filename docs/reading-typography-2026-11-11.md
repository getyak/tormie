# Reading typography and original paragraphs

Status: Web styles are live and the current local Mac application has been rebuilt, updated and launched. Internal TestFlight 0.1.24 (1025) is available in the existing automatic Private Preview group.

Desktop records and conversations use the existing system sans family at 15px with 1.65 leading. Web capture and conversation fields use the same size on desktop; touch layouts retain 16px input text. The macOS workspace applies its shared writing size to saved notes, live editing, replies and follow-up fields. Metadata and control sizes stay separate.

iOS records use a 16pt base scaled with Dynamic Type, with four points of additional line spacing. Full reading and six-line previews share the same typography, and overflow measurement uses the matching scaled font.

The paragraph bug was in the reading projection: Foundation full Markdown parsing represented authored soft line breaks as spaces, and the card joined distinct blocks with only one newline. The record projection now restores soft/hard breaks and separates prose blocks with a blank line. Adjacent list items and table rows remain compact. Stored originals, editing, source versions and chat Markdown semantics are unchanged. Text without authored paragraph boundaries is not automatically rewritten or segmented.

## Verification

- The new paragraph regression failed before the fix and passed afterward. The Markdown suite passes 43 checks, covering multilingual lines, paragraph boundaries, compact lists and unchanged source bytes.
- Synthetic macOS and Web rendered screenshots show 15px text with 24.75px leading. An isolated iOS Simulator preview uses the actual `RecordTaggedText` view and parsing source; it shows line breaks, paragraphs and lists. This preview is not signed-in application acceptance.
- The macOS application bundle, complete iOS Simulator app build and full native test script passed. Native checks ran on Mac mini from the same source snapshot; hashes of both modified native source files were verified against the local worktree.
- Repository syntax/resource/document checks and whitespace checks pass. The final targeted Web workspace/card run passes 17 cases; the composer run passes eight.
- Web full suite: 512 cases, 507 passed, four failed and one existing check skipped. Two failures were fixed-size assertions updated for the new default; the eight composer checks then passed. The remaining two were timeouts; both passed on targeted rerun. This is separate-run evidence, not a clean full-suite result.
- The Mac suite initially passed 161 of 166 cases, with four failures and one timeout cancellation. Discovery and uncertain-call retries passed. A prototype HTTP timeout and an intermittent result-dialog focus assertion remain unresolved; no blanket Mac-suite pass is claimed.
- The registered account-backed iOS launcher failed because its accessibility helper was unavailable or timed out. No private-account data was used as a fallback.

Screenshots, generated applications and temporary fixtures are outside Git and contain synthetic content only. Physical-device typography, account-backed acceptance, deployed Web behavior and Apple distribution remain separate checks.

## Publication follow-up

The current preview line retains the already published 0.1.23 voice/Trash source and the Mac client currently in use. Shared Web/macOS styles were updated at their actual owning paths. Thirty-three current desktop/workspace tests passed, and a rendered probe confirmed 15px record and input text.

Nine public stylesheet assets were applied as a guarded frontend hotfix to the existing resident source. All nine HTTPS responses matched their new hashes. Server code, source pointer, process, configuration and data were preserved; no API restart was needed. The previous CSS files are retained for rollback.

The Mac application was backed up and rebuilt from the current client. Final shared styles and the previous runtime/data references were retained in the signed replacement. The app was updated at its existing path, reopened and verified as one native process with one owned helper.

Apple GET-only preflight confirms the current installable build is 0.1.23 (1024), in the existing automatic internal group. Existing profiles validate for all four bundles, and 0.1.24 (1025) has a host-global exclusive reservation without starting GitHub Actions. Final native acceptance/signing is waiting for a machine-wide native lock held by a separate Leafhour QA session. No unrelated test was terminated without owner approval; no Apple upload or installability claim is made for 0.1.24.

## Verified 0.1.24 publication

The owner authorized ending the idle Leafhour QA lease. That exact process had no children when stopped; the dedicated QA Simulator was closed with its data retained. Tormie then completed its own native acceptance, archive, upload and readback under the real shared native lease. Automatic QA monitoring was restored afterward.

The final full native host script, complete Simulator app build, Watch host assertions and device-SDK types, signing-package tests and internal-distribution tests passed. The current desktop/workspace checks passed 33 cases. The Node run executed 821 cases: 810 passed, two voice cases failed and nine were skipped; the missing coverage group passed another 17 cases. The two voice cases then passed using the deployed decoder path. Initial dependency-environment failures and the original run are retained privately; this is separate-run evidence, not one clean full-suite result.

Frozen binary source is `314e1e027ab7747b06d60e795cef6e4c49b83c6e` with local immutable tag `v0.1.24`. The archive and export independently passed signature, profile, entitlement, device-architecture, prototype-exclusion and all-four-bundle version checks. The existing signing identity, keychain search/lock state and file mode were restored. The IPA is 17,240,973 bytes, SHA-256 `aa961c056f4888c0cedb8c936a8e31547627b5c0af1d1758231d78043515076c`.

Apple validation and a single binary upload returned zero errors. Fresh GET-only readback at **2026-11-11T15:39:19.009Z** confirmed **0.1.24 (1025)** as `VALID`, `INTERNAL_ONLY`, unexpired, in the existing automatic **Private Preview** group and `IN_BETA_TESTING`. English testing notes match committed source. No new tester, public link, external beta review or App Store submission was added. GitHub Actions were not started and no paid CI was used. Physical-device installation and accessibility remain separate from Apple installability.
