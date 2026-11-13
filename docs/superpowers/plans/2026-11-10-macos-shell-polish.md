# macOS Shell Polish Implementation Plan

> For agentic workers: execute with superpowers:executing-plans; this small presentation change is implemented serially in the existing isolated worktree.

**Goal:** Improve typography, footer reachability and paper-surface hierarchy in the installed Mac preview.
**Architecture:** Preserve the existing native host and capture editor. Change sidebar markup, account-row presentation and the owning Mac refinement stylesheet.
**Tech Stack:** Existing HTML, CSS, native ES modules and Playwright; no dependencies.
**Spec:** docs/superpowers/specs/2026-11-10-macos-shell-polish.md

## Constraints and review focus

Preserve original words, drafts, source versions, account ownership and real status. Long lists/account names must not displace settings;380×280 capture and narrow drawer must remain usable. Keyboard focus and visible interactive states must survive reduced outlines. Browser plugin is not available; use the existing Playwright fixtures and synthetic screenshots.

## Tasks

- [x] Reproduce footer clipping with a synthetic long Agent list and short viewport in both browser engines; capture the before state.
- [x] Change sidebar to an independently scrolling body plus reserved footer, remove decoration, clarify icons and typography; validate actual reachability and settings/drawer interactions.
- [x] Refine paper surfaces, spacing and discreet controls. Inspect wide/short/narrow screenshots and recheck retained writing/scroll/menu behavior with the existing Mac suite.
- [x] Sign and update the existing local app with its original runtime/native secure helper and data location retained; verify restored identity and synchronization without reading live note text. Record checks and update the existing PR.
