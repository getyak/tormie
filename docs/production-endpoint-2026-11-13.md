# Fresh production endpoint selection

The native app uses a one-time endpoint selection to move installations from the retired preview default to the public account service.

The `com.tormie.app` bundle consumes a one-time endpoint-selection flag on its first eligible startup. If its saved address exactly matches the retired preview default, it remembers the previous address and selects `https://api.tormie.com`. Custom addresses, loopback services, trailing-slash variants, different ports, QA and other bundle identifiers, and explicit `TORMIE_SERVICE_URL` overrides are preserved. An explicit override leaves both the saved preference and the one-time flag untouched.

Clean installations, already selected public services and custom-origin production installations consume the flag without changing a saved origin or showing a legacy notice. After consumption, a later deliberate manual legacy-origin choice remains available for recovery and is not forced back on every launch.

`ProductionEndpoint` in `LiveCore.swift` writes the server preference and three endpoint/notice keys. `WorkspaceStore` selects its address before opening the origin-keyed SessionVault. Saved sessions, account IDs, note originals and retry queues remain bound to their original workspace. Sign in independently on the new origin.

Only an actual automatic legacy switch queues the login-page notice: “Sign in or create an account here. Your earlier notes stay with the previous workspace.” Got it dismisses that notice persistently. Clean installs and explicit test overrides do not receive the notice. This is endpoint selection, not a data-migration or automatic account-linking feature.

Run `bash apps/ios/test-endpoint.sh` for the isolated UserDefaults cases and `bash apps/ios/test-privacy.sh` for account binding, cache deletion and synthetic HTTP permission checks. These suites cover exact-match switching, eligible bundle IDs, untouched origins, explicit overrides, and notice dismissal.
