# Tormie Pi macOS prototype

A runnable local acceptance app for the record → personal Agent → reply → file → follow-up flow. It uses real Pi RPC, a shared HTML/CSS/ES-module interface and a small native AppKit/WebKit window. No new package dependencies or production API/database migrations are included.

## Run

Requirements: macOS 14+, Xcode command-line tools, Node 22+ and an installed Pi with a working model configured. The implementation was exercised with Pi 0.87.1. The bundle uses this Mac’s installed Node and Pi paths; it is a local prototype, not a portable/notarized distribution.

Build a bundle, then open it:

```sh
bash apps/macos-prototype/build.sh '/absolute/output/Tormie Pi Prototype.app'
open '/absolute/output/Tormie Pi Prototype.app'
```

The default dedicated data directory is `~/Library/Application Support/Tormie Pi Prototype`. Override `TORMIE_PROTO_DATA` while building to use another independent local dataset. Do not run two helpers against the same data directory at once. For browser development, launch `node apps/macos-prototype/server.mjs` and open the loopback URL it prints.

## Try the complete flow

1. Open Agents → Add an Agent → Continue with Pi.
2. Give the contact a name, choose its workspace, and leave receiving set to When invited. Environment exposes the model, read/write/edit tool choices, the bundled Quiet planning Skill and an optional selected SKILL.md file. Pi keeps its existing credentials and global default; per-contact model selection does not change it. After successful runs, new contacts prefer the last model that worked here.
3. Create the contact and choose Try a record. The synthetic reading example is shared with Pi as an immutable versioned source. Actual public text and tool events stream into its discussion.
4. Open the file row to inspect a read-back, hashed, immutable local preview. Reveal on My Mac opens the actual verified file through the native bridge. Files are local; no phone/cloud synchronization is claimed.
5. Ask for a 45-minute version as a follow-up. The same record/Agent thread keeps its Pi session and original version. A second named Pi contact can use different instructions, tools, Skills and routing.
6. Set automatic reception to all new records or exact selected tags. Existing records and imports are not replayed. The capture picker can override the rules with Save only or one selected Agent.

Stop remains Stopping until Pi settles. A failed or interrupted run retains its partial reply and confirmed file writes. Changing a contact applies to new conversations, while existing threads retain their environment revision. Editing a record preserves old versions and does not run an Agent automatically. Reopening or re-inviting an already admitted conversation reuses its receipt; Ask again is a deliberate new run. The local app reads no production records or existing Pi conversations.

## Checks

```sh
node --test apps/macos-prototype/tests/prototype.test.mjs
node --check apps/macos-prototype/server.mjs
node --check apps/macos-prototype/web/app.mjs
npm run check
```

The focused tests cover path normalization/traversal and symlinks, protected original/storage paths, immutable sources, uncertain recovery, Host/Origin boundaries, duplicate invitation, one active run, environment revision ownership, same-session follow-up, exact tag reception, Save only, cancellation before dispatch and while running, verified partial outputs, and failed model-initialization recovery. Their Pi fixture performs no network/model requests. Real-provider acceptance is recorded separately from fixture checks.

The existing repository-wide `npm test` baseline has three failures in `tests/tooling/zod-collection-bounds.test.mjs` with the installed dependencies; its completion also stalled. These failures predate this isolated prototype and were reproduced without changing that test or its owning code. They are not represented as a passing full suite.

## Boundaries and next integration

Only Pi is executable in this slice. Built-in cloud Tormie, other local harnesses, remote services, production Web/iPhone authentication, durable cloud dispatch and phone artifact sync remain separate integration work. No unsupported contact is shown as connected. Selected Pi resources are explicit; global Pi extensions, arbitrary shell tools and MCP services are not silently inherited.

The native shell can later host the same shared workspace UI as Web. The local helper should then become an account-paired host adapter behind the existing owned Agent module, preserving record-version and thread identities. The prototype’s local JSON is acceptance storage, not a proposed replacement for Tormie’s current shared service.

See [interaction and visual contract](DESIGN.md) and the official [Pi RPC reference](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md).
