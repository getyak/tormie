# Local Agents on iPhone — November 12

The owner's configured Mac Pi and Codex now appear in the shared conversation directory. The native conversation has a horizontal Agent selector: a settled swipe selects the adjacent Agent, while tapping and the full picker remain available. Offline contacts use gray marks and a text status. History and unsent text remain available; sending explains why it is disabled. The same contact and shared conversation survive a Mac sign-in binding change.

## Execution and data boundaries

The existing account service stores deliberately sent remote conversations. The Mac executes each turn in a fresh conversation-only runtime using that Agent's identity, instructions and model. Provider credentials, ordinary pre-existing local chats and local files remain on the Mac. Remote turns inherit no local file tools, Skills, extensions, service broker or MCP grants. Selected exact-version text quotes and previously shared historical quotes are explicit bounded context; sources are revalidated before dispatch and result admission. No full archive or original media is fetched for a remote chat.

`/agents` remains the editable account-Agent directory. `/conversation-agents` adds same-account Mac contacts; native Agent settings continue to use `/agents`. A Mac contact cannot create an unrelated cloud Agent space. Per-Agent drafts and references reuse the existing stable UUID cache and checkpoint before switching. Both initial Send and recovered-message submission validate the actual target payload before removing a draft.

Host presence expires after 45 seconds; the visible native conversation refreshes every eight seconds. A failed/stale directory read cannot retain an online claim. A Mac message accepts at most 8,000 UTF-8 bytes, with at most 20 explicit quotes, 16,000 bytes each and 32,000 bytes combined. The latest 20 historical messages, including their validated excerpts, share a separate 32,000-byte budget. Cloud message limits remain unchanged.

Remote messages, runs and tasks commit together under the existing receipt key. One installation-wide execution slot covers direct remote turns and model delegation. An unresolved stop retains that slot across host/session rotation; a new binding may acknowledge the old execution lease without admitting its late text. Local durable receipts retry result delivery, never execution. Service restart, source removal, account revocation and deadline expiry preserve uncertain outcomes instead of automatically rerunning them.

## Delivery

The owner-private service is active as `20261112-mobile-agents-0ca51c4f6d`. Its [six-file source overlay](../ops/private-service/releases/20261112-mobile-agents.json) preserves the resident Web, provider and tool implementation, private configuration, account database, originals, encrypted connection key and independent MCP process. This overlay enables the remote conversation transport; it does not assert deployment of every broader collaboration capability present in canonical source.

Before activation, an online backup and independent restore verified all 424 original assets and the connection key. After activation, all 20,273 prior revision hashes remained unchanged; original checksums, SQLite integrity, foreign keys and HTTPS health passed. The previous Devices source remains available for rollback; the new tables/column are additive.

The installed local Mac Tormie app received the three reviewed helper modules and passed signature verification. Its signed-in test identity and local history were preserved. Actual synthetic shared-HTTPS requests returned exact markers from the installed Pi in 6.7 seconds and Codex in 32.9 seconds; duplicate request keys returned the same run. No private archive, file tool or external-service action was used.

The final Simulator app was built on the registered Mac mini and prepared on the dedicated local QA iPhone simulator with its linked `com.tormie.app` Keychain identity. Server and native account-surface identity checks passed with warm session reuse. Internal TestFlight **0.1.26 (1027)** is now installable in the existing Private Preview group; see [the publication record](mobile-agent-publication-2026-11-12.md). Physical iPhone acceptance remains separate.

## Validation

- Repository syntax/resource/document checks passed. The full repository batch had 987 checks: 978 passed, eight failed and one existing resident-source check skipped. Four failures exposed an omitted-Agent-ID compatibility bug, which was fixed and covered by a green 28-case HTTP regression batch. Four existing browser timing failures passed on focused retry (five cases including the alternate engine). This is not a claim of one entirely green full batch.
- Remote chat, collaboration and HTTP regression tests: 39 passed. The actual staged resident overlay: 11 passed. These cover account separation, exact excerpts, prior-turn context, receipts, stale revisions, source removal, cancellation, deadlines, restart, shared slots and session rotation.
- Mac full batch: 479 of 491 passed initially. The fixed compatibility case and 11 page-loading timeouts all passed on isolated retry. The final focused remote/host/profile batch passed 25 checks, including synthetic Pi/Codex helper round trips and disk-backed recovery.
- Native final core checks: 59 passed. Conversation controller checks: 135 passed. Both directory fallback/isolation and actual Send/recovery limits are covered. The final Simulator build and signature/linked-Keychain verification passed.
- Actual final UI acceptance passed: 0.45-second swipes switched Pi → Codex → Pi; the Pi draft stayed out of Codex and returned exactly. A native Send produced the real Mac Pi reply on screen in 9.6 seconds. Closing the Mac grayed the contact, preserved readable synthetic history and the nonempty draft, and disabled sending; reopening restored online sending. Presence expiry was observed after 54.5 seconds including the directory/inspection interval.

The first actual fast-swipe check exposed a SwiftUI scroll-phase/binding ordering race despite green policy tests. The final implementation observes the selector's own native pan directly, requires a completed horizontal movement of at least 60 points, and retains account, presentation and busy guards. Cancelled, short and vertical drags do not change the recipient. The message body keeps its existing reply gestures.
