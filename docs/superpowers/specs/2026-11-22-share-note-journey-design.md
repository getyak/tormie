# Theme-aware share colophons

The owner approved English Flomo-inspired cumulative NOTES / DAYS metadata, themed presentation, configurable fields, implementation, PR and merge.

Add a metadata-only interactive endpoint for the current account's non-trashed note count, earliest captured timestamp and server observation time. Imported timestamps count. Calendar days include the first day in the viewer's timezone, never a streak. Missing/invalid/future dates omit days; never infer totals from loaded pages. Freeze statistics for each share session. Offline/older services keep original sharing available and expose retry.

Reuse existing eight themes and original-preserving pagination. Center the colophon for Book, Night and Letter; use a left aligned colophon for Marker, Margin and Typewriter; Paper and Field notes retain a quiet left/right signature. Theme fonts and accent colors apply. Reserve space for date, optional display name, statistics, signature and page labels without collisions. Notes and days are independent switches, default on for note documents; selection count remains independent. Conversations and library entries do not gain account statistics. Name is user-entered, optional, bounded and never inferred from email. Persist only information preferences per account/service on the device; no statistics or originals in preferences.

Approaches: a universal centered footer would flatten theme identity; manually positioning every field would add unnecessary controls. Selected implementation extends the existing theme renderer with three deliberate footer compositions and independent visibility controls. No new themes, public sharing URLs, deployments or releases.

Verification: account isolation, trash, empty and large libraries; calendar/DST and invalid data; all fields and themes without pagination loss; browser retry, preferences and late responses; native core and simulator checks via CI when unavailable locally.
