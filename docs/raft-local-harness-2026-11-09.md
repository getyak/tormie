# Raft study and local Harness integration

Date: November 9, 2026. Status: source investigation and one live Raft exercise completed; a small independently implemented Tormie Mac prototype change is verified locally. Remote dispatch and Codex/Claude execution inside Tormie remain proposals.

## What to borrow

Give an Agent a durable identity, bind it to an actual computer and Harness, and return an inspectable result to the originating card. Keep these separate from the installation itself. A user should choose a useful collaborator before needing to understand process configuration.

Raft source snapshot: [`db5e399f017d584e49597e3a28757645d6807893`](https://github.com/botiverse/raft-source/tree/db5e399f017d584e49597e3a28757645d6807893). This is a release mirror, licensed [FSL-1.1-ALv2](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/LICENSE), with a competing-use restriction. No Raft code or brand assets were copied into Tormie. The observations below are source findings; the live exercise is recorded separately.

## How Raft actually connects

1. A human signs in and attaches a Computer. Attach preflight checks existing identity and server origin before saving attachment state. The service owns its connection credential; a Computer name is display metadata, not identity proof. [Attach service](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/computer/src/services/attach.ts#L111).
2. The Computer maintains an authenticated WebSocket, advertises actual runtime capabilities, and gates replay on its ready handshake. The cloud owns collaboration and dispatch; the Computer owns local process and workspace lifecycle. [Connection](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/daemon/src/connection.ts#L381).
3. Agent creation selects a Computer, name, description and runtime settings. The ordinary form is one dialog with advanced controls collapsed. The fixed Cindy identity belongs to initial onboarding only. Remembered defaults are limited to machine/runtime/model/custom-model mode. [Creation form](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/web/src/components/agent/CreateAgentDialog.tsx#L1970).
4. Launch creates or reuses a UUID-named Agent home, preserves existing memory files, selects a runtime driver, and tracks a launch identity distinct from its native session. [Workspace initialization](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/daemon/src/agentProcessManager.ts#L4380).
5. Drivers normalize different protocols: Codex app-server, Claude stream-json, and in-process Pi SDK. Pi in this source is not simply spawning the installed Pi CLI. Preserve these protocol differences when designing adapters. [Drivers](https://github.com/botiverse/raft-source/tree/db5e399f017d584e49597e3a28757645d6807893/packages/daemon/src/drivers).
6. Model text is trajectory/activity. A visible Raft reply is explicitly delivered through its CLI, so process exit, model completion, delivery and useful outcome are different facts. [Standing instructions](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/daemon/src/drivers/systemPrompt.ts#L120).
7. A disk-backed outcome outbox preserves exact identities and acknowledgements across reconnects. This is a useful reliability pattern, rather than a promise that every crash resumes automatically. [Outcome outbox](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/daemon/src/runtimeOutcomeOutbox.ts#L1).

Raft's local credential broker keeps managed server credentials out of ordinary runtime environment variables, uses a per-launch token file outside the workspace, and checks the target origin. This restricts API capabilities, not the user's entire filesystem. Its Codex/Claude drivers use broad local execution modes; Tormie must define its own file/tool authority rather than inheriting those choices. [CLI transport](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/daemon/src/drivers/cliTransport.ts#L836).

## Fields: observations versus Tormie proposal

The Raft creation/profile contracts include `name`, `displayName`, `avatarUrl`, `description`, `machineId`, `runtime`, `model`, `reasoningEffort`, `executionMode`, `runtimeConfig`, and a runtime-native `sessionId`. Runtime configuration is a versioned discriminated union, not a bag of interchangeable command flags. [Shared definitions](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/shared/src/index.ts#L1830).

Its runtime-form v2 contract supplies schema, layout, capability requirements, revision, current values and option sources to reusable clients. Dependent provider/model fields reset together; unknown required field types block Save. Model options distinguish live, fallback and unavailable. This is worth borrowing for shared Web/Mac/iOS configuration semantics. [Form contract](https://github.com/botiverse/raft-source/blob/db5e399f017d584e49597e3a28757645d6807893/packages/runtime-form/contract/runtime-form-v2.contract.json).

No repository URL, branch, worktree or editable working-directory field was found in the inspected Agent row, create submission and workspace contracts. Raft's Agent home can contain a repository, but that is not a first-class repository binding in this traced flow. The following Tormie fields are our design, not a description of Raft.

| Object | Fields | Placement and meaning |
| --- | --- | --- |
| Agent identity | `id`, `name`, `purpose`, `avatar`, `revision` | Shared account-owned identity. Reuse the existing service Agent/space, not a second mobile registry. |
| Host binding | `hostId`, `displayName`, `platform`, `lastSeenAt`, `connectionState` | Shared safe projection; machine credential remains in the Mac Keychain. Names never establish identity. |
| Harness installation | `id`, `kind`, `version`, `status`, `checkedAt` | Local discovery. Absolute invocation/real paths stay local. Installation never implies authentication or successful inference. |
| Agent environment | `harnessId`, `modelRef`, `connectionRefs`, `tools`, `skillRefs`, `instructionsRevision` | One versioned profile. Secret connection references replace inline API keys. Configuration does not itself start work. |
| Workspace binding | `bindingId`, `label`, local `bookmark/root`, `readScopes`, `writeScopes` | The Mac resolves a chosen folder. Do not sync absolute home paths to a phone. Revoked or moved folders need repair, never fallback to home. |
| Optional repository context | `remoteDisplay`, `branch`, `head`, `dirty`, `executionMode: existing_folder/isolated_worktree` | Derived only after choosing a folder. Avoid credential-bearing remote URLs. No automatic stash, checkout or branch replacement. |
| Reception rule | `mode: manual/all/tags`, `tags`, `enabledAt`, `revision` | Manual by default. Automatically received records must be newly captured under that exact rule; imports/history are not backfilled. |
| Run snapshot | `runId`, `receipt`, exact `recordId/version`, `agentId/revision`, `hostId`, environment/scope snapshot, native session reference, status, delivery/outcome receipts | Frozen at admission; retries reuse the receipt. A profile edit does not rewrite an existing conversation. |
| Result | `messageId`, brief summary, verified artifact reference/hash, source refs, completion and uncertainty | Visible from the original card. “Draft created” must stay distinct from “sent,” “published,” or the person's real-world goal being achieved. |

### A simple user flow

The writing surface remains the default. Add Agent opens “On this Mac,” where real installations appear. Choose Pi, name it, choose a folder only if it needs files, and describe how it should help. Model, tools and Skills stay under Environment. New profiles start with invitations only.

After creation, offer one explicit synthetic trial or an invitation from the user's selected card. The card receives a short status and result line. Opening it shows the reply, exact original version, useful steps and verified file. After a useful result, offer an explicit reception rule such as selected tags; saving a one-time instruction never silently creates automatic work.

Agent cards should show name, a short purpose, host, workspace/reception scope and evidence. Keep installation inventory below the cards. Avoid forcing every person to choose a repository or showing runtime settings as the main product.

## Live Raft exercise

The existing signed-in desktop Web interface and already attached local Raft Computer were used. No new Computer attachment, broader permission or credential was created. The selected existing Agent was verified as a local Codex Agent before sending it one synthetic task.

The test asked for a twenty-minute reading arrangement, using only the supplied synthetic text and a new file in that Agent's own workspace. The Agent acknowledged it, created the file, replied with its path and hash, and moved the task to In Review. The exact file was independently read back from the known Agent workspace: 463 bytes; three stages of 2 + 16 + 2 minutes; required marker present; reported and independently computed SHA-256 match:

`bec0a968261dfbed1c01aa635597afd3b1b9df473c1421812bb6d0c0d10d2375`

This verifies local execution, tangible output and a delivered reply through Raft. It does not verify Tormie-to-Raft dispatch, mobile execution or that the person completed the reading session. The initial task title included nearly the entire input, and the result reply and task conversation were separate surfaces: Tormie should keep one concise title and link the outcome directly to the source card.

The user selected the desktop Raft App. However, both local registrations resolved to the same 1.21.0 iPhoneOS compatibility payload; native window launch/control did not succeed. The exercise therefore establishes desktop Web + local Computer behavior, not native Raft window acceptance. The Computer reported 1.0.67. Installed artifact metadata inspection did not establish binary/source correspondence.

## Implemented in this Tormie prototype

- Bounded discovery of Pi, Codex and Claude Code from explicit overrides, absolute PATH entries, known local locations and a bounded NVM inventory. Only `--version` is invoked with a reviewed environment, timeout and output limit. No sessions, account files, raw diagnostics, historical notes or model prompts are read by this inventory.
- Local installation cards in Add Agent and Agents. Public projections omit installation paths and raw diagnostics. Finding Codex or Claude does not activate it or import its configuration.
- Agent contact cards with purpose, workspace/reception scope and truthful readiness. Last-success evidence belongs to the exact current profile revision. A later failure or disconnected host takes precedence over historical success.
- The existing Pi execution path remains usable. Existing frozen record/profile snapshots, source protection, scoped Pi tools and verified artifacts remain in place.

Codex and Claude are discovered, not yet executable inside Tormie. Their protocols need dedicated adapters. Mac packaging still requires Pi. Account sync currently handles original records; local Agent execution/results are not yet a cross-device dispatch service.

## Proposed remote path

Reuse the current account-owned Agent/space service. Bind an Agent revision to a registered host, and send the exact card version plus explicit scope to an owner-bound durable queue. The Mac claims a run with a lease, checks the binding, runs the selected Harness and uploads typed progress and an outcome receipt. The phone sees “Waiting for your Mac” when it sleeps and cancels unsent work explicitly. Lost acknowledgements reuse run identity; uncertain tool effects are never automatically repeated. A local file is a reference until explicit upload authorizes an attachment.

This is a proposal. No new listening port, public tunnel, mobile remote-control endpoint, credential import or background service was enabled in this change.

## Experiments with useful surprise

| Priority | Moment | Observable acceptance |
| --- | --- | --- |
| Now | “Your Pi is already here.” | Real discovery with missing/unknown/failure states; no duplicate login or hidden model call. |
| Now | A name becomes a useful collaborator | Card shows purpose, chosen folder and exact trial result; no unearned green Connected label. |
| Next | A thought becomes a real file | One explicit card invitation creates a verified file with an address and source version; failed or partial work remains honest. |
| Next | Repeat what worked | After success, explicitly save editable instructions or a tag rule; never infer standing authority from one task. |
| Next | Resume on the phone | Choose the same Agent identity; sleeping Mac and queued work are visible; duplicate delivery produces one run. |
| Later | The folder explains itself | Chosen folder reveals branch/dirty state quietly; existing-folder and isolated-worktree choices never alter unrelated work. |
| Later | Let two Agents offer different help | Explicitly invite one more Agent on the same source; independent labeled threads, bounded summaries, no automatic multi-Agent chorus. |
| Later | One honest decision to make | Re-entry prioritizes a real pending approval or latest useful result, not an activity dashboard. |

## Verification

Synthetic unit/HTTP tests cover discovery precedence, missing/invalid executable, shim invocation, bounded NVM, timeout, output limits, environment sanitization, revision-scoped readiness, account isolation, exact source protection and existing Pi execution. Completed checks:

- `node --test apps/macos-prototype/tests/*.test.mjs`: 40 passed, 0 failed.
- `npm run check`: passed after the final changes.
- `npm test`: 471 passed, 1 skipped, 0 failed (472 total). The changed prototype has its own separate suite above.
- An independent integration review found active earlier-revision work being hidden and pause/resume unnecessarily discarding setup evidence. Both were corrected; unit/HTTP regressions passed. Connection/inventory publication was also made coherent after the new HTTP assertion exposed an early ready state.
- The updated AppKit/WKWebView bundle was repackaged, ad-hoc signed and launched on this Mac. Actual Pi 0.87.1, Codex 0.161.0 and Claude Code 2.1.283 installations appeared; Pi creation opened the real setup form; current Agent evidence displayed the existing successful reply. Synthetic-only screenshots were saved outside Git. Swift source was unchanged, so this was a packaged App runtime check, not a new native compilation or distribution build.
- Existing settings and account cache were retained. The temporary synthetic-note startup filter was removed from the bundle configuration after screenshot verification.

No public deployment, Tormie-to-Raft dispatch, newly executed Tormie Codex/Claude adapter, mobile remote-control test or iOS release is implied.
