# macOS capture-first visual refinement

Implemented November 9, 2026 in the owner-requested local Mac preview. This is an interface/window/icon update, not a service deployment or public Mac release. The reference supplies a top composer and continuous note-card layout; its private note content and statistics are not reused.

## Result

The normal window now uses neutral white/gray chrome, a centered note column and a generous top composer. Repeated green navigation fills, full-height rails and always-visible Agent prompts are removed. Notes preserve authored line breaks and support inspectable original versions. A real Agent result has a compact authored preview; only its explicit action opens the discussion. Plain card clicks and saving keep the note surface primary.

The same editor works in a native 420×340 quick-note window and can be manually resized to 380×280. Expand restores the prior normal frame. The native window autosaves its frame and supports reversible Keep on top. Draft text, receiving choice, selection direction and editor scroll survive window changes and formatting actions. Narrow normal windows expose navigation and account actions through a drawer.

The new [macOS-specific icon](../design/assets/tormie/macos-icon.png) preserves the folded-paper companion with a full silhouette, generous margins and transparent native corners. The [generation record and prompt](../design/assets/tormie/macos-icon.md) document the built-in image-generation step. The build creates native 16–1024 pixel ICNS representations and installs the icon as a bundle resource. The iOS artwork is unchanged.

## Observed verification

- The rebuilt native app restored the existing dedicated test account. Screenshots were filtered to newly authored, clearly labelled synthetic examples.
- In the real Mac UI, a selected word survived Quick note; replacing it affected precisely that word. A selection also survived Expand and Formatting; Bold produced the expected inline formatting around the selected word.
- Command-Return created one new acceptance card and synchronized it. No Agent run belongs to that card. Saving kept discussion closed.
- The native resize handle was dragged to 380×280; Chinese two-paragraph input, receiving choice, save and expand controls remained visible. Expansion retained the draft. Native pin/unpin and prior-frame restoration were exercised.
- A 700px-wide normal window retained the account/synchronization entrance inside its drawer. Plain card selection did not open a discussion; the existing Pi preview explicitly opened its completed reply and both verified plan-file rows.
- Native Chinese clipboard input/display was exercised. Real hardware Pinyin composition was not separately accepted. The account-transition/composition boundary is covered by the actual client-handler regression harness.
- All 17 focused tests passed. New cases cover delayed composition after account replacement, ordinary composition deferral, incomplete Markdown headings and note line-break presentation. The existing account, original-version, outbox and Pi tests remain passing.
- `npm run check` passed. Full repository `npm test`: 468 passed, three pre-existing Zod collection-bound failures, one skipped. The full suite is not reported as passing.
- Native app/helper compilation, deep/strict local signature verification and source-to-bundle resource comparison were completed. A separate source review found no remaining P1/P2 after fixes.

Build products, screenshots, account cache and execution evidence remain outside Git. The existing authentication/account boundary and local-only scope of Pi replies/files are retained. No historical card was submitted to an image/model provider during this visual task.
