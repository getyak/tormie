# Mobile Local Agents Implementation Plan

**Goal:** Continue conversations with the Mac's local Agents on iPhone, with honest presence and a swipeable selector.

**Architecture:** Reuse shared messages/runs and outbound host sessions. A focused remote-chat ledger owns admission, leases, results and recovery. Existing local conversations remain local.

**Stack:** Node/SQLite, existing Mac helper, SwiftUI. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-12-mobile-local-agents-design.md`

## Constraints and review focus

Account/session ownership; bounded explicit source text; no inherited remote tools; durable receipt/lease identity; honest stale/offline state; per-Agent draft preservation. Whole-chat horizontal gestures retain their existing behavior.

## Tasks

- [x] Add `server/remote-agent-chat.mjs`, integrating Agent identity/conversation resolution and existing messages/runs HTTP paths. Cover two-account isolation, duplicate receipts/results, stale revision, offline admission, stop, deadlines and restart using synthetic service tests.
- [x] Extend `apps/macos-prototype/agent-host.mjs` to advertise Pi/Codex/Claude and consume remote chats through the existing account-bound outbound loop. `server.mjs` admits conversation-only frozen profiles and bounded history. Test readiness, no inherited tools, account changes and receipt replay.
- [x] Extend native `AgentIdentity`, conversation directory refresh and send policy; add a horizontal selector to the existing chat surface and gray offline contacts in the picker. Preserve UUID-based drafts and selection. Run native tests, build and inspect the real simulator where the shared QA lock permits.
- [x] Run repository checks, service/Mac/native tests and an independent code review. Prepare a preservation-safe resident overlay and local Mac bundle, verify runtime identity and synthetic round trips before claiming cross-device delivery. Record exact delivery boundaries.
