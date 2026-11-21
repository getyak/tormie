# iPhone note search and sync feedback

Search opens with the keyboard ready. The initial view lists recently opened original notes and intentional queries from this iPhone. It keeps six of each in the account's local cache, with a clear-history action. A note opens in place with its attachments and transcript. Returning preserves the query and filters. Referencing a saved note in Chat is a separate action that prepares an unsent reference.

Search shows matching text, tags or transcript excerpts, with the match highlighted. Type, capture date and hierarchical tag filters are available together. A tag selected in Notes is prefilled and removable. Cached notes and locally saved queued notes are searchable right away. The account request starts after a short delay and uses the existing records API. Date and attachment filters refine bounded pages on the phone. When older pages remain, the results offer a way to keep searching. A failed or cancelled request preserves current content and has no effect on background sync.

## Status inventory

| Surface | Feedback and recovery |
| --- | --- |
| Background refresh, account delivery and change-feed failures | Small badge on the workspace menu. Sync details and a manual check are available under Sync status. The outbox and change feed keep running after a workspace read fails. |
| Waiting local captures and messages | Menu clock and existing state on the affected item. Rejected items keep their own recovery action. |
| First load without cached notes or chat | Spinner before completion and a short reload action after failure. |
| Older notes and older messages | Progress or a retry where the next page would appear. |
| Tags | Small spinner, local-only state and an inline retry. |
| Search | Cached results stay usable on failure, with an inline action for the account search. |
| Note attachments and version history | Progress and a short, labeled reload action beside the affected content. |
| Failed replies, unsaved work, sign-in and required permissions | Feedback remains at the action where the user can recover. |

The iPhone design borrows the recent-content and filter behavior of [Notion workspace search](https://www.notion.com/help/search) and uses Tormie's existing reading typography, tint and native navigation.
