# iOS Settings Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement in this session, followed by independent whole-branch review.

**Goal:** Deliver the approved settings hierarchy with clear scope, complete existing destinations and deliberate recovery states.

**Architecture:** Extract the monolithic LiveSettings form into focused native home, account and detail views. Reuse the shared connection, capability, privacy, capture and device executors; do not alter permission semantics.

**Tech Stack:** SwiftUI, existing WorkspaceStore/ServiceClient, XCTest and the registered native test harness.

**Spec:** [Approved design](../specs/2026-11-15-ios-settings-design.md).

## Global Constraints

- English-first UI; original records and queued choices are preserved.
- No new processing, model, automatic-tool or account authority.
- Authentication epoch retires navigation and account-local UI state.
- Build/test artifacts use the registered external artifact; shared Simulator ownership is respected.

## Review Focus

- Missing service flags retain supported legacy connections without exposing unsupported routes.
- Same-account re-login retires password, consent and Agent selection state.
- Back navigation and Done dismiss the intended level; opening the guide returns to the conversation.
- Voice/capture permissions, pending work and missing status are described accurately.
- Large text and narrow screens keep every destination and action reachable.

### Task 1: Native settings and canonical destinations

- [ ] Extract home/account/detail views, preserving existing account action guards.
- [ ] Add AI scope and canonical processing navigation; reuse owned Agent picker and exact setup review.
- [ ] Group capture, device/Watch/sync and help controls; explicitly name custom MCP.
- [ ] Update all source manifests and affected navigation tests.
- [ ] Run native build and relevant logic checks, then commit the implementation.

### Task 2: Acceptance and delivery

- [ ] Add meaningful UI navigation, scope, no-side-effect and accessibility coverage.
- [ ] Run the scoped synthetic native UI suite and inspect its screenshots.
- [ ] Run an independent whole-branch review; fix confirmed consequential findings.
- [ ] Create the GET-575 PR, complete applicable CI, merge when gates pass and read back Linear state after acceptance.

## Execution ledger

- Setup: isolated worktree from latest origin/main `1a8b9ef`; GET-575 created through the existing authenticated Linear MCP fallback after the bundled connector failed startup. Connect Apps is already merged.
