# Mac wordmark and navigation refinement

Status: local working design implemented after the owner's visual correction. This is a refinement of the Mac prototype, not a final global identity selection or published release.

## Reference and choice

The owner supplied a flomo screenshot and identified Tormie's small titlebar name/document mark and Notes typography as weak. The reference's useful mechanism is a concise identity beside a broad capture surface with restrained supporting information. Its private content, account figures and heatmap were not copied into tests or the product.

The selected shape is **one wordmark at the top of the workspace navigation**. A new small titlebar symbol would retain the original crowding; a repeated brand heading above each content page would duplicate identity. The larger sidebar wordmark gives the name a stable home while keeping capture and originals as the main content.

| Element | Change | Purpose |
| --- | --- | --- |
| Expanded titlebar | Remove the small product label and document logo | Leave native window controls and utilities in the chrome |
| Sidebar identity | Platform rounded Tormie wordmark, 26px / 650, dark ink, deliberate letter spacing | Give the product a recognizable typographic presence without a decorative reading-surface mascot |
| Notes navigation | Filled stream glyph, 14px medium label, 42px target, quiet tabular count | Make the primary destination deliberate and easy to find |
| Feed title | 16px, 500 weight, restrained ink | Treat All notes as context for the collection |
| Compact windows | 18px wordmark moves into the titlebar when navigation is absent | Preserve recognition through sidebar toggles and resizing |
| Quick capture | Keep Quick note as the purposeful window title | Preserve the small capture format and reachable Save action |
| Short sidebar | Scrollable Agent group, stable bottom controls, shorter spacing and optional caption removal | Keep the account/settings entrance reachable at 700px window height |

The platform reading font, note text, original/version boundaries, Agent work card and tool approval behavior remain unchanged. No remote font, image or provider request was added.

## Acceptance and review

The flow under test is: desktop notes → hide/show navigation → narrow drawer → resize and collapse → short capture → Quick note, preserving the unsent draft and reachable controls.

Browser plugin: not available. Used the repository's Playwright Chromium and WebKit fixtures with synthetic data. Before/after frames cover 1200 × 820, narrow 720 × 760 and Quick note 380 × 280. Additional assertions cover a 1200 × 700 sidebar and 600 × 480 automatic compact mode.

Independent review found two boundary cases: an open drawer could suppress both brand instances after resizing, and the taller sidebar could crop the account entrance. Suppression is now controlled by the actual CSS breakpoint, including compact mode; the sidebar has appropriate scrolling and short-window spacing. These cases have browser regressions observed failing before the fixes. The Agent group retains a minimum interactive height so nested scrolling cannot collapse it to zero.

## Executed verification

- Focused responsive flow: Chromium and WebKit both passed, including open-drawer resize, 700px account access, 400px Agent access and automatic compact mode.
- Actual helper with WebKit: synthetic Pi task completed, verified artifact visible, exact source round trip passed, no browser errors/warnings. An initial startup attempt exceeded its 15-second harness wait; the retry used a 45-second startup allowance.
- `npm run check`: passed.
- Full `npm test -- --test-concurrency=2`: 553 passed, four failures, one existing skip. The failures involved synthetic audio setup and Web interaction waits; all four affected files passed a separate serial rerun (26/26). No corresponding service/Web source was changed.
- Final serial Mac suite: 181 passed, two 25-second HTTP checks timed out/cancelled, no assertion failures. The source changes' responsive browser regressions passed in both engines. A separate retry passed four of five cases; the unchanged comprehensive HTTP prototype case still exceeded its explicit 25-second deadline. That standard check remains unresolved; the narrower actual-helper WebKit flow passed.
- Independent review confirmed the corrected compact branding, bottom access and the minimum 104px Agent group with Add an Agent reachable at 400px window height.
- Preview resources refreshed and ad-hoc signature verified; no Swift source changed. Screenshots and the isolated synthetic preview remain outside Git in the local Codex output directories. Native window interaction was not verified; the preview package is separate from the installed application and retains synthetic data and a fixture executor.
