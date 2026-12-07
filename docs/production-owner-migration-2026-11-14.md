# Account-scoped legacy workspace recovery

Once a destination service accepts writes, merge authorized workspace data into it through an additive migration. Preserve other destination workspaces, operational settings and account identities. A source backup should be restored in isolation before using it as migration input.

## Preserved data and boundaries

- Verify the selected source account and destination independently. Restrict the import to the authorized account and its owned rows and original files.
- Preserve record IDs, original bytes, revision attribution, source metadata and account ownership. Verify that existing destination records and accounts are preserved.
- Require a fresh sign-in at the destination. Handle provider bindings through verified account identity. Exclude sessions, one-use codes, device authority and processing grants.
- Check declared counts, hashes and ownership, SQLite integrity and foreign keys against an isolated restore before cutover. Retain a verified destination backup for recovery and validate its restore path separately.

See the [endpoint selection behavior](production-endpoint-2026-11-13.md), the [deployment templates](../ops/production/README.md) and the [backup guide](operations.md#originals-backup-and-restore).
