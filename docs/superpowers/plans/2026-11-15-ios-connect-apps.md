# iOS Connect Apps Implementation Plan

> Execution: implement in this session, then independently review the completed branch. The owner confirmed scope and authorized autonomous implementation.

**Goal:** Make third-party and custom MCP connections discoverable and manageable in the native iPhone app.

**Architecture:** Reuse account connections, the service preset catalog and existing secure connection forms. Keep Agent grants in the established capability review flow; no new broker or server API.

**Tech stack:** SwiftUI / Observation / async-await, existing ServiceClient and Nango-backed service.

**Spec:** `docs/superpowers/specs/2026-11-15-ios-connect-apps-design.md`

## Constraints and review focus

- iOS 26.0 minimum; English product copy; no new dependency or system permissions.
- Counts and preset identity use verified service metadata; custom lookalikes remain separate.
- Failed catalog reads retain useful connection state and expose retry.
- Account retirement and newer mutations fence stale asynchronous responses.
- Foreground authorization checks are bounded/cancellable; no replay of creation or calls.
- Agent selection requires the existing exact version/schema review; connecting never grants tools.

## 1. Catalog and lifecycle behavior

Files: `AgentConnectionsCore.swift`, `AgentConnectionsModel.swift`, new `ConnectAppsCore.swift`, `Tests/ConnectAppsTests.swift`, focused native lifecycle tests, `apps/ios/test.sh`.

- [ ] Add and run a failing custom-URL regression before changing validation.
- [ ] Decode optional `preset_id`; implement pure category/search/verified-count helpers.
- [ ] Cover custom lookalikes, unknown presets, pending/disconnected states and older service decoding.
- [ ] Fence obsolete reload results, expose catalog-read failures and preserve account isolation.
- [ ] Verify with real native wire/lifecycle tests and existing connection/capability regressions.

## 2. Native destination and integration

Files: new `ConnectAppsView.swift`, `AgentConnectionsViews.swift`, `LiveSheets.swift`, `apps/ios/build.sh`, `apps/ios/project.yml`.

- [ ] Add the searchable directory, category filter and connected-app manager/detail.
- [ ] Reuse secure custom/preset forms with a single sheet route.
- [ ] Refresh verified authorization status on foreground return with bounded metadata polling.
- [ ] Add the direct Settings entry and retain the established capability/onboarding routes.
- [ ] Build the actual Simulator app and inspect narrow, large-text, loading/error and real account states.

## 3. Review and delivery

- [ ] Run applicable host/native checks sequentially under the shared device/resource guard.
- [ ] Review independently; fix confirmed P0/P1 and relevant lifecycle defects.
- [ ] Create a PR linked to GET-567, verify current-head applicable CI, merge normally and read back.
- [ ] Update the issue with actual verification and distribution boundaries; complete only after acceptance.
