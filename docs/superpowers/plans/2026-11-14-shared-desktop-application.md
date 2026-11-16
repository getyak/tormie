# Shared Desktop Application Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Render the same account workspace and core interactions in Web and Mac from one maintained controller.

**Architecture:** Persistent shared application, Notes and capture controllers consume narrow account/host ports. Browser cookies/IndexedDB and Mac Keychain/local draft adapters retain ownership. Existing shared panels and explicit Mac-only runtime remain available.

**Tech Stack:** Existing JavaScript ES modules, CSS, Vditor, WorkspaceDrafts/WorkspaceDelivery, Node tests and repository browser tests.

**Spec:** [shared-desktop-application-design.md](../specs/2026-11-14-shared-desktop-application-design.md)

## Global Constraints

- Preserve originals, versioned sources, account ownership, durable obligations and explicit AI permission.
- Reuse existing dependencies and secure host transports.
- Store large artifacts on the registered DataSSD artifact path; use synthetic content only.
- Keep native-only administration accessible without merging private/local histories.

## Review Focus

- A late page or menu from a retired account must not render or mutate the replacement account.
- IME and a newer draft must survive refresh, navigation and uncertain saving.
- Original/media saves and selected Agent messages must have stable independent receipts.
- Older services and Mac-only workspaces must retain usable recovery and administration.
- Every transitive shared asset must load through Web, offline shell and Mac packaging.

## Tasks

### 1. Shared state and continuous reading

- [x] Add failing service-backed tests for append paging, tag/search retirement and source-version preservation.
- [x] Implement common reading state and Notes controller using service record shapes and host request/drafts.
- [x] Add common card actions, versioned inline editor, device pins and related reads; verify tests.

### 2. Persistent capture and explicit dispatch

- [x] Add failing tests for exact drafts, original attachments, save receipts, recipient intents and account replacement.
- [x] Implement one controller using the existing writing editor, media capture and durable delivery.
- [x] Preserve old draft recovery and new-draft ownership; verify tests.

### 3. Shared application and two entries

- [x] Add failing tests that exercise Web and Mac integrations with the same fixture.
- [x] Implement shared shell/navigation and existing account destinations.
- [x] Bind browser and Mac ports, service capability and explicit Mac-local escape/return.
- [x] Verify identical common markup, geometry, behavior and retained local administration.

### 4. Complete resource graph and regression gates

- [x] Centralize the shared asset manifest and consume it from Web/static cache/Mac packaging.
- [x] Verify every transitive resource, reload/recovery and legacy paths.
- [x] Run complete required checks and affected Mac suites serially under resource limits.

### 5. Review and delivery

- [x] Obtain independent code review, fix confirmed critical/important findings and rerun affected checks.
- [x] Commit, create a reviewable PR and associate Linear when the connector is available.
- [ ] Merge only after applicable checks pass; record source acceptance separately from rollout.

Verification and actual release boundaries: [shared desktop delivery](../../shared-desktop-2026-11-14.md).
