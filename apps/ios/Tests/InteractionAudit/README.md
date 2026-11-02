# Native interaction audit

This optional macOS/Xcode harness runs the live native components in an isolated optimized Simulator app (`com.tormie.qa.get366`). It creates 5,001 explicitly synthetic records, 100 synthetic messages and a generated 3840×2160 PNG. A loopback-only synthetic provider streams generated text; no model, ASR or private account is used. Authentication exists only in the registered artifact directory and the QA app's separate Keychain namespace.

The six-dimension [test plan](../../../../docs/superpowers/plans/2026-11-02-ios-interaction-audit.md) defines acceptance and evidence limits. The main agent runs and evaluates these checks; implementation agents do not control the Simulator.

Run `dev-storage-guard audit`, obtain a directory with `dev-storage-guard new-artifact GET-366-retest`, then pass that absolute directory:

```sh
python3 apps/ios/Tests/InteractionAudit/run.py --artifact /absolute/registered/artifact --phase final
```

The runner selects the existing Primary iPhone and serializes all native work through `dev-ios-session`. It does not erase, recreate or shut down devices. Dependencies are the repository's existing Node installation/dependencies, Python 3, Xcode and XcodeGen. Source preparation and instrumentation stay in the artifact directory; release targets are unchanged. It replaces only its own test runner before each round to prevent reuse of a previously loaded test bundle; the QA app/cache remains available. A successful test run closes only its own synthetic service.

Use `--source-ref <commit>` to exercise an earlier source revision. Use `--only <test-method-name>` for a focused regression and a fresh `--phase` for each result bundle. The direct-button routing regression intentionally fails on the pre-fix source. The close-then-page case checks actual UIKit state rather than inferred action visibility.

Use `--trace --only test06ScrollingAndStableExpansion` for an additional SwiftUI Instruments attempt, or `--trace-template 'Time Profiler'` to select that template. Inspect the log and exported data before claiming success: SwiftUI/Hitches refused the inspected Simulator, and the broader Time Profiler attempt did not yield a usable trace. `--cpu-sample --only test02HorizontalNavigation` instead samples only this QA application's verified executable path with the macOS CPU sampler. It is a CPU stack sample, not a GPU/hitch measurement.

Screenshots, JSONL touch/action/frame observations, metadata, build logs and xcresult bundles stay outside Git. Keep first failures and subsequent results separately. Frames describe Simulator callback cadence, not hardware FPS; delivered touch-to-action observations are not touch-to-photon latency. Reduced Motion is a QA-only branch injection and does not claim physical system-settings or haptic acceptance. The harness never starts the microphone. Actual finger, haptic, VoiceOver-speech and ProMotion acceptance require a physical device.

After retaining unique evidence and recovery references, remove only completed registered artifacts through `dev-storage-guard remove-artifact <exact-path>`. Do not remove another chat's worktree, service or Simulator.
