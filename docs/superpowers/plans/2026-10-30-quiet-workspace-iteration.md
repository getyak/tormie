# Quiet Workspace Iteration Plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> **For agentic workers:** Use superpowers:subagent-driven-development. The owner explicitly requested continued autonomous iteration; do not pause for another design approval.

**Goal:** Remove repeated default interface layers while preserving deliberate, discoverable access to record, capture and conversation actions.

**Architecture:** Keep the existing live workspace DOM and persistence. A presentation controller handles deliberate search and disclosure; the composer module derives compact/expanded state; the root integrates record and source entry paths.

**Tech Stack:** Existing JavaScript, CSS, Node tests and Playwright; no dependencies.

**Spec:** `docs/research/2026-10-30-quiet-workspace-iteration.md`.

## Global Constraints

- English-first live Web only; Tormie identity and existing character assets.
- Preserve prior uncommitted work and current branch. No commit, push or deployment.
- Preserve raw originals, exact source versions and full unsent quote payloads.
- Opening, viewing and referencing never send automatically.
- AI preference is visible whenever typed content can be saved; media-only capture never implies model permission.
- Synthetic screenshots and checks only; no private records or real provider calls.

## Review Focus

- Every removed default control has a real click/touch/keyboard route.
- Closing search cannot leave a hidden active filter.
- Native disclosure controls do not trap or lose focus on resize.
- Collapsing composers preserves drafts/media and cannot hide a live AI preference or failure.
- Short-height and normal phone layouts retain usable Save/Send and visible input focus.

## Tasks

- [x] Compare populated A/B visual concepts and inspect their meaningful action states; select a direction based on the owner's noise correction.
- [x] Navigation agent: implement `mountQuietWorkspace({root, clearSearch})`, quiet navigation CSS and browser interaction tests. Root owns shell/layout integration.
- [x] Composer agent: refine the existing composer module/CSS and checks for idle compactness, active feedback scope, recording/media/busy/disposal behavior.
- [x] Root: integrate quiet header/search/global alerts, reduce per-record actions to an original-inspection entrance, keep reference intent in the inspector, and update tests to use the real new entrances.
- [x] Verify functional checks, inspect before/final desktop and phone, obtain independent review and address concrete findings. Record separate implementation/test/deployment limits.

## Ownership

Navigation owns only new `workspace-quiet.mjs`, `workspace-quiet.css`, and `quiet-workspace.test.cjs`. Composer owns existing `workspace-composer.mjs`, `workspace-composer.css`, and composer tests. Root owns `workspace.mjs`, `workspace-layout.mjs`, static/SW packaging, shared fixture helpers, remaining integration tests and documents.
