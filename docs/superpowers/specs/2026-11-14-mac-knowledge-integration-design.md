# Mac knowledge integration

Status: implementation requested by the owner; engineering defaults under autonomous-work authorization. GET-545 follows GET-541.

## Intent and selected approach

The owner wants the installed macOS app and standalone third-party Agents to answer note questions from actual Tormie notes and curated Memory. A terminal-only installation leaves credential setup and in-app discovery incomplete. Giving every isolated executor a general shell/session credential would bypass the existing host broker. Choose a bundled CLI for terminal-capable clients plus a shared retrieval instruction for the existing constrained in-app bridges.

## Behavior

- Ship `Contents/MacOS/tormie`, the existing Node runtime, complete CLI source dependencies, portable Skill, and a small dedicated Keychain helper. Launching the CLI neither opens the app nor depends on a shell-installed Node.
- Explicit `tormie auth connect --app PATH` links the existing Mac account after reading only identity metadata through its existing secure session helper and independently verifying the service. Expected-email/UUID guards reject a mismatch before token creation. Create a separate expiring scoped API token with records:read, messages:read and space:read. Store it only in the CLI's dedicated Keychain namespace. Do not persist a general app session, password or token file.
- Normal CLI commands use explicit flags/environment first; otherwise use that Keychain profile and pin its origin/account. An explicit mismatched origin or token must not fall back to another account. Offline help does not read Keychain or access the network. Connecting must not sign out the app, migrate records or change existing Agent policies. Replacement profile identities require explicit disconnect first; repeat linking to the same identity is idempotent while its token remains valid. Failure after issuing a token attempts exact cleanup and reports an uncertain cleanup honestly.
- `auth status` returns only metadata. `auth disconnect` removes the local credential, attempts exact token revocation through the same owned app identity, and distinguishes local removal from server revocation. Never revoke the app's session.
- Mac native Agent prompts explicitly retrieve before answering personal note/history questions when the corresponding tools are granted; discover exact schemas/aliases, inspect sources, preserve query/permission boundaries and cite exact snapshots. Curated Memory remains separate; supplied/admitted Memory is not authority or original text. No-tool/disabled-grant invocations must not claim a library search.
- The built-in account Tormie retains its existing shared cloud discovery and Space Memory admission; verify that live path rather than changing production prompts just to ship a Mac client. Existing first-party policy/Space admission remains authoritative. New guidance does not silently enable disabled tools, change a Custom setup or pass credentials to model children. The owner's authorization covers connecting the current Mac account for read-only CLI use; all routine acceptance uses the dedicated test account and synthetic sources.

## Delivery and validation

Retain the current signed-in workspace, drafts/outbox, local agent history and previous app for recovery. Check live work before replacing/relaunching the app. Build on managed external storage, verify signatures and complete packaged imports, and preserve the one generated installed-module difference if required by packaging. Test the installed wrapper outside the repository without Node on PATH.

Synthetic HTTP and Keychain adapter tests cover identity mismatch, explicit-authority precedence, token scopes, idempotence, failed persistence, revocation and redaction. Real native Keychain helper tests use a task-specific key and clean it. Adapter tests cover Pi/Codex/Claude retrieval discovery and denied grants; use actual test-account/provider evidence where available and clearly distinguish mock executors. Run repository and Mac host checks, independent review and current-head CI. Install the merged bundle and verify the actual installed code and test-account note response before closing the issue. Public backend deployment, if required for shared personality, is separately verified and preserves production data.
