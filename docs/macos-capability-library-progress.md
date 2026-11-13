# Mac capability implementation progress

Plan: [implementation plan](superpowers/plans/2026-11-09-macos-capability-library.md). Delivery: [verified local slice](macos-capability-library-2026-11-09.md).

The owner requested implementation of the discussed multi-Agent design in the existing runnable Mac prototype. The shared library, immutable Skill versions, Agent bindings, actual MCP client, approval broker, Pi adapter, UI and packaging are implemented. Two independent workers supplied the MCP client and pure UI modules; root integrated the application. A fresh read-only review found issues in tool allowlisting, Skill availability without file access, revocation races, stale forms and frozen dependencies. Root fixed these and added regressions.

Final evidence: 99/99 prototype tests; repository checks passed; repository tests 471 passed and one existing check skipped. The updated signed native bundle ran real Pi 0.87.1 against a real temporary synthetic MCP HTTP service. One explicit approved tool call completed and a new Markdown file was independently read back with matching SHA-256 and immutable preview. The original remained version 1, another Agent had no service grant, and an explicit Skill upgrade changed new setup to v2 while the completed conversation retained v1.

The temporary synthetic connection was visibly disconnected and its fixture process stopped after acceptance. Its historical result and receipts remain inspectable. The QA-only startup filter was removed from the signed bundle. Account credentials, private records, local runtime data and screenshots remain outside Git.

This is the runnable local Mac slice. OAuth, arbitrary executable Skill packages, global Harness modifications, Codex/Claude execution adapters, mobile dispatch and configuration/reply synchronization remain separate work. Local HTTP connections accept literal loopback endpoints; remote connections require public HTTPS. A connection or Skill save never grants tools or invokes an Agent by itself.
