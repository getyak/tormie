# Tormie space implementation plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> Execution: inline with a fresh final read-only reviewer.

**Goal:** Move app settings into the menu and implement Tormie's editable agent space with honest runtime state.
**Architecture:** Add small SQLite-backed space/task modules alongside the existing store/run service. Native uses typed models, version-checked editors, account-scoped cache and independent navigation. Keep prompt/data/authorization layers separate.
**Tech Stack:** Existing Node SQLite HTTP service and SwiftUI iOS 26+.
**Spec:** docs/superpowers/specs/2026-10-31-tormie-space-design.md

## Review focus

Cross-account IDs and async completion, immutable source version ownership, token scope escalation, bounded context and run-version snapshots, lost write acknowledgements/conflict recovery, scheduled task enable/pause/cancel races, DST and missed-time coalescing, fake connected/activity states, narrow/large-type native layouts and keyboard-safe editors.

- [x] Add tests before service implementation: space validation/versioning/ownership, bounded preference compilation and explicit token scope, link/skill limits, memory source invalidation.
- [x] Implement shared agent-space/task storage, session-gated writes and scoped reads; add API capability/runtime metadata without credentials.
- [x] Implement paused-by-default scheduled Tormie text runs with time-zone recurrence, idempotent occurrence claims, no backlog and real status.
- [x] Add native space models/cache/client/editor and route top Tormie into its space; move app settings exclusively to the menu.
- [x] Render and inspect actual Overview/Connections/Activity, edits, conflict/error and empty states using synthetic data.
- [x] Run Node/native suites, simulator build and source/document checks; obtain final review, correct material findings and deliver screenshots/evidence.

## Implementation choices

Links are owner-entered HTTPS destinations, not automatic integrations. Skills are explicitly described as instruction-only. New schedules remain paused unless the user enables them in the product. This implements product capability; it does not create a Codex automation or enable a real user task during development.

## Owner continuation

Add `server/agents.mjs` as the common ownership/configuration/conversation interface. Route every RunService insertion through it, namespace all spaces/tasks by agent, retain backward-compatible Tormie aliases, and add agent registry/create/switch in the native space. Verify different-agent conversation/context isolation in addition to different-account isolation.

## Final execution record

249 Node tests, 293 native checks and three fixture helper tests passed. Native simulator build passed. Independent review findings and the delayed-commit regression were fixed with failing-then-passing synthetic cases. No review findings were deferred. Typed Soul save, agent creation/switch, sourced Memory display and simulated task run/enable/pause were observed in the actual native views against the real local module. The Mac then locked and UI actions stopped. After the owner manually unlocked it, the left-menu App settings route, return to Records and top-title Agent space route were all observed and fresh screenshots captured.

Implementation choices retained: instruction-only Skills, server-owned provider adapter, no arbitrary external tools, paused task creation, explicit space/source/result token scopes, and isolated per-agent conversations. These match the current bounded runtime. A richer native multi-agent chat workspace and external/executable skill adapters remain later work.
