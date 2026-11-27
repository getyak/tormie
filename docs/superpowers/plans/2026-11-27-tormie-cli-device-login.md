# Tormie CLI Device Login Implementation Plan

**Goal:** Approve, use and revoke a native terminal grant without manually handling a token.

**Architecture:** A bounded, proof-bound API flow connects Tormie Web's interactive account to a macOS Keychain profile. The Rust note transport uses the verified profile and retains protected environment credentials for automated hosts.

**Tech stack:** Existing Node service and Web account settings, Rust and Mac Keychain.

**Spec:** [Native CLI device sign-in](../specs/2026-11-27-tormie-cli-device-login-design.md).

- [x] Prove no grant is issued before approval and proof, and verify missing, expired, repeated, wrong-account and cancelled authorizations.
- [x] Add a code-entry and permission-review flow to Developer access. Keep existing developer credentials and account-session invalidation behavior.
- [x] Connect Rust commands to the secure profile and action-oriented reminders. Keep previews offline and explicit environment authorization independent.
- [x] Verify the native terminal, actual Web approval, scoped write, expiry reminder, cancellation and logout against an isolated workspace. Run impacted checks and obtain independent review.
