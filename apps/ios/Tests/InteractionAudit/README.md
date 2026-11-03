# Native interaction audit

This optional macOS/Xcode harness runs the live native components in an isolated optimized Simulator app (`com.tormie.qa.get366`). It creates 5,001 explicitly synthetic records, 100 synthetic messages and a generated 3840×2160 PNG. A loopback-only synthetic provider streams generated text; no model, ASR or private account is used. Authentication exists only in the registered artifact directory and the QA app's separate Keychain namespace.

The six-dimension [test plan](../../../../docs/superpowers/plans/2026-11-02-ios-interaction-audit.md) defines acceptance and evidence limits. The main agent runs and evaluates these checks; implementation agents do not control the Simulator.

Run `dev-storage-guard audit`, obtain a directory with `dev-storage-guard new-artifact GET-366-retest`, then pass that absolute directory:

```sh
python3 apps/ios/Tests/InteractionAudit/run.py --artifact /absolute/registered/artifact --phase final
```

The runner selects the existing Primary iPhone and serializes all native work through `dev-ios-session`. It does not erase, recreate or shut down devices. Dependencies are the repository's existing Node installation/dependencies, Python 3, Xcode and XcodeGen. Source preparation and instrumentation stay in the artifact directory; release targets are unchanged. It replaces only its own test runner before each round to prevent reuse of a previously loaded test bundle; the QA app/cache remains available. A successful test run closes only its own synthetic service.

Use `--source-ref <commit>` to exercise an earlier source revision. Use `--only <test-method-name>` for a focused regression and a fresh `--phase` for every attempt, including a retry after failure. Before source preparation or evidence writes, the runner rejects existing phase logs, metadata, results, traces, events or screenshots, including older evidence without a start marker. A new phase receives an exclusive start marker; a failed attempt stays reserved. Keep the previous phase intact and choose another name. The direct-button routing regression intentionally fails on the pre-fix source. Horizontal navigation requires real intermediate pager movement (>1 point and below page width) inside the first drag's delivered begin/end segment after the current launch; release-only navigation cannot satisfy it. Settled destinations use the header's Records/Conversation value and reachable page controls. The close-then-page case checks actual UIKit state rather than inferred action visibility.

Use `--trace --only test06ScrollingAndStableExpansion` for an additional SwiftUI Instruments attempt, or `--trace-template 'Time Profiler'` to select that template. Instruments and `--cpu-sample` share one wait for a newly launched QA app PID: the installed QA bundle identifier/executable and complete process executable path must match. The previous QA process is excluded. Instruments uses `--attach PID`; there is no all-process or name-only fallback. A missing verified target remains an unavailable diagnostic, and an unsupported trace remains a failed attempt. Inspect the log and exported data before claiming success: earlier SwiftUI/Hitches attempts refused the inspected Simulator, and the earlier Time Profiler attempt did not yield a usable trace. `--cpu-sample --only test02HorizontalNavigation` captures a CPU stack sample, not a GPU/hitch measurement. Error and interruption cleanup reaps only the children started by this runner.

Run the lightweight evidence/identity regressions with `python3 -m unittest discover -s apps/ios/Tests/InteractionAudit -p test_runner.py`. These tests use temporary synthetic sentinel files and mocked preflight preparation; they never launch Node, Xcode, Simulator or access an account.

Screenshots, JSONL touch/action/frame observations, metadata, build logs and xcresult bundles stay outside Git. Keep first failures and subsequent results separately. Frames describe Simulator callback cadence, not hardware FPS; delivered touch-to-action observations are not touch-to-photon latency. Reduced Motion is a QA-only branch injection and does not claim physical system-settings or haptic acceptance. The harness never starts the microphone. Actual finger, haptic, VoiceOver-speech and ProMotion acceptance require a physical device.

After retaining unique evidence and recovery references, remove only completed registered artifacts through `dev-storage-guard remove-artifact <exact-path>`. Do not remove another chat's worktree, service or Simulator.


The manual `Verify native interaction` GitHub workflow runs the same suite on an
isolated macOS worker, including native logic and a Simulator build. Its existing
iOS 26 device belongs exclusively to that job, so it passes the selected UDID and
`--inside-session` instead of installing the shared Mac mini's session wrapper.
It never changes the Mac mini's pause marker or device pool. Test 14 uses an
explicitly synthetic audio-shaped file and extends only its first receipt to 30
seconds for XCTest startup; subsequent resends exercise the real five-second
window. This is UI/recovery evidence, not microphone, ASR, Photos-library or
physical-device evidence. CI artifacts exclude synthetic sign-in credentials.

An explicit owner-approved one-run exception can use `--pause-exception-reason`
with the actual task/authorization reason. It is not a default or automatic
recovery path: approval must already exist in the current chat. The reason is
printed and recorded in phase metadata; the global pause marker remains intact,
and the disk floor, serialized device session and all other boundaries remain.
