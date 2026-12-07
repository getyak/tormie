# Production processing permissions and account deletion

Status: implemented and accepted against the fresh public production service with synthetic content on November 13, 2026. Native, real-provider and App Store distribution evidence remain separately recorded in the [production delivery record](production-delivery-2026-11-13.md).

`GET /privacy` requires an interactive owned session and returns `user_id`, account-level `ai_processing` / `voice_transcription` permissions, and a versioned disclosure. Both default off, including existing accounts. A configured provider/model/endpoint change invalidates old permissions. AI disclosure identifies configured text/image processing, bounded conversation context and explicitly granted Agent sources; audio transcription/live captions has a separate configured provider disclosure. Provider terms control their own processing and retention; this implementation makes no provider zero-retention or no-training claim.

`PUT /privacy` requires both booleans, with `disclosure_version` matching the current shown disclosure before enabling either. Disabling both remains possible after a disclosure changes. Scoped API tokens cannot read or administer these account settings. Updating preferences never dispatches a historical record sweep, model request or transcription. HTTP admission and worker/provider boundaries enforce the grants. New cloud and Mac requests freeze the disclosure version; execution, later model turns, remote tools and delegation payload claims recheck that frozen version against current account permission. A changed disclosure permanently closes a stale queue entry; granting the new disclosure does not replay it. Revoking AI cancels queued/running owned runs; revoking audio aborts owned file transcription and live captions and fails queued transcription. Previously transmitted bytes cannot be recalled from a provider.

Native App settings > Privacy & account and Web Settings > Privacy & account expose the disclosure and independent controls. Native enabling additionally requires an explicit Allow action. Capture feedback/transcription preferences do not establish permission; native AI after capture and new-voice transcription start off. The live caption capability is unavailable to a native account until its audio permission is verified. Server enforcement also protects old clients and scoped tools.

`DELETE /auth/account` requires an interactive owned session and `{ "confirmation": "DELETE" }`. It refuses active owned requests, Agent work, transcription, live captions, connection dispatches or pending Mac execution. A deletion lock prevents new requests while external Apple revocation is being confirmed. The service removes all owned rows from the live database, original assets, connected-service credentials and every interactive session/API token. Original versions and derived data disappear together with the account. Peer accounts are retained. A current-device native deletion also clears that owner's workspace/chat/audio/video cache directories and rejects late workspace/chat actor writes. Other devices lose server access; this cannot remotely erase a disconnected device's local storage.

Sign in with Apple refresh/access tokens are retained encrypted only after successful verified OAuth account resolution. `apple_credentials` ciphertext binds the canonical UUID and client ID with AES-256-GCM; `apple-credentials.key` is a separate private 32-byte file. Backups copy and verify this key; a database with retained Apple credentials cannot be backed up/restored without it. Missing Apple or connection vault keys are never regenerated over retained ciphertext. Access-token-only Apple exchanges preserve an existing same-client refresh token. Retained connection ciphertext likewise requires its original connections.key in backup create and restore verification. Deletion calls Apple's pinned `https://appleid.apple.com/auth/revoke` endpoint and refuses unconfirmed revocation. Legacy Apple identities without retained tokens receive `apple_reauthentication_required`: sign out and sign in again with Apple using that same verified account, then retry deletion. Missing/mismatched configuration and revocation failures do not delete the account. This follows [Apple token revocation](https://developer.apple.com/documentation/signinwithapplerestapi/revoke-tokens).

`account_deletions(id, deleted_at)` retains only UUID/time. Restore operators must merge the current deletion ledger into any restored database before opening the service. Startup replays markers matching restored live accounts before workers start and before removing their original directories. The file queue requires a corresponding tombstone and an absent live account. A committed deletion with a filesystem failure returns `originals_cleanup_pending: true`, and the cleanup worker retries the durable receipt independently of other accounts. Tombstone replay preserves the original deletion time. New production snapshots and this release's rollback snapshots expire within 30 days. Older private preview recovery archives are separately retained by the owner; no automated purge of those historical archives is claimed.

`createApplication({startBackgroundWork:false})` is an explicit offline migration-rehearsal option. It prevents all Agent/task/voice/trash worker starts and the waveform constructor's initial wake; constructors may apply schema/recovery metadata to the offline copy. The default remains true, and this option is not a consent-enforcement bypass. Rehearsals must use copied data, disabled providers and expose no record routes.

## Verification

Synthetic server, restore and shipping-entry tests: `node --test tests/server/privacy-http.test.mjs tests/server/privacy-backup.test.mjs tests/server/apple-revocation.test.mjs tests/server/privacy-remote.test.mjs tests/tooling/privacy-entry.test.mjs tests/web/account-privacy.test.mjs` passed 17 tests. This covers default-off/current-disclosure grants, account/token boundaries, revocation cancellation, deletion refusal and peer isolation, actual owned/peer original files, legacy Apple reauthentication, encrypted Apple revocation credentials, verified key backups, no background-worker start during an offline rehearsal, missing-key refusal, refresh-token preservation, deletion-ledger replay, shipping Web/Mac settings import graphs, aborted-upload deletion exclusion, independent trusted-edge client rate buckets, and stale Mac chat/delegation queue refusal after re-grant. An earlier parallel run had one loopback `fetch failed` transport error; the completed rerun passed.

Native focused verification passed `bash apps/ios/test-privacy.sh`: decoding/account binding, owned local cache deletion with stale-write refusal, and real synthetic HTTP permission updates, revocation, account deletion and session invalidation. A local simulator attempt failed on an error-variable shadow (corrected) and concurrent source changes; the final whole-app Simulator build subsequently passed, followed by the complete iOS host suite, native public-service email/password login, account identity readback and relaunch. Native privacy service failures now keep processing off while allowing basic originals/messages to continue syncing. `npm run check` and `git diff --check` passed after the final changes. The separate public run subsequently accepted real DeepSeek and Doubao processing with generated data. Real Apple revocation, physical-device acceptance and successful App Store review are not established by these checks.

## File manifest for this domain

Production and client source owned by the privacy work:

- `server/privacy.mjs`
- `server/apple-credentials.mjs`
- `server/http.mjs`
- `server/oauth.mjs`
- `server/runs.mjs`
- `server/connections.mjs`
- `server/remote-agent-chat.mjs`
- `server/agent-collaboration.mjs`
- `server/voice-stream.mjs`
- `server/audio-waveform.mjs`
- `scripts/backup.mjs`
- `scripts/serve.mjs`
- `apps/macos-prototype/server.mjs`
- `apps/web/account-privacy.mjs`
- `apps/web/account-settings.mjs`
- `apps/web/account-settings-view.mjs`
- `apps/web/sw.js`
- `apps/ios/ServiceClient.swift`
- `apps/ios/WorkspaceStore.swift` (privacy changes; the production origin line belongs to the root release work)
- `apps/ios/DeviceSettings.swift` (new privacy view uses the existing compiled source entry)
- `apps/ios/LiveSheets.swift`
- `apps/ios/LiveWorkspace.swift`
- `apps/ios/ChatComposerVoice.swift`
- `apps/ios/WatchPhoneBridge.swift`
- `apps/ios/LiveCore.swift`
- `apps/ios/ChatMedia.swift`
- `apps/ios/AudioDraftStore.swift`
- `apps/ios/VideoDiaryStore.swift`

Synthetic regression and delivery evidence:

- `tests/helpers/privacy.mjs`
- `tests/server/privacy-http.test.mjs`
- `tests/server/privacy-backup.test.mjs`
- `tests/server/apple-revocation.test.mjs`
- `tests/server/privacy-remote.test.mjs` (contributed by the independent reviewer)
- `tests/tooling/privacy-entry.test.mjs`
- `tests/web/account-privacy.test.mjs`
- `apps/ios/Tests/PrivacyTests.swift`
- `apps/ios/test-privacy.sh`
- `docs/privacy-production-2026-11-13.md`

Existing synthetic fixture grant adaptations belong to the separate fixture-review work; production client-address/config and release infrastructure belong to the root release work.
