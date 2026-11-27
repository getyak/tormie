# Mac card double-click editing

The isolated AppKit/WKWebView preview reproduced a specific case of the November 27 report: double-clicking a rendered code block selected a word without entering the editor. Ordinary paragraph double-click editing worked on the same baseline. The broader report of ordinary cards failing remains unconfirmed; no private notes or drafts were used to investigate it.

The shared Notes handler excluded `code` and `pre` together with controls. That exclusion entered with the shared desktop application in `5e86005e` (#91), and remains present in the installed bundle and current main. The Mac host's legacy document handler permits code, but owns a different editor from the shared application. Its fallback cannot mount that editor in the shared Notes view. Recent card-stability changes (#179) retained the exclusion; this investigation does not attribute the defect to that change.

The shared handler now accepts static rendered code as note text, retains the current-owner and saved-version checks, excludes interactive controls/media/editors, and consumes accepted gestures before they reach the Mac legacy handler. Single clicks remain unchanged. The existing editor still owns exact Markdown, retained drafts, cancellation and version-guarded explicit saves.

## Verification

A separate copy of the real Mac app used its existing native binary with current frontend resources, a unique bundle identifier and Keychain namespace, an independent data directory and an AI-disabled loopback service with two synthetic notes. The installed application was not modified.

Computer Use observed ordinary paragraph editing before the change and code-block failure before the change. With the candidate handler it observed code single-click reading, double-click editing of exact Markdown, Escape cancellation retaining version 1, keyboard menu Edit, Command-Return saving version 2, a working tag control and an unchanged synthetic capture draft. An authenticated read of the isolated service confirmed exactly two records, versions 2 and 1, and no cancelled text. These observations are Mac-window evidence; they are not a newly compiled native build or a deployed release.

The regression test exercises inline and fenced code, single clicks, exact source restoration, cancellation, one explicit version increment, capture independence, and suppression of the legacy document gesture. Existing menu editing and editor tests remain applicable. Automated check and suite results must be read from the PR's current verification receipt; queued checks are not passing evidence.

The change overlaps #181's `desktop-notes.mjs` ownership but changes only its double-click route. The parent task owns integration order and merge. No deployment or installed-app activation is included.
