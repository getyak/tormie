# Share dialog dismissal

The Mac Share preview is the common HTML `openShareStudio` dialog used by Web. AppKit's `NSSharingServicePicker` begins only after the explicit Share image action. The common dialog handled Done, Escape and programmatic retirement, but never handled backdrop clicks.

The studio now dismisses after a primary click whose pointer starts and ends outside its bounds. Dialog padding and controls remain interactive. Gestures crossing the boundary, secondary clicks and cancelled pointers retain the preview. The handler consumes the background click before calling the existing idempotent disposal path, keeping the underlying card inert for the complete click. Disposal retains focus restoration, image-load cancellation, bitmap/object-URL/timer cleanup and account-generation retirement.

The boundary is the HTML dialog and its backdrop in the Web view. Native window chrome, other application windows and the operating system's sharing/save panels retain their existing behavior. No global mouse listener, native sharing hook, API or persistence change is introduced.

Regression coverage uses synthetic data through both the Web studio and Mac adapter. It checks background dismissal, no card activation, subsequent normal card clicks, interior controls and padding, both drag directions, secondary/cancelled pointers, Done, Escape, keyboard focus restoration, repeated entry/exit, unsaved capture preservation and pending/late image cleanup. Export paths remain covered by the existing sharing suites with simulated native callbacks.

Verification and runtime evidence are recorded separately from implementation. WebKit sharing acceptance passed 35 tests with no failures, including all three new dismissal regressions. The complete repository suite passed 1,725 tests with 12 skips and no failures, reusing a version-verified Rust CLI and isolated, matching dependencies. Repository syntax, resources and document checks passed. Independent review found no P0/P1/P2 issue.

Native QA is configured with a task-owned bundle, demo data, session namespace and preferences domain. It must not replace the installed app or perform an external share. Native build and interactive acceptance remain pending behind the shared build queue and another task's desktop lease; automated WebKit coverage is not native runtime acceptance. Machine-specific logs and runtime configuration remain outside Git.
