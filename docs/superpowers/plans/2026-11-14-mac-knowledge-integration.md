# Mac knowledge integration implementation plan

> **For agentic workers:** Use superpowers:executing-plans in this session, then independent whole-branch review.

**Goal:** Make installed Mac and terminal-capable Agents retrieve actual Tormie knowledge safely.

**Architecture:** Reuse the existing card APIs/broker and Space Memory admission. Add a separate read-only Keychain CLI profile and ship a self-contained app CLI wrapper.

**Tech Stack:** Existing Node22 ESM/Zod, Swift Security helper and AppKit host. No new dependencies.

**Spec:** [Design](../specs/2026-11-14-mac-knowledge-integration-design.md).

## Constraints

- Credentials remain in secure IPC/Keychain, never argv, source, logs or model input.
- Preserve existing account/tool grants, data and in-flight work.
- Help stays offline; explicit authority never silently changes realm.
- All acceptance sources are synthetic and account ownership is verified first.

## Review focus

- Keychain profile fallback must not redirect explicit credentials/origins.
- New tokens need exact owner checks and cleanup on persistence failures.
- Bundled imports/wrapper must work without the source checkout or shell Node.
- Guidance must not claim unavailable tools or treat Memory as raw evidence.
- Updating the app must preserve drafts, pending work and original signed-in identity.

## Task 1: CLI profile

Files: packages/cli/mac-profile.mjs, keychain.mjs, TormieCliVault.swift, index.mjs, knowledge.mjs; integration tests.

- [ ] Add failing tests with real isolated HTTP service and bounded fake vault adapter.
- [ ] Implement read-only connect/status/disconnect, strict precedence and origin/UUID pinning.
- [ ] Exercise native Keychain helper using an isolated service key; keep all tokens out of artifacts.

## Task 2: Retrieval guidance

Files: packages/knowledge/retrieval-guidance.mjs, Mac server/harness/bridge packaging and adapter tests.

- [ ] Test prompts and actual discovered/called aliases under synthetic broker authority.
- [ ] Add shared task-relevant retrieval instructions to granted runtimes only.
- [ ] Verify disabled grants, citations and Memory separation remain intact.

## Task 3: Bundle and installed acceptance

Files: Mac package-cli.mjs/build.sh, installer, README, receipt evidence.

- [ ] Test wrapper outside repository with a restricted PATH and packaged dependencies.
- [ ] Build candidate, preserve previous bundle/data, verify signature and package identity.
- [ ] Run full checks and independent review, create linked PR and pass real CI.
- [ ] Merge, install/relaunch only after quiescence, run dedicated test-account/provider acceptance, close/read back GET-545 and retire task-only resources.

Ruling: the user explicitly asked for current Mac integration and all supported Agent note Q&A; read-only CLI linking is in scope. No general shell or implicit permission expansion is introduced into isolated app Agents.

Ruling: retain the existing built-in Tormie cloud discovery/Space Memory path and verify it live; shared-server prompt changes/deployment are unnecessary for this Mac integration.
