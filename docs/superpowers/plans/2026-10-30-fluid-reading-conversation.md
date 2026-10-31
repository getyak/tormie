# Fluid reading and conversation implementation plan

**Goal:** Smooth reading and deliberate editing, with a refined human conversation.
**Architecture:** Stable native List geometry and control identities; versioned editor; Foundation Markdown parser plus SwiftUI blocks; shared server personality.
**Tech Stack:** SwiftUI/UIKit/Foundation iOS 26, existing Node service; no dependency changes.
**Spec:** docs/superpowers/specs/2026-10-30-fluid-reading-conversation-design.md

## Constraints and review focus

Private records stay local, no model calls during imported-data QA. Preserve versions and exact source snapshots. Check gesture arbitration, large Unicode bodies, cold images, draft conflicts, assistant Markdown/link handling, account replacement and reduced motion.

- [x] Reading: baseline frame/operation metrics, stable header/dock layout, bounded text measurement and stable image slots; rapid reversal and expansion QA.
- [x] Editing: double/single tap exclusivity, shared menu/accessibility entrance, dedicated complete-text editor, cancel/save/conflict checks.
- [x] Conversation: island header and clear glass controls, readable assistant blocks, no repeated assistant source cards, reference/keyboard/large-type checks.
- [x] Personality: versioned prompt, realistic supported capabilities, multilingual and capture-specific tests, context budget regression.
- [x] Acceptance: native suite, optimized simulator build, Node checks/tests, synthetic scenario matrix and local private aggregate reconciliation; evidence-based scorecard and remaining physical gates.

Final evidence: docs/reading-conversation-2026-10-30.md. Owner selected simulator acceptance; numerical grades are explicitly scoped self-review. No service deployment or TestFlight upload.
