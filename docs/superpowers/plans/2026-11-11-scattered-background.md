# Scattered Record Background Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. The owner selected the visual study and explicitly requested implementation in this chat.

**Goal:** Replace blank background sheets with visible multilingual record cards that follow the foreground story and respond quickly.

**Architecture:** Render five decorative DOM cards at the viewport edges. Pure numeric tracks share the foreground's scroll time and exact synthetic examples. Keep the WebGL companion, static waveforms/video posters, and the existing visibility, pause and lifecycle boundaries.

**Tech Stack:** Existing JavaScript modules, CSS, Three.js companion, Vite and Playwright. No dependencies or account operations.

**Spec:** The owner-selected “散落的记录” study, refined after the owner found the first implementation too faint, disconnected and slow. Share scroll progress with the foreground; use 18–82% opacity depending on chapter emphasis, 1.55–1.95 second idle updates, 160/240 ms exit/entrance, and 560svh main-film height. Pin the featured exact original or matching photograph while other cards update.

## Global Constraints

- All examples are authored synthetic content; reuse only the already public generated Kyoto imagery.
- Support text, voice, photograph, video poster and place cards, with correct language/direction metadata.
- Preserve the foreground story and paper companion.
- No audio/video playback, device location request, private records, network APIs or new packages.
- Pause when offscreen, hidden or suspended. Dispose pending work on teardown. Respect the website's existing motion control and reduced-motion static layout.

## Review Focus

- Narrow phones: cards stay at the edges without causing document overflow or obscuring foreground content.
- Pausing/restarting: a pending transition cannot mutate a disposed or duplicated background.
- WebGL unavailable: decorative records still render with the readable foreground.
- Hidden/offscreen: no replacement, drift, or catch-up burst while the background is inactive.
- Multilingual content: Arabic direction and Japanese/Chinese wrapping stay local to each card.

### Task 1: Replace the blank paper field

**Files:** Add `apps/website/src/memory-field.js` and `memory-field.css`; modify `film-world.js` and `style.css` in that directory.

- [x] Render the five content types with authored multilingual examples and public photo posters.
- [x] Add edge positions, lightweight surfaces, center masking, static waveforms and gentle drift.
- [x] Replace one unfocused card at a time with short transitions; cancel work while inactive and on disposal.
- [x] Remove the blank-sheet meshes, retain the companion, and retain DOM records if WebGL creation fails.

### Task 2: Verify and document

**Files:** Update `apps/website/README.md`.

- [x] Run source checks, repository tests, website tests and production build.
- [x] Inspect desktop and phone screenshots; verify a real timed replacement and unchanged foreground progress.
- [x] Verify offscreen/hidden pause, motion control, reduced motion, restart and WebGL-disabled fallback.
- [x] Run the existing forward/reverse scroll acceptance and record executed results.

Actual results are recorded in [the delivery note](../../website-scattered-background-2026-11-11.md).

### Refinement after visual review

- [x] Add `memory-motion.mjs` with pure continuous, reversible scroll tracks and meaningful tests.
- [x] Forward the main story's progress in both WebGL and DOM fallback paths.
- [x] Bind featured text to exact synthetic source versions and featured photos to the foreground prints.
- [x] Increase contrast, shorten idle transitions, pin the focus, and reduce main-story scroll travel by about 36%.
