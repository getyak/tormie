# Quiet Markdown typography

Status: owner-requested visual correction for the local Mac preview. The owner rejected the previous presentation because different Markdown styles compete for attention. Preserve the current capture/feed structure and format capabilities; make content visually continuous.

## Approaches and choice

A document/editorial theme with large titles and contrasting blocks would amplify the problem. A strict monospaced manuscript theme would be consistent but changes the established native sans-serif character and is less comfortable for mixed CJK prose. The selected implementation direction is restrained native typography: one body size and rhythm, with small differences in weight, spacing and indentation. This selection is the implementer's response to the owner's explicit low-variation requirement, not a claim of approval of a new brand direction.

References: [iA Writer](https://ia.net/writer) for keeping attention on words, [Bear typography](https://bear.app/faq/typography-options/) for the relationship of line width, leading and paragraph spacing, and [Typora theme guidance](https://theme.typora.io/doc/Write-Custom-Theme/) for applying one scoped content stylesheet across semantic blocks. Use platform fonts already in the product; add no font downloads, dependency, theme picker or attention-dimming animation.

## Rules

Use one shared stylesheet for the live editor, saved originals and Agent text. Body text is 16px / 1.75, 15px at compact widths. The largest note heading is 17px with moderate weight; remaining headings use the body size. All prose uses the same ink color. Preserve semantic heading levels. Use consistent paragraph and list spacing and a stable text start. Keep existing content width and readable metadata; do not fade normal text to make it look quiet.

Tables use natural content width, the body font and restrained horizontal separators, without an enclosing card, tinted header or vertical rules. Tasks use the same quiet outline/check in editing and reading; saved originals remain read-only. Quotes use body rhythm and a thin neutral rule. Code keeps monospace for recognition, with a faint inset rather than a contrasting panel. Links remain identifiable through a fine underline rather than a distinct color. Hide decorative heading-level gutter labels; retain active Markdown syntax and source access.

## Acceptance

Review the same synthetic mixed-language note while editing and after saving, at desktop and compact widths. Check measured sizes/weights, table borders/width, task state, overflow and contrast, then inspect real screenshots. Repackage the local Mac preview and show the result. No data, Markdown semantics, authentication, routing or model behavior changes are intended.
