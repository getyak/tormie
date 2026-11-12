# macOS capture-first refinement

Status: direct owner-requested refinement of the runnable Mac preview. The supplied flomo screenshot specifies the top composer and continuous white-card structure; Notion supplies the quiet neutral hierarchy. Keep Tormie's identity, originals, account isolation and existing Pi behavior. Do not reuse the reference's private note text or statistics.

## Approach

Use the existing shared interface and native window. A permanent three-column workspace gives Agent activity too much weight; a separate disconnected capture utility would complicate drafts and account ownership. Instead, use one responsive capture surface: a neutral navigation sidebar and centered note column in a normal window, an optional discussion beside it, and the same composer in a genuinely small native window. These implementation choices follow the requested direction; exact sizes and tokens below are working choices.

## Visual and interaction contract

Paper #ffffff, canvas #fafafa, navigation #f7f7f5, ink #252525, secondary #767674, line #e9e9e7. Graphite actions with a restrained sage focus accent. System sans; body 15px/1.7, controls 13px, timestamps 11px. One centered column capped near 760px, 16px card gaps, soft 12px card corners. Remove repeated green fills, large section titles, always-visible Agent prompts and full-height vertical rails. Card interiors use readable originals; save/sync problems remain explicit. Real Agent replies have a compact authored preview which opens the discussion.

The composer is the visual anchor: generous white writing space, visible focus, a quiet functional formatting/tag toolbar, recipient choice and one Save action. Preserve multiline drafts, selection and input composition. Plain card clicks do not open an Agent pane. The discussion opens on an explicit reply/invitation action and stays closed after saving.

At smaller widths, sidebar navigation becomes a deliberate drawer. At about 600px wide and 480px tall, show a quick-note composition with the same draft and receiving choice. The native minimum is approximately 380×280. Quick note and Expand restore the previous normal frame; resizing naturally reflows without replacing the composer. Optional Keep on top is reversible. Native traffic lights, window dragging, keyboard access and reduced-motion behavior remain real platform behavior.

Create a separate macOS icon asset with proper transparent corners and native icon sizes, preserving the folded-paper companion while eliminating the cropped face and raw square Dock image. The existing iOS icon is unchanged.

## Verification

Inspect actual normal, narrow and minimum-size native screenshots using synthetic-only content. Exercise save by keyboard, draft and selection retention through resizing, explicit Agent discussion, sidebar access and window restore/pinning. Recheck the existing focused account/Pi tests and repository checks; no historical data goes to an image/model tool. Verify the native icon packaging and run the rebuilt app. Keep screenshots and build products outside Git.
