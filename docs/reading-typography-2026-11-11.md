# Reading typography and original paragraphs

Status: Web styles are live and the current local Mac application has been rebuilt, updated and launched. Internal TestFlight 0.1.24 (1025) is prepared and exclusively reserved; it has not been uploaded.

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
