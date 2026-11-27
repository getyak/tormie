# Tormie Harness Rebuild Implementation Plan

**Goal** — Rebuild AI execution and context admission around explicit evidence, scoped tool discovery, durable runs and measurable outcomes.

**Base** — ff02e21e. Reuse the existing Tormie account, conversations, permission, approval and receipt services. Keep the existing execution path available for comparison and fallback.

| Module | Design and implementation contract | Acceptance |
| --- | --- | --- |
| 1. Links and context | Keep saved links passive. Discover only selected labels and opaque IDs through model tools. Expand a selected ID into its exact URL on the server and use the existing reviewed web fetch. Maintain separate model instruction, user intent and evidence inputs. | No URL or fetch at discovery, exact review, bounded reply, bad/foreign/stale IDs rejected, no dispatch after revocation. |
| 2. Tool namespaces and skills | Add scope-filtered namespace loading while preserving search_tools, existing aliases and per-connection identity. Let the runtime attach only the selected schemas. | Existing tool flows and grants pass. Correct scope, namespace, argument schema, cache invalidation and no side effects at discovery. Compare schema bytes and rounds. |
| 3. DSH runtime | Pin a supported SDK composition. Validate an isolated process with a synthetic provider and selected read tools. Use a per-attempt lease and preserve Tormie approval and receipt ownership. | Process, tool and provider boundaries are demonstrated end to end, including shutdown, egress and rejection of late results. |
| 4. Session and delivery | Keep the primary conversation ID, exact card anchors and distinct author attribution. Add explicit card-to-Main references and return durable execution results to the origin. | Reopen, concurrent sends, switch responder, reference revocation, cancellation and reconnect. |
| 5. Evidence, follow-ups and artifacts | Produce structured, cited findings over notes, conversations and transcripts. Users save follow-ups and private drafts. Reuse the reviewed Gmail path. | Verify missing, conflicting and revised evidence. No duplicate effects, cite exact versions, confirm actual outcomes. |
| 6. Memory and skills | Save reviewable candidates and versioned methods only within approved scope. Make corrections invalidate future recall. | Distinguish historical and current state, verify wrong-identity and stale evidence rejection, enforce current skills and grants. |
| 7. Scheduling and delivery | Extend the existing occurrence service to operate on explicit sources and bounded changes. Add quiet delivery and user controls. | Every due or changed occurrence runs at most once. No model dispatch after pause or revocation. |
| 8. Eval and release gates | Reuse synthetic state and scripted provider fixtures for CI. Compare the legacy loop with DSH under matched tool and model budgets. | Verified checks, actual runtime receipts, independent review and clear distinction between synthetic and live evidence. |

**Local evidence** — Test outputs and task artifacts are isolated on DataSSD. Real account archives and private note content are excluded from fixtures, model comparison and diagnostics.

**Rollout scope** — Worktree implementation and verification. Individual new execution paths are guarded until their integration and regression gates pass.

## Worktree checkpoints

- Links and namespaces are implemented. The selected-link flow sends IDs and labels as tool results, waits for review of the resolved URL, and stops if the grant is withdrawn. TORMIE_TOOL_NAMESPACES_ENABLED=1 enables the new loader without widening the baseline tool schema.
- The offline macOS DSH probe exercises a published runtime, a loopback-only synthetic provider and a single read-only MCP tool. This verifies SDK transport and tool continuation. A live Tormie inference route still requires the runtime bridge and deployment isolation.
- Shared card routing uses an additive card preference, preserving exact anchors, explicit branches and legacy Agent-specific routing.
