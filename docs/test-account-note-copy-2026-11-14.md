# Owner-authorized notes in the assistant test account

Status: completed November 14, 2026 at 03:03 Asia/Shanghai. [GET-534](https://linear.app/getyak/issue/GET-534/copy-the-owners-notes-into-the-assistant-test-account) tracks the operation and verification. This was an account-scoped API copy; no application deployment or new native binary was required.

The owner explicitly requested copying their approximately 5,000 notes into the dedicated assistant test account for more representative testing. The target is the independently authenticated production workspace at `https://api.tormie.com`. Its canonical identity differs from the private account and from the retired Mac test identity. The source is the verified owner-only snapshot used for the [earlier production recovery](production-owner-migration-2026-11-14.md).

The copied corpus contains 5,025 active records: 5,012 flomo imports, 12 iPhone captures and one Watch capture, with 203 referenced original files totaling 226,825,437 bytes. The copy retains current saved text, original HTML, capture timestamps, tags, source metadata and existing transcript metadata. Destination records and originals have independently owned IDs; attachment references inside metadata were rebound to the copied originals. Copy provenance records the source record and version. The source revision history stays in the private account and preserved snapshot rather than being reconstructed as new test edits.

The three existing synthetic test records remained unchanged, bringing the destination total to 5,028. No private conversation, message, summary, Agent, connection, provider identity, credential, session or processing grant was copied. AI and audio processing remain off. The one-off transfer token had only record read/write scopes and was revoked after use. Imports and ordinary record creation did not request historical replies or transcription.

Private content remains private inside the test workspace. The copy does not authorize putting it in Git, fixtures, screenshots, logs, telemetry or bulk provider requests. Use synthetic inputs for new captures, demonstrations and provider checks. The App Review workspace is a separate account and is outside this transfer.

## Verification

The preflight checked both account identities, the exact source count, all original file sizes and hashes, default-off processing and the three-record destination baseline. An independent read-only review found no P0/P1 blocker; its two failure-cleanup findings were fixed before transfer.

- Public HTTPS pagination read back all 5,028 destination records. Every copied record matched its source text, kind, capture timestamp, tags and metadata, with independently owned attachment references. The three baseline records matched their saved originals.
- All 203 destination originals were downloaded over authenticated HTTPS and matched their expected SHA-256 and byte size, totaling 226,825,437 verified bytes.
- A full flomo replay reported 5,012 duplicates and zero new records. Replaying all 13 native record writes returned their existing receipts. The total remained 5,028.
- Sample original private record and asset IDs returned 404 through the test token. Processing permissions remained off, no AI/ASR endpoint was called, and the source snapshot hash remained unchanged.
- Cleanup revoked the exact operation token and read back its absence before signing out the temporary session. The complete operation exited successfully.

These are source-file and production API checks. No private-content screenshots, physical-device refresh, model interpretation or speech-provider acceptance was performed. The documentation passed whitespace and private-reference checks and independent review; application tests were not rerun for this documentation-only change. Account identifiers, source files, operational scripts, mappings and detailed receipts remain outside Git.
