# iOS Connect Apps

The owner supplied a Connect Apps reference and explicitly selected third-party services and custom MCP, reusing the existing Nango connection flow. This extends the existing native account library; iPhone system applications are outside this batch.

## Experience

Settings offers **Connect Apps** directly. Connections & Skills and onboarding keep their existing routes into the same account library. The destination uses native search, quiet category chips, recognizable service marks, concise descriptions and a trailing Connect action. A connected-app count opens account connection management. Counts describe verified connections, independently of Agent access.

The directory comes from the authenticated service preset catalog. Local categories organize its existing entries; they never invent provider availability. Unknown presets remain discoverable. A custom connector opens the existing secure HTTPS/authentication form. Service tokens stay in its secure field and are cleared on dismissal. Authorization opens only the existing validated service-owned URL.

Returning to the foreground refreshes actual account state. While an authorization is pending, a bounded, cancellable refresh checks metadata; it never creates another connection or invokes a tool. Connected, authorization-required, unavailable and disconnected states remain distinct. A detail page exposes discovered tools, reconnect and account-wide disconnect. Choosing tools opens the existing explicit Agent selection/review flow.

## Architecture and alternatives

Use the current SwiftUI app, ServiceClient, AgentConnectionsModel and account `/connections` routes. This keeps the existing Nango authority, browser consent, encrypted cleanup and exact tool approval contracts. An embedded Web-only manager would lose native discovery/accessibility; a second mobile broker would duplicate credentials and lifecycle rules. The selected approach changes native discovery and presentation, with bounded lifecycle fixes only.

Preset identity must come from `preset_id`; a custom server with the same name or URL must not impersonate a preset. Initial loading and failed catalog reads must not appear as an empty successful catalog. A verified snapshot distinguishes a real zero from an unchecked count. Account changes hide prior account content immediately. The existing workspace activation epoch also fences a later login to the same account, without exposing a token as a view identifier. Old responses and cancelled refreshes must not overwrite newer metadata or confirmed mutations.

## Verification and delivery

Add focused Swift tests for preset identity, filtering/counts, custom HTTPS input, refresh ordering and account retirement. Run existing native connection/capability regressions and a Simulator build, then inspect the real iOS destination with the dedicated synthetic QA account, including search, management, custom form and accessibility layouts. Provider OAuth acceptance and TestFlight/device distribution are separate evidence. No DNS, Nango exposure or provider permission expansion is part of this change.

Apple references: [native search](https://developer.apple.com/documentation/swiftui/adding-a-search-interface-to-your-app), [search placement](https://developer.apple.com/documentation/swiftui/searchfieldplacement/navigationbardrawer(displaymode:)).
