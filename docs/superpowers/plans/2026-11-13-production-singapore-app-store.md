# Fresh Singapore production and worldwide App Store release

**Current owner decision, November 13, 2026:** use new production data directly. This replaces the earlier authoritative-database migration plan. Start an empty database on smile-vps; preserve every old Mac account, original, source release, configuration and recovery archive untouched. A small legacy dataset is not authorization to discard it or reuse its identities across origins.

**Goal:** Initialize the owner-managed Singapore service at `https://api.tormie.com` with fresh account UUIDs, sessions and per-user connection/Apple vault storage, then submit a production-eligible iOS build for worldwide App Store review.

**Authorization:** The owner explicitly requested worldwide production release and subsequently selected fresh production data. Existing public service/DNS configuration, production readiness fixes, fresh synthetic assistant/reviewer accounts, release preparation and Apple submission remain in scope. No paid CI or new paid infrastructure. Preserve unrelated host services and local work.

## Current delivery tasks

- [ ] Preserve legacy Mac data/source/configuration and the private earlier rehearsal. Do not run the old cutover helper, import its database/originals, copy per-user vault keys or activate a legacy-origin compatibility proxy in this run. mac-mini is currently offline and its latest legacy data is unknown.
- [ ] Initialize the absent canonical VPS directory `/var/lib/tormie/data` as fresh production storage owned by `tormie`, with private directories/files. Allow the service to generate its new private vault keys; never seed from the old private/test UUIDs, sessions, identities or connection records. Approved operator provider/OAuth settings are separate from user data.
- [ ] Activate the verified production code, loopback-only application unit and public tunnel. Check actual service-user access to the private environment, writable data/backups, FFmpeg and provider/OAuth configuration. Never expose a raw externally reachable application port.
- [ ] Verify fresh registration/sign-in and distinct newly created assistant/reviewer accounts on the actual public origin. Use synthetic content only. An email previously used at the legacy origin still receives a new canonical UUID in this separate production database; it does not link or merge accounts across origins.
- [ ] Confirm default-off AI and audio grants, named provider disclosure, visible revocation and safe in-app account deletion against the fresh public service. Perform core original/voice/source-linked conversation smoke checks without a historical archive sweep.
- [ ] Run npm run check, npm test, native/Watch/signing checks and a simulator build. Distinguish source-only compilation, simulator acceptance, physical-device acceptance, provider/service evidence and distribution evidence. Record blocked checks honestly.
- [ ] Verify the public HTTPS endpoint, privacy/support pages, identity isolation, original-file integrity, controlled restart and a new independently verified backup. Enable the bounded new-production snapshot schedule; do not prune older owner archives as a side effect.
- [ ] Prepare App Store metadata, screenshots, privacy answers, fresh dedicated review access, worldwide availability and production build. Submit only when actual prerequisites pass. Do not claim Apple approval or availability before readback. Report agreements, identity, China ICP or other region-specific requirements that need the owner.

## Client-origin boundary

The new native default is `https://api.tormie.com`. The actual `com.tormie.app` bundle now makes a one-time selection only when its saved address exactly equals the previous private default. It remembers that old address and shows a legacy-only fresh-workspace notice; custom origins and explicit process overrides are preserved, and a later manual legacy recovery choice remains possible after the flag. No old session, UUID, record, cache or queue is transferred or rebound. Verify clean installations and real beta updaters separately. See [the endpoint contract and isolated checks](../../production-endpoint-2026-11-13.md). Any future legacy data transfer or proxy activation needs its own explicit decision and current source verification.

## Backup and recovery

Create new snapshots only from the fresh production directory, copying its own current encryption keys with its database and originals. New production and this release's rollback snapshots expire within 30 days; root owns scheduling and cleanup. Keep legacy preview recovery archives separately private. Merge current production account-deletion UUID/time tombstones before opening a restored production snapshot.

After production accepts writes, do not restore the empty initial database or any legacy/preflight database over it. Stop/drain the new writer, retain its latest independently verified state, and recover deliberately. The old Mac database is never a fallback authority for the new production origin.

## Historical rehearsal — not production authority

An earlier copied-data rehearsal verified original row digests without provider or network work under the previous migration authorization. After the owner selected fresh production, the task-owned VPS rehearsal copy was removed; its private audit receipt and the original Mac database and recovery archives remain separate. No old account or record initialized production.

A private cutover helper was drafted outside Git, tested only with synthetic temporary data, and never executed against either host. Its operational CLI modes are now hard-disabled and its README is marked obsolete after the owner's fresh-data decision. No Mac writer was stopped and no legacy proxy was activated by that helper.
