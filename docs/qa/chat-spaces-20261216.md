# Chat Spaces walkthroughs

All examples use synthetic content in an isolated account. Enable Space editing for Tormie Agent in Library. Use the main desktop Chat, with tools enabled.

## One reply, two Spaces

> Create a web chart for January, February and March with 3, 7 and 4 finished books. Also make a separate document for Saturday's book club with a checklist for choosing a passage and bringing two questions.

Expect two saved Spaces. The Chat card for the web page renders a chart and the document shows both checklist items. Background previews leave the view history empty. Select **Reply** on the chart.

> Change March to six books, pin this chart and prepare a monthly update.

The chart keeps its ID. Its original Chat card shows the delivered revision. Opening it loads the current version. The checklist keeps its original contents. The chart appears in the sidebar. Open the checklist last and return to Library. The checklist precedes the chart even though only the chart is pinned.

## A reading journal that grows over time

> Make an HTML Space showing my synthetic reading counts (January 3, February 7, March 4) with horizontal CSS bars. Use a clean warm reading journal aesthetic and readable month labels with numeric counts.

> Pin that Space to my sidebar and set it to update on day one of each month at 9am Asia/Singapore from my new reading notes. Include newly recorded monthly counts in the chart, preserve prior counts.

Review and enable the paused task. Capture a new Web text note saying “Synthetic book log. In April I finished exactly eight books.” The next scheduled review can add April to the existing chart. Check that the new Chat message cites the source, the previous version is still available and the sidebar shortcut still opens the chart. Disable editing and verify the schedule is paused.

## Evidence and limits

The first walkthrough uses deterministic provider responses with a real local service, SQLite, signed-in Chat, Chromium and WebKit. The second used DeepSeek Flash with synthetic content and a simulated due time. The final browser read showed January 3, February 7, March 4 and April 8 on revision 3, still pinned. There was no calendar-month wait or production deployment.

Automated cases are in [the browser test](../../tests/web/chat-spaces.test.cjs) and [the integration tests](../../tests/integration/agent-pages.test.mjs). They also check account isolation, message-bound selection, scoped history, view tracking, duplicate ticks and February scheduling.

## MacBook acceptance with a live provider

On 2026-12-16 the signed Mac build 0.2.33 (121) ran against a loopback Tormie service with separate SQLite data, a separate Keychain namespace and DeepSeek Flash. The native Chat composer submitted the requests. No production account or deployment was involved.

- Open a reading chart from Chat, pin and unpin it, then request a separate book-club plan. Reply to the earlier chart and change March from four to six. The original Space reached revision 7 with 16 books total and a 5.3 monthly average. Its shortcut survived an app restart. The proposed refresh targeted the same ID on day one at 09:00 Asia/Singapore and remained paused.
- Request an ordinary host outline. An invalid block initially interrupted a document request. After the fix a live turn received validation feedback and corrected its own block schema, saving one document. A separate Markdown request yielded a page containing Markdown text, not an exported file.
- Ask what changed over six months using two synthetic Notes per month. A first run exhausted the tool context. A retry after the budget change found 12 sources, but the chart overstated November and December. Exact-read counts and a follow-up corrected both months.
- From the installed app, request a new report with four literal terms. The first pass miscounted terms and claimed a duplicate page that did not exist. Reply to the card and ask to verify monthly results using the Notes word statistics tool. The revised HTML table matched all 24 SQL counts and the four word tool results. First-pass numerical accuracy remains an open limitation.

| Synthetic monthly counts | July | August | September | October | November | December |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 摄影 | 2 | 1 | 1 | 0 | 0 | 0 |
| 城市 | 0 | 1 | 1 | 2 | 0 | 1 |
| 步行 | 0 | 1 | 2 | 1 | 1 | 0 |
| 读书会 | 0 | 0 | 0 | 1 | 2 | 2 |

The focused service, Mac bridge, card tool and WebKit run passed 92 tests. No full suite was run for this build.
