# Account-scoped note copying

Use the [CLI transfer](../README.md#move-notes-with-the-cli) for authorized note copies between independent accounts. A transfer preserves the source and destination account boundaries. Use a synthetic workspace for ordinary testing. An explicit authorization to copy selected data does not grant permission to publish it or run it through an AI or transcription provider.

## Transfer and verification

1. Confirm the origin and independently authenticated UUID for each workspace. The source and destination must be distinct.
2. Export only the intended notes and referenced originals into private storage. Inspect the export manifest and validate the destination separately before applying the import.
3. Verify note text, capture time, tags, and referenced original checksums after import. Check that existing destination edits survive conflicts and that an identical replay creates no duplicate notes.
4. Keep private exports, record bodies and media out of Git, artifacts and logs. The transfer does not move conversations, sessions, API credentials, device authorizations or processing grants.

See [account isolation](account-isolation-2026-11-01.md) for identity recovery and the [service guide](operations.md) for backup and export.
