# Tormie Pi macOS prototype

A runnable macOS preview for shared-account records and the record → personal Agent → reply → file → follow-up flow. It uses real Pi RPC, a shared HTML/CSS/ES-module interface and a small native AppKit/WebKit window. No new package dependencies or production API/database migrations are included.

## Run

Requirements: macOS 14+, Xcode command-line tools, Node 22+ and an installed Pi with a working model configured. The implementation was exercised with Pi 0.87.1. The bundle uses this Mac’s installed Node and Pi paths; it is a local prototype, not a portable/notarized distribution.

Build a bundle, then open it:

```sh
bash apps/macos-prototype/build.sh '/absolute/output/Tormie Pi Prototype.app'
open '/absolute/output/Tormie Pi Prototype.app'
```

The default dedicated data directory is `~/Library/Application Support/Tormie Pi Prototype`. Override `TORMIE_PROTO_DATA` while building to use another independent local dataset. Do not run two helpers against the same data directory at once. For browser development, launch `node apps/macos-prototype/server.mjs` and open the loopback URL it prints.

## Capture and window sizes

The Mac interface opens as a lightweight note stream, with the composer first and Agent discussion on request. Click a real reply preview to open its discussion; ordinary save and card selection keep the note surface primary. The `#` and formatting controls edit the unsent draft. Original authored line breaks are retained in note presentation.

Quick note shrinks the native window to 420×340; manual resizing can reach 380×280. Expand restores the previous normal frame and the same draft and selection. Keep on top is a reversible native window option. Use Command-Shift-N for Quick note, Command-1 for Expand, Command-2 for Medium, Command-Shift-P for Keep on top, and Command-Return to save. A narrow normal window exposes navigation and account actions in the sidebar drawer. No new system-wide keyboard listener is installed.

The macOS icon now has a dedicated transparent-corner asset and correctly sized native ICNS representations. The app display name is Tormie; the existing local bundle identifier and Keychain namespace remain the prototype's own.

## Sign in and synchronize

The first window follows iOS: Apple, Google and email entrances come from the same service configuration. Email uses the existing native account contract; Apple/Google open the system authentication session and exchange a one-use callback code. Sessions are stored only in this app’s macOS Keychain namespace. The service origin comes from the existing iOS configuration; override `TORMIE_SERVICE_URL` while building for a different intended service. Normal HTTPS verification remains enabled.

Newest records appear first while earlier records synchronize in the background. Search and Load earlier records use the owned cache. Original attachments open on demand; audio/video keep their playback across ordinary synchronization. Account details show identity, record count, synchronization, manual sync and sign-out. Previously verified unexpired sessions can reopen their own saved records during a transient outage. Sign-out hides the cache and remains signed out even if credential removal fails.

A new capture is saved locally before its frozen upload is retried with one stable identity. Explicit edits use an expected version. A conflicting edit keeps its draft separate from the newer original and asks for review; a rejected capture or remotely removed original can be explicitly saved as a new card while preserving its earlier original and failed request. That recovery saves only and never dispatches an Agent. Stale windows, delayed requests, search responses and native callbacks are rejected by workspace and session generation. Each account has separate records, cursor, outbox, local Agents and conversations.

Synchronization, restoration and remote/imported records never invoke Pi, capture feedback or transcription. Only an explicit invitation or this Mac’s later capture receiving rules can do so. Example records remain in a separate workspace and are not copied into a signed-in account. The optional `q` preview URL parameter starts with a filtered view for synthetic-only acceptance screenshots.

## Try the complete flow

1. Open Agents → Add an Agent → Continue with Pi.
2. Give the contact a name, choose its workspace, and leave receiving set to When invited. Environment exposes the model, read/write/edit tool choices, the bundled Quiet planning Skill and an optional selected SKILL.md file. Pi keeps its existing credentials and global default; per-contact model selection does not change it. After successful runs, new contacts prefer the last model that worked here.
3. Create the contact and choose Try a record. The synthetic reading example is shared with Pi as an immutable versioned source. Actual public text and tool events stream into its discussion.
4. Open the file row to inspect a read-back, hashed, immutable local preview. Reveal on My Mac opens the actual verified file through the native bridge. Files are local; no phone/cloud synchronization is claimed.
5. Ask for a 45-minute version as a follow-up. The same record/Agent thread keeps its Pi session and original version. A second named Pi contact can use different instructions, tools, Skills and routing.
6. Set automatic reception to all new records or exact selected tags. Existing records and imports are not replayed. The capture picker can override the rules with Save only or one selected Agent.

Stop remains Stopping until Pi settles. A failed or interrupted run retains its partial reply and confirmed file writes. Changing a contact applies to new conversations, while existing threads retain their environment revision. Editing a record preserves old versions and does not run an Agent automatically. Reopening or re-inviting an already admitted conversation reuses its receipt; Ask again is a deliberate new run. Existing Pi conversations are not read. Signed-in originals come from the selected owned Tormie account; the explicit example workspace remains local.

## Checks

```sh
node --test apps/macos-prototype/tests/*.test.mjs
node --check apps/macos-prototype/server.mjs
node --check apps/macos-prototype/web/app.mjs
npm run check
```

The focused tests cover path normalization/traversal and symlinks, protected original/storage paths, immutable sources, uncertain recovery, Host/Origin boundaries, duplicate invitation, one active run, environment revision ownership, same-session follow-up, exact tag reception, Save only, cancellation before dispatch and while running, verified partial outputs, and failed model-initialization recovery. Their Pi fixture performs no network/model requests. Real-provider acceptance is recorded separately from fixture checks.

On November 9 the repository-wide `npm test` completed with 468 passed, three failures in `tests/tooling/zod-collection-bounds.test.mjs` and one skipped check with the installed dependencies. These failures predate this isolated prototype and were reproduced without changing that test or its owning code. They are not represented as a passing full suite.

## Boundaries and next integration

Only Pi is executable in this slice. This Mac preview now shares existing iOS account authentication and original-record synchronization. The existing Web/iPhone application code and shared API/database are unchanged. Built-in cloud Tormie, other harnesses, phone-driven local dispatch and Pi reply/file synchronization remain separate integration work. No unsupported contact is shown as connected. Selected Pi resources are explicit; global Pi extensions, arbitrary shell tools and MCP services are not silently inherited.

The native shell hosts a reusable shared workspace UI that can also run at the printed loopback URL. The local helper should then become an account-paired host adapter behind the existing owned Agent module, preserving record-version and thread identities. The prototype’s local JSON is acceptance storage, not a proposed replacement for Tormie’s current shared service.

See [interaction and visual contract](DESIGN.md) and the official [Pi RPC reference](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md).
