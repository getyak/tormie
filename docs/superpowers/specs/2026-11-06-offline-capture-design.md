# Save here first, sync when possible

Status: implementation design for GET-334, following the owner's November 6 request. Verification is recorded separately; this is not a claim about a distributed build or physical device.

## Intent and approach

Capture must finish when this account's original and outbox obligation are durably stored locally. Text, voice and video must remain usable without waiting for a service or transcription response. Keep the existing SwiftUI/UIKit client, atomic owner-bound files, immutable request IDs and Node/SQLite service.

Three approaches were considered: network-first optimistic UI leaves a loss window; replacing the data layer with a general CRDT engine is disproportionate for append-only capture; extending the existing durable outbox addresses the actual gaps. The third is the implementation choice under the owner's authorization to design and implement autonomously.

The existing media path already copies originals into account-scoped Application Support before returning. Text must use the same handoff: protect an in-progress journal from concurrent drains, await atomic persistence, preserve any newer composer text, then schedule delivery independently. Pending cards must distinguish `Saving on this device…`, `Saved here · waiting to send`, active delivery and a failed sync. Video and audio pending cards expose local playback.

## Delivery and recovery

- Freeze every record request before its first HTTP attempt. A timeout, restart or lost acknowledgement retries the identical bytes and UUID, including the captured timezone. Never delete an original because upload, transcription, acknowledgement or a metadata checkpoint failed.
- A failed initial session/feed refresh still starts serial retry while the app is active. Outbound delivery does not depend on the pull endpoint succeeding. Authentication failure still hides the workspace and retains its exact owner's disk obligations.
- Preserve record FIFO for global network/HTTP 429/5xx failure and for saves whose local commit is incomplete. A known permanent item validation rejection (400/409/413/415/422) or missing/invalid local attachment is durably marked as needing attention, allowing independent later captures and chat to sync. The failed item stays visible and durable. Automatic polling and restart do not retry it; its own Retry button enables one new attempt. Chat messages always preserve FIFO, including attachment failures, because later messages can depend on earlier context.
- Roll back an in-memory acknowledgement if saving the updated queue fails; a successful remote acknowledgement alone does not establish a durable local receipt. Account/generation checks run after every suspension before changing UI or queue ownership.
- A frozen body in memory is insufficient after a checkpoint failure. Every record create, attachment record create and final chat send must reaffirm the complete current outbox snapshot on disk before HTTP, including on repeated flushes. This prevents legacy timezone defaults from changing a remotely accepted request after restart.
- Legacy saved-audio/video recovery buttons adopt the old capture ID, uploaded asset and frozen payload into the same local outbox. Retaining an old pending transcription never starts a new transcription request.
- New-voice transcription intent stays visible and durable. Recovered recordings do not acquire new ASR consent. AI feedback remains separate from original save; imported/private records do not gain model processing.
- Each newly created capture snapshots its optional brief-feedback choice before local asynchronous work. Dispatch uses only that persisted `askFeedback == true` choice, consistent with Web. Changing the default applies to future captures, including when turned off after an earlier explicit request; it never rewrites prior queued choices. Old queues and recovered captures without stored intent default to no automatic feedback, and resending preserves the saved intent rather than borrowing a new global default.

## Boundaries and user cases

1. Airplane mode: save text, voice and video, see each immediately, play retained media, create another capture, then restore connectivity and sync the same IDs.
2. Slow HTTP: the service withholds acknowledgement; local save returns and the next composer is available.
3. Slow or full disk: no saved receipt or HTTP send before durable commit; errors preserve the draft and source recording.
4. Type during local I/O: the committed original keeps its submitted words and newer composer text remains unsent.
5. Switch/sign out during local save or upload: old-owner originals remain in that owner's directory; no late callback clears or writes the new owner's composer.
6. App interruption after journal, upload, transcription, remote commit or before local acknowledgement: frozen checkpoints retry one original without duplicating records or running new ASR automatically.
7. One rejected audio/video: it remains recoverable while independent later notes sync. A network outage stops the pass; later chat never jumps over a failed earlier chat message.
8. Service pull endpoint fails but writes work: originals still reach the service. Authentication rejection stops all old-account work.
9. Unsupported or oversized media: retain the picker/source file, explain that it was not queued, and leave unrelated captures available.
10. Background suspension/force quit: the durable queue survives; foreground retry resumes. No promise of uploading after a force quit is made by this change.

## Research basis

[Ink & Switch local-first research](https://www.inkandswitch.com/local-first/) supports immediate local work with later synchronization. [Obsidian's local and remote vault documentation](https://obsidian.md/help/sync/vault-types) provides a relevant personal knowledge workflow: offline changes queue and sync when connected and open. [Notion's offline documentation](https://www.notion.com/en-gb/help/use-pages-offline) reinforces clear locally available content and eventual reconciliation. These support the interaction recommendation; they do not establish that this implementation has passed acceptance.

Apple's [background session contract](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/background%28withidentifier%3A%29) explicitly distinguishes system termination from force quit, which cancels transfers until relaunch. Its [background transfer guidance](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background?changes=_8) requires file-backed uploads for transfers outside the app process. This scoped change repairs durable foreground delivery; introducing an authenticated system background transfer coordinator is separate work. Apple's [waitsForConnectivity](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/waitsforconnectivity) describes connectivity waiting, not proof that a server accepted an original.
