# Owner-authorized legacy workspace recovery

Status: completed November 14, 2026. The existing Singapore production database received only the explicitly selected private account. This was an additive, account-scoped transaction, not a replacement of the live database. No new native binary or service source deployment was required.

## Preserved data and boundaries

The source held 14 accounts, including legacy testing and performance datasets. After inspecting identity metadata, the owner explicitly selected only their verified private account. The production namespace had no conflicting account. Its original canonical UUID and the existing Google/Apple identity bindings were preserved without cross-email linking or account reassignment. Source passwords, note/message bodies and provider subjects were never printed in the migration logs.

The transfer retained 5,025 active records, 5,028 immutable record revisions, 203 original files, 51 messages, one conversation, 26 terminal historical runs, the existing summary, source provenance, tags and their index, existing Agent identity/conversation mapping, and eight stored waveform results. Record bodies and revision snapshots were copied unchanged. Only internal original-file paths and the destination's global change-stream sequence were rebound. The original bytes and all revision checksums were verified.

Existing production records and administration rows were preserved. The assistant and App Review accounts retained their distinct UUIDs and three synthetic records each. The old test account, performance fixtures and other legacy accounts remain in the preserved Mac database and snapshots; none was imported into production.

Old sessions, one-use codes, device authority and processing permissions were not imported. The private account has its original Google/Apple login bindings; a fresh production sign-in is required. AI and cloud transcription remain default-off. Historical completed/failed runs were retained without replay, and no migration request went to a model or speech provider. Production vault keys were retained; this private account had no connection ciphertext requiring key translation.

## Cutover and recovery

Complete source and destination snapshots were verified before mutation. The old Mac service was stopped, its open database handles were checked, and a final source snapshot was taken. The final scoped source fingerprint matched the successfully rehearsed bundle. Production was briefly stopped for a fresh final backup and the atomic insert. An offline application startup then verified unchanged originals, default-off processing and unchanged peer workspaces before normal service resumed.

The old LaunchAgent retains the existing source and private environment file. Only its process-level service selection changed: the public URL override is empty, `TORMIE_SHARED_SERVICE_URL` selects `https://api.tormie.com`, and `TORMIE_LOCAL_SERVICE=0`. The existing shared-entry mode redirects browser navigation to production, rejects the retired API, and opens no old database. The original LaunchAgent is backed up privately. No old database, original asset or historical recovery archive was deleted.

New production snapshots use the existing daily 28-day cleanup within the disclosed 30-day ceiling. The post-migration snapshot contains three accounts, 5,031 total records and 203 originals, and an independent restore verified every original. The production deletion ledger was preserved. Historical owner-controlled Mac recovery archives remain separate. Once production accepts subsequent writes, repair forward or reconcile explicitly; never replace it with an old preview or pre-cutover snapshot.

The public privacy page now distinguishes fresh initialization from a later owner-requested workspace recovery. Temporary raw transfer, rehearsal and restore-check copies on the production server were removed after verification; regular expiring snapshots and the owner-controlled Mac archives remain.

## Actual verification

- Nine synthetic migration tests passed: exact history/media and peer isolation, default-off consent, retry without duplication, relocated bundle independence, conflicting identity refusal, deletion-ledger refusal, corrupt-file refusal, transaction rollback, pending-work refusal and unreviewed-table refusal.
- The real copied-data rehearsal started no background work, made zero network calls, preserved critical rows, and verified all 203 originals. The final production transaction repeated the checks and preserved every pre-existing production row.
- Public HTTPS readback returned all 5,025 private records and 51 historical messages. A current record's text and a sample original's SHA-256 matched storage. Cross-account record and original requests returned 404 in both tested directions. Temporary read-only verification tokens were revoked.
- The retired Mac entry was verified at its actual configured port: browser navigation redirects to production, the old API is unavailable, and its retained database has no open writer.
- The post-cutover backup and an independent restore passed. The submitted App Store build remains 1.0.0 (1030); the reviewer workspace was preserved.
- The website's 32 tests, its production build, and the repository syntax/resource checks passed. The revised public privacy paragraph was deployed and read back over HTTPS.

These are database, original-file, application-startup and public-API checks. A fresh human Google/Apple sign-in and physical-device refresh were not performed as migration tests. Private account identifiers, content, operational bundles, backup paths, credentials and detailed receipts remain outside Git.
