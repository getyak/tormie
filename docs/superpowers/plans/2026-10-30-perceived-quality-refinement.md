# Perceived Quality Refinement Plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> **For agentic workers:** Use subagent-driven-development. The owner has authorized continued implementation and independent per-point reviews; do not request another approval for reversible UI work.

**Goal:** Refine the five identified Web flows and verify them through independent, evidence-based per-area reviews.

**Architecture:** Retain the existing live API/outbox and browser-local demo boundaries. Add a shared presentation-only motion layer, scoped auth/demo/material styles and local recovery components. Integrate only at explicit UI state changes.

**Tech Stack:** Existing browser JavaScript, CSS, Web Animations API, Node tests and Playwright. No new framework or dependency.

**Spec:** `docs/research/2026-10-30-perceived-quality-review.md`.

## Global constraints

- English-first product copy; Tormie identity; preserve original/derived/proposal/Memory distinctions.
- No hidden model dispatch, fake persistence, fake microphone or live Memory capability.
- One clear demo identity remains visible; active simulations remain locally honest.
- Preserve dirty foundation work and current branch; no staging, commit or deployment.
- No owner-private screenshots/logs, credentials, remote-provider or native changes.
- Reading remains quiet; motion is finite, interruptible, reduced-motion aware, and never delays input/persistence.

## Review focus

- Closing/reopening during animation cannot close a newer surface or lose drafts/focus.
- Failed local or account saving retains the original and never reports a saved character state.
- Short windows keep scope and the primary action visible together.
- Demo scope remains clear after removing repeated labels and default simulated failures.
- Exact-version source/correction behavior survives Memory and conversation transitions.

## Work

- [x] Auth agent: usable primary sign-in, availability-driven alternatives and recoverable inline feedback.
- [x] Demo agent: single honest marker, calmer record/media states, recoverable capture and source-led Memory presentation.
- [x] Motion agent: shared finite interruption-safe transition API, source-anchored dialogs, functional depth and bounded character feedback.
- [x] Root: integrate live local feedback/retry, motion hooks, styles and static/SW packaging; update affected test entrance expectations.
- [x] Independently review Login, Demo, Timeline, Capture and Memory with five different non-author reviewers; implement/recheck concrete findings against the requested target.
- [x] Run required checks, inspect final synthetic artifacts, refresh local preview, and record scores with their actual scope and remaining gates.
