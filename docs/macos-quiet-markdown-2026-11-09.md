# Quiet Markdown presentation

Status: implemented in the local Mac preview on November 9, 2026, following the owner's rejection of the previous high-variation presentation. This is a visual correction, not another editor or a Markdown feature change. See the [design](superpowers/specs/2026-11-09-quiet-markdown-design.md).

## Reference and judgment

[iA Writer](https://ia.net/writer) emphasizes removing competition with writing. [Bear's typography controls](https://bear.app/faq/typography-options/) explicitly cover line width, leading and paragraph spacing alongside fonts. [Typora's theme documentation](https://theme.typora.io/doc/Write-Custom-Theme/) demonstrates scoped semantic block styling. The implemented choice is an original restrained native-sans treatment based on these principles, rather than importing their branding, proprietary fonts or an article template with large display headings.

The previous preview mixed 23px editor titles, 22px card titles, 16/15/14px text and two very different table treatments. Richer Markdown made these inconsistencies more visible. The new `web/writing.css` is the shared content treatment, loaded after inherited prototype styles for live editing, original cards and Agent text.

## Result

One platform font, 16px / 1.75 prose, and 15px in compact windows. H1 is 17px with moderate weight; other headings use the body size. Meaningful hierarchy remains in semantic levels, spacing and weight. No normal paragraph is faded to manufacture focus. No font download, theme picker, animation or new dependency was added.

Tables retain content width and the body font. Horizontal separators remain; vertical grid lines, header fill and the outer card are removed. Editing and saved tasks share an outlined checkbox and restrained tick; originals remain read-only. Quotes retain a thin rule and readable secondary ink. Links use an underline. Code alone uses monospace, with a faint inset for fenced blocks rather than a contrasting panel. Decorative editor H1/H2 gutter labels are hidden; source access and active Markdown syntax remain.

## Verification

The same synthetic bilingual note was entered, saved and re-entered in an isolated local example workspace. Browser measurements matched editing and reading exactly for the inspected prose, H1, quote and table: prose 16px / 28px, H1 17px / 29.75px, table 153px natural width, cells 16px with no left/right borders and a transparent background. H2 and H3 measured 16px / weight 550; inline and fenced code measured 14.4px with no inline chip. No browser warnings/errors were observed.

At 380×280 the document width remained 380px, content could scroll inside the capture area, and the Save button ended at y=224 within the 280px viewport. Native WKWebView screenshots confirmed the shared treatment on the dedicated test account with only known synthetic notes displayed. Native demonstration text was cleared without saving. No historical record or Agent routing was changed.

Calculated contrast on white: prose 11.42:1, quote ink 5.74:1, final checkbox border 3.21:1 and checked tick 4.37:1. These are checks of those color pairs, not a full accessibility certification.

`npm run check` and 24 existing prototype tests passed. The repository suite passed 471 tests with one skip. No new implementation-mirroring tests were added for this reversible visual change. The local bundle includes the shared stylesheet and the ad-hoc signature verifies; no public deployment is claimed.
