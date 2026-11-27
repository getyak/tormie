# Notes chronological order

Add Latest first and Oldest first to the existing title menu on Web and Mac. Latest first is the default. Existing local pinned-note priority remains before chronological ordering; search results keep their existing unpinned chronology. Switching order preserves query, tags, capture dates and draft. Clearing filters does not reset order; selecting Latest first restores the default.

The shared service orders the entire matching set before keyset pagination. `sort=newest|oldest` defaults to newest and rejects unknown values. Pages echo `sort_scope`. Oldest cursors are bound to that order; existing two-element newest cursors remain valid. Clients never simulate global order by sorting only a loaded page. Mac device fallback sorts the complete visible cache before offset pagination and binds its cursor to order, scope and revision. Unverified oldest responses fall back to labelled cache or show an error.

Only depend on date PR #189 (a83c5fd9); do not import #181. No schema, dependencies, model calls, native build, workflow changes or deployment. Preserve raw originals and account boundaries. Use synthetic tests and external-disk artifacts. Shared heavy-run resource gate is mandatory.
