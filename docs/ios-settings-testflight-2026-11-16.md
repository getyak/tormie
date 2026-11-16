# iOS settings TestFlight publication — November 16, 2026

Status: **1.0.3 (1033) is available in the existing Private Preview internal group.** Independent Apple readback at `2026-11-16T04:43:11.117Z` confirmed `VALID`, `INTERNAL_ONLY`, exact original-group membership and `IN_BETA_TESTING`.

The owner requested merging and publishing the iOS settings update. [PR #106](https://github.com/getyak/tormie/pull/106) is merged as `93df7bc3c6e41ebfa69cf7260c5a329296a58b84`. Its tree equals reviewed head `6951c02f7b53cda7527b03c568b17e2587a7379b`, which passed both complete PR workflows. The signed binary uses that exact merged source; this documentation does not change the application code.

Apple preflight found 1.0.2 (1032) as the newest upload. The existing automatic Private Preview internal group is retained. Version 1.0.3 (1033) was allocated under the host-wide Tormie publication lock after exact-build absence checks. The existing 1.0.0 App Review selection remains separate. No App Store submission, new tester, public TestFlight link or backend deployment is included.

## Accepted source and release checks

- Repository suite: 1,566 passed, 9 skipped, 0 failed.
- Complete iPhone UI suite: 48 executed, 44 passed, 4 predefined skips, 0 failed. Includes all settings modules, consent separation, capture preferences, accessibility text, dark appearance, Back/Done and sign-out cancellation.
- Watch UI suite: 4 passed, 0 skipped, 0 failed.
- Native host, Watch host/device-SDK type checks, simulator app/extensions, editor and Keychain restoration passed.
- Existing signing/export and distribution checks passed again for this release.
- Independent publication-operator review corrected interrupted Keychain restoration, repeated-upload recovery and exact-group readback. A synthetic normal/interrupted session protocol check confirmed the archive group stops and the session stays held until the restoration signal. This protocol check does not exercise a real interrupted signing operation.

The publication uses an external registered artifact, the existing signing identity/profiles and the existing App Store Connect key. A durable one-attempt marker prevents retransmission while Apple may still be indexing. Processing-only recovery never uploads again. Source inputs and operation helpers are hash-bound. The signing supervisor restores the original Keychain search list, locked state and mode before releasing its session.

## English testing notes

The local publisher reads these notes as release metadata. They are separate from the frozen binary source and replace the old production-candidate notes for this exact build.

Tormie 1.0.3 — Clearer settings and MCP connections

• Explore the seven settings modules: Your account, AI & permissions, Connected apps, Capture & voice, Devices & sync, Privacy & data, and Help & about.
• Check that device preferences, account processing consent, Agent access, shared defaults and per-tool automatic execution have clear, separate scopes.
• Add a custom MCP URL from Connected apps. Review the service and permissions before granting an Agent access; canceling must keep the current conversation and draft.
• Review capture shortcuts, transcription choices and replies after saving. Saved originals and queued captures must retain their own choices. A saved preference can be turned off while processing is unavailable.
• Review this iPhone's outgoing sync counts, signed-in devices and Watch status. Confirm processing consent is separate from account deletion.
• Try dark appearance and accessibility text sizes. Back returns one level; Done closes settings. Unsaved passwords clear when leaving the account page. Canceling sign-out keeps the account signed in.
• Check loading failures and Retry, then relaunch. Check microphone, speaker, VoiceOver, system capture and Watch behavior on a physical device.

Uses the existing public production service and existing Private Preview internal group. This build does not submit an App Store update or change the tester audience. Use a dedicated test account and synthetic content for acceptance.

## Verification boundaries

The UI evidence uses isolated synthetic accounts and services. The registered real-account QA service was unavailable during source acceptance. Public production configuration was read back successfully with unified capabilities and MCP connections enabled. External MCP account authorization, physical-device installation, microphone/speaker, VoiceOver and native identity-provider completion remain separate checks.

## Verified publication

The Release archive/export and independent IPA inspection passed for App, Widget, Share and Watch as **1.0.3 / 1033**. Apple validation and a single upload returned zero errors. The IPA is **36,595,772 bytes**, SHA-256 **`5afad27170c1a002a1286f53e3b0ea6db4dfe8016f6d053f0d70ba0703012b02`**. All four profiles, strict signatures, entitlements, device architectures and excluded prototype resources were verified.

The original Keychain search list, lock state and file mode were restored and verified. The task-owned archive process group stopped; only newly installed matching profiles were removed. The device session remained held until restoration completed, and the already booted Primary iPhone stayed running. No login ACL or signing identity was changed.

Apple's exact-build readback confirmed that the English testing notes match this record, the original internal group's identity and automatic/private attributes remain valid, and the existing App Review version/build selection is unchanged. This local publication did not push a release tag, start the hosted release workflow or submit an App Store update. Hosted main CI remains budget-blocked; the two complete source PR workflows passed on the identical application tree. Availability establishes internal TestFlight installability, not physical installation.
