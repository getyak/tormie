# Mac Trash navigation and filters — November 11, 2026

The owner requested that the sidebar open the corresponding module in the workspace instead of floating a Trash dialog over Agents, with a considered filtering interface.

## Implemented behavior

Trash now occupies the Mac workspace and receives the selected sidebar state. Other modules remain reachable through normal navigation. The shared Trash presenter supports an embedded host; its existing dialog entry remains compatible with the standalone Web client.

The page retains the paper, muted green and system type of the existing Mac shell. A persistent search field sits above compact content-type buttons and a recovery-deadline selector. A separate quiet row contains the result count, Clear filters and sorting. Search covers original text and attachment filenames, with case and accent folding. Types include text, voice, photos, video and files; mixed originals match each applicable type. Deadlines offer any expiry, 24 hours and three days. Sorting offers recent deletion, oldest deletion and soonest expiry.

Active filtering or sorting continues through remaining Trash pages, showing search progress until those reads finish. Request failures remain visible and retryable. Restoration still uses the exact record identity and deletion cycle. Seven-day service retention, original preservation and six-second Undo are unchanged.

The mounted Trash surface survives background workspace rendering, retaining input, focus and scroll. Returning to Notes retains the unsent writing draft. Account changes remove the previous owner's surface and clear filter authority. No model or transcription action is added.

## Verification

Focused Chromium acceptance covers embedded navigation, the selected sidebar state, draft and search-focus retention, full-page filtering, mixed media, filename search, expiry sorting, narrow layout, exact-cycle Restore, owner changes and existing Delete/Undo/error behavior. A populated synthetic screenshot is retained outside Git. Repository checks and the full suite are recorded after their actual runs; this document does not claim a service deployment or iOS release.


Actual results:

- `npm run check`: passed after the final source changes.
- Focused Chromium acceptance: 9 passed. The final expanded filter assertions also passed in WebKit: 9 passed, zero failures.
- `npm test` and the complete Mac test command were started, then stopped when sustained host load exceeded 300. Their incomplete results are not passing full-suite evidence. The log files, including cancellation outcomes, are retained outside Git.
- Before interruption, the general suite reported `explicit provider linking pins the account before browser navigation`. The Mac suite reported `delayed bodies, same-owner relogin and stale readers cannot cross a workspace lease; Pi trials use a new explicit example`, Chromium's `source inspection labels derived text and never substitutes the current version`, WebKit's `selecting another note keeps the departing unsent follow-up`, `resizing before reading keeps the conversation at its start`, and Chromium's `a workspace generation boundary retires sidebar focus and its drawer opener` and `resting rail distinguishes formerly colliding Agent drawings and retains them after rename and reorder`. These outcomes remain unresolved; resource contention is an observed condition, not proof of each failure's cause.
- The previous actual-helper integration assertion still expected a Trash dialog. It was updated to require an embedded page, selected Trash navigation and return through Notes. A fresh run against the real isolated local service and helper passed both Chromium and WebKit (2 passed), including original preservation, Undo, Restore, the unsent draft and zero model dispatch. This resolves the two earlier menu integration failures.
- The already-installed matching Mac preview bundle was updated only after all three previous frontend assets were verified against this branch's baseline. Previous assets were backed up outside Git. The new packaged assets matched their owning source and the app signature verified. No native executable, runtime settings or account data was replaced.
- The UI bridge could list the running capture app but could not bind its native window. A live native-window reload was therefore not verified; reopening the updated preview loads the new files. The accepted screenshot uses synthetic browser content. No shared-service deployment, iOS release, real-account data mutation or provider request was performed.


## Control detail correction

After the owner's visual review, the native browser select arrows were replaced by a shared thin chevron over the existing semantic select. The arrow has an explicit 16px box, a centered baseline and 13px trailing inset; pointer events pass through to the select. Deadline selection now matches the 40px type group. Search is 44px high, and search, refresh and Restore icons use the same 16px optical size. Sorting retains a quiet 32px treatment with its own consistent trailing gap. Narrow windows use a balanced three-column type grid and full-width deadline control rather than an orphaned last option.

The existing Mac page acceptance passed in Chromium (2) and WebKit (2). Fresh desktop, control-detail and 390px WebKit screenshots were inspected with synthetic content; deadline and sorting selection and the absence of horizontal overflow were checked. `npm run check` passed. The matching local preview was updated, its frontend assets compared and its signature verified. The earlier incomplete broad-suite and native-window verification limits still apply.
