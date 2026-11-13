# Mac Agent conversation publication — November 12, 2026

The owner requested completing the update after the feature's local acceptance. [PR #63](https://github.com/getyak/tormie/pull/63) merged using the repository's supported squash method as `460b36a8d2c2ecbf9e2ddd238319443782d1ee5c`. Its complete tree equals the reviewed candidate `6fac908507773403c3bd03782b1313c738bc4489`; all 1,149 tracked source files were bound to the publication manifest before signing. Local immutable tag `v0.1.26` identifies this source and **0.1.26 / build 1027**. The tag was not pushed and no hosted Actions runner was started.

## Verified publication

The existing Mac mini completed the Release archive and App Store Connect export. Independent inspection verified App, Widget, Share and Watch versions, strict signatures, device architectures, matching App Store profiles/entitlements and excluded prototype fixtures. Existing signing identity/profiles were reused. Both the signing helper and an independent parent restoration check verified the original Keychain search list and lock state; original file mode was restored and login ACLs were unchanged.

Apple validation and one binary upload returned zero errors. The IPA is **17,771,284 bytes**, SHA-256 **`2c9fb7397e05e9a052a02734ef0c5e768c3a385b8281dba822305d1655771122`**. GET-only readback at **2026-11-12T08:30:11.086Z** confirmed `VALID`, `INTERNAL_ONLY`, unexpired status, exact English testing notes, membership in the existing automatic **Private Preview** group and `IN_BETA_TESTING`. The signed package, source manifest and independent receipts are retained outside Git. No new tester, public link, external review or App Store submission was introduced.

## Acceptance and retained work

The complete final Node/Web run passed **981 of 990 cases**, with nine conditional skips and no failures. The first run's two voice integration failures came from the default decoder path being absent on this host; the final run used the existing live decoder configuration. Application code and test assertions were unchanged. Repository checks, all native host checks, Watch host checks, Watch device-SDK type checks, signing-policy checks and internal-distribution checks passed. Earlier feature-stage failures and focused corrections remain in [the implementation record](mobile-local-agents-2026-11-12.md).

Actual Simulator acceptance covered quick Pi/Codex swipe switching, independent drafts, retained history, offline gray/disabled sending and online recovery. Native Send displayed the real Mac Pi reply; the installed Mac Pi and Codex also passed actual shared-service synthetic round trips. These are Simulator and live-service checks. Physical iPhone installation, haptics, VoiceOver speech and native provider completion are separate acceptance gates.

The private service and installed Mac helper retain the previously verified Agent conversation update. The two public Web recovery/navigation assets were overlaid separately, backed up and checked against HTTPS bytes. Resident API/static-server source, data and configuration were preserved and no service process restart was required. See [the Web receipt](../ops/private-service/releases/20261112-agent-flow-web.json). The Mac helper still matches merged source, while existing local navigation refinements were retained.

The initial audit covered 27 worktrees and 50 local branches. The original directory's 11 uncommitted navigation files were preserved byte for byte on a dedicated local branch; unrelated branches were retained and excluded from this publication. The verified update is merged into main. Internal testers can update through TestFlight, connect to the existing private service, use the same account as their Mac and keep Tormie running on that Mac.
