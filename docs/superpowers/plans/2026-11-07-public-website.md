# Tormie Public Website Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans or bounded parallel implementation with non-overlapping ownership, then independent whole-site review.

**Goal:** Publish Tormie's official 3D product website and TestFlight application flow on its Cloudflare domain.
**Architecture:** Isolated Vite assets plus a Cloudflare Worker and separate D1 application database. Three.js is a progressive visual layer over semantic HTML.
**Tech Stack:** Vite 8.3.6, Three.js 0.187.0, GSAP 3.15.1, Wrangler 4.158.0; native HTML/CSS.
**Spec:** [Design](../specs/2026-11-07-public-website-design.md).

## Global Constraints

English-first; owner confirms TestFlight stage. No invented public distribution URL, testimonials, security guarantees or real private content. Demo is synthetic/local. Preserve application runtime and unrelated Cloudflare DNS/email services. No paid infrastructure or template purchase. Secrets/account-specific operational state remain outside Git.

## Review Focus

WebGL unavailable; mobile GPU load; reduced motion and keyboard operation; API failure/duplicate/abuse; existing hostname conflicts and TLS propagation.

### Task 1: Website and spatial brand scene

- [x] Create `apps/website/package.json`, Vite entry, semantic `index.html`, `src/main.js`, `src/style.css`, and `src/scene.js`.
- [x] `initScene(container, {reducedMotion})` returns `{setProgress(number), setMode(string), setPaused(boolean), dispose()}`; emit a usable static scene if WebGL fails.
- [x] Implement operable local synthetic source/interpretation demo and the `/api/early-access` form contract `{email,consent:true,website:''}`.
- [x] Verify desktop/mobile layout, keyboard interactions, no overflow, static/reduced-motion/offscreen pause and successful build.

### Task 2: Separate early-access endpoint

- [x] Create `worker/index.mjs`, `migrations/0001_early_access.sql`, and `tests/worker.test.mjs`.
- [x] Write failing tests for valid consent, duplicate acknowledgement, invalid email, cross-origin/non-JSON/oversized body, bot field and throttling.
- [x] Export default Worker with `fetch(request,env)`; serve assets via `env.ASSETS`, bind database as `env.WAITLIST_DB`; `/api/early-access` POST returns `{ok:true}` only after durable prepared-query write. No GET listing route.
- [x] Pass focused tests and local durable D1 integration. Preserve original app and avoid outbound messaging/model calls.

### Task 3: Cloudflare launch and review

- [x] Inspect authenticated account, domain DNS/routes/certificates and existing deployments; select free website-only resources and keep private credentials out of source/logs.
- [x] Build, inspect real desktop/mobile screenshots and fix observed issues. Run project checks and relevant browser/worker tests.
- [x] Independently review source/product claims/security and resolve findings.
- [x] Commit and push only website/docs.
- [x] Deploy exact built source, connect root/www only after checking conflicts, verify HTTPS/redirect/assets and one synthetic application with cleanup.
- [x] Record release evidence and clear remaining acceptance limits; link the live website.
