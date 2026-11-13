# Card Workspace Implementation Plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> **For agentic workers:** Use subagent-driven-development. The owner supplied and authorized the new direction; preserve prior work and execute without another taste gate.

**Goal:** Deliver the flomo-inspired top-capture/card-feed workspace with Tormie's own artistic language and actual existing actions.

**Architecture:** Reparent mounted UI nodes through a presentation controller, retain API/outbox and source/version logic, and render note cards with one action menu.

**Tech Stack:** Existing JavaScript/CSS, native popover, Node tests and Playwright; no dependencies.

**Spec:** `docs/research/2026-10-30-card-workspace.md`.

## Constraints and review focus

- User's card direction overrides earlier open-stream/bottom-dock defaults.
- No private screenshot text/statistics copied. Synthetic verification only.
- Preserve mounted drafts, media, scope choices, exact references and persistent conversation.
- Every menu/nav/search control completes a real existing action; no fake feature/stats.
- Validate desktop, tablet, 280/320px short windows, actual split width, keyboard focus, reduced motion, overlay bounds and Save/scope visibility.
- Keep prior dirty foundation and branch; no staging, commit, remote deployment or native changes.

## Tasks

- [x] Implement frame/sidebar/feed header, persistent search and anchored card actions, with actual navigation and controller disposal.
- [x] Implement defined top capture card, stable tools, retained privacy scope and constrained media/draft area.
- [x] Integrate card rendering, timestamp header and callbacks; adapt old tests to the new visible entrances and expectations.
- [x] Run required full checks plus relevant WebKit, inspect fresh synthetic screenshots and obtain independent design/interaction review.
- [x] Update design source of truth, evidence and local preview, stating actual verification and remaining limits.
