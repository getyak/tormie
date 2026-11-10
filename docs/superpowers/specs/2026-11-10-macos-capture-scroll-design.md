# macOS capture and reading scroll

Status: owner-requested refinement of the current Mac UI. The owner identified capture controls disappearing while browsing older notes and supplied a flomo screenshot as a detail reference. Its private note content is not reused.

The current `.records-pane` scrolls the heading, capture and cards together. Split its centered column into a stable capture area and an independently scrolling note region. Keep search, writing and its tools visible. This uses the existing AppKit/WKWebView, live Markdown editor and routing; no account, provider or dispatch behavior changes.

Choose a real flex layout instead of overlaying a sticky composer on the cards. This keeps boundaries and hit targets honest and avoids a second visual state during scrolling. A compact writing area leaves room for reading; longer drafts scroll internally with tools outside that scroll area. Quick note continues to fill its window with the same mounted editor.

Preserve the first visible note and its offset across background updates, incoming notes and discussion changes. Keep the position through Quick note and return. A changed search starts at the first matching note. Workspace changes clear reading state. Saving while browsing retains the reading context and existing brief save feedback.

Use a tighter heading-to-editor rhythm, aligned column edges, a subtle list boundary and an accurate Command-K search hint. Retain readable secondary tools and the normal disabled Save state. Reference: the supplied screenshot's spatial relationships and [flomo's documented quick-recording and keyboard behavior](https://help.flomoapp.com/basic/quick-input.html), rather than its statistics, streaks or private content.

Implement in three steps: reproduce scrolling in the native App and add failing interaction checks; change layout and reading-position retention; verify Chromium/WebKit, narrow and short windows, long live/source drafts, synchronization, Quick note and the rebuilt native App. Screenshots, fixtures and the runnable bundle remain outside Git.
