# Quiet Mac account footer

The owner supplied a reference with one leading identity mark, an inline name and muted secondary label, and a trailing chevron. The Mac footer now uses that structure: the existing identity initial (or the Tormie mark in the example workspace), email local part, and actual synchronization status share one baseline. The complete email and status remain available in tooltips; Settings continues to expose the full account identity. Long labels truncate inside the available width.

A thin top divider replaces the filled footer container. On this Mac remains available through More, removing the duplicate device row. The collapsed 60px rail retains one centered account entrance. Clicking or pressing Enter uses the existing Settings destination; the chevron does not introduce another menu or change account authority.

The alternative was to retain the stacked account and device panel. That would preserve the earlier density but would not match the supplied single-row reference. This is a Mac presentation change; Web, iPhone, authentication and synchronization behavior remain outside it.

## Verification

The 28 existing Chromium/WebKit navigation, writing-focus and Settings tests passed after updating the removed duplicate device entrance. Checks cover the collapsed rail, expanded long identity, single-line geometry, More device access, retained drafts and keyboard Settings access. Synthetic desktop (1200×820) and narrow (380×420) screenshots show contained text without horizontal overflow or page errors. The frontend validation used local Playwright because the Browser plugin is not available in this session. No private-account records or provider calls were used.

`npm run check` passed. Full-suite results and local installation status are recorded in the PR and the private delivery report after execution. Linear could not be reached: both connector startup attempts timed out, and its installed client displayed a network error. No issue completion is claimed.
