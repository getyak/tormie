# Card-session integration

Source integration of `codex/card-session-design-20261111` at `326aa64` into the consolidated tree based on `6c1c5a9`. The card branch's real feature base is `530eefd`; the earlier main import used a different squash ancestry. This merge retains both parents and applies the genuine card delta without copying older iOS, website, Gmail or host implementations over current work.

## Combined behavior

- Exact-version cards establish an account discussion only on explicit human Send. Brief feedback uses its hidden source-bound context. Existing primary and legacy conversation IDs, originals, receipts and local sessions remain readable.
- Revisioned context edits, source/conversation exclusions, saved instruction settings, current eligible Memory and inherited evidence govern subsequent compilation, approval, tool handoff and publication. Historical user-visible messages remain unchanged when their evidence becomes ineligible for future model use.
- Granted bounded conversation list/search/read tools are shared across HTTP, MCP, CLI and the existing local Pi history adapter. Local and account histories keep distinct ownership and storage.
- The shared daily conversation retains responder switching, device-local responder restoration, immutable author identity, remote Agent settings and note grounding. Per-card and topic discussions retain their independently owned source context and drafts. A different fixed-context responder opens a separately reviewed discussion, rather than rebinding existing history.
- Mac retains the existing quiet Notes/Tags rail, Agent shortcuts, More menu, feed title/filter and footer. More opens the new Conversations directory and assistant administration. Web retains the shared card discussions and conversation inspector. Tags keep their quiet counts and hierarchy.
- Gmail's complete-message confirmations, independent account grants, delegation, web research, rich card search/read budgets and the local Codex MCP bridge remain in place. Card context/evidence validation composes with those current routes.

## Integration repairs

The remote-chat route creates runs outside the cloud runner. It now freezes and checks the same context revision, attaches mandatory selected card sources, filters inherited history through current evidence eligibility, retains explicit reply targets and rechecks dependencies before claim, tool handoff and reply publication. A Memory correction also withdraws inherited remote evidence. `waiting_for_agent` remains active work in conversation projections.

Canonical conversation tools bypass external connection review discovery. The ordinary-message quote, preserved source-layer retries and older-service capability negotiation remain exact. The grounding gate includes validated record dependencies from conversation retrieval without expanding them into uninspected source text; a metadata-only history result cannot claim the external-operation exception.

Mac runtime resets retain earlier sessions and messages while limiting the next CLI invocation to its reviewed runtime generation. Exact-snapshot read proof uses the same immutable snapshot bytes across direct/card execution paths. The history contract retains its Git symlink representation.

## Verification scope

All tests use disposable synthetic accounts, originals and subprocesses. New regressions reproduced rejected-context admission, missing remote card anchors, excluded-history leakage, stale remote publication and lost explicit reply targets before the repairs. A further regression checks correction of source-free inherited Memory. Existing source/permission assertions and test timeouts were retained.

The controller runs complete repository, browser and native acceptance on the final composed tree. This integration performs focused service/host checks and repository syntax/resource validation; it does not deploy a shared service, replace an installed app, use private account data, publish a tag or claim physical-device acceptance. Historical card-branch verification remains in `card-sessions-2026-11-12.md` and does not substitute for verification of this combined tree.

Focused service verification passed all 235 cases, including context editing, HTTP routing, history tools, cross-conversation MCP integration, remote continuity, Gmail, delegation, grounding, rich card reads and run/tool recovery. The final remote fence follow-up passed all 16 cases. Repository syntax/resource validation passed.

The final selected host run had 145 cases: 141 passed, three failed and one was cancelled by its test timeout. Two assertions expose the eight-name Codex bridge allowlist present in the exact integration base; the parent consolidation already has its separate ten-name repair. A synthetic local version probe exceeded its unchanged five-second limit, and the remote-chat HTTP case exceeded its unchanged 45-second limit. That same HTTP case passed in the earlier card repair run. The exact-snapshot read proof regression also passed separately after its integration repair. These passing rechecks do not turn the recorded 145-case run into a passing run. The host load average at the end was 366.27/186.15/98.77; this is execution context, not a conclusion about each failure's cause.
