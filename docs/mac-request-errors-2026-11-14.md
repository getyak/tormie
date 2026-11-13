# Concrete Mac request failures and privacy recovery

GET-535 follows the owner's report of the November 14 02:50 Mac request and explicit instruction to diagnose and fix its real failure.

## Confirmed diagnosis

The installed Mac app's canonical production identity was verified as the dedicated test account. Its effective AI processing permission was off, with an earlier permission update timestamp. The exact original conversation contained no saved message matching the selected request identity. A deliberately empty, invalid admission probe contained no message text or sources and returned HTTP 403 / `ai_consent_required`; the original request was not resent by this probe. No permission was enabled and no provider call was made.

The Mac credential-bound API bridge also rejected GET/PUT `/privacy` as unavailable. Its transport discarded the useful known cause, and the Tormie bridge overwrote every admission exception except context conflicts with the generic unconfirmed notice. Consequently a confirmed permission refusal looked like a lost acknowledgement, while the advertised settings destination was unusable.

## Correction

- Allow only explicit GET/PUT `/privacy` through the existing account/epoch-pinned bridge. Opening the settings page reads permissions; saving remains an explicit user action under the service's current-disclosure check. Other methods and account authority overrides remain denied. Include the shared privacy UI module in future Mac packages.
- Keep bounded service status/code and safe known explanations. Never reflect arbitrary backend/provider error text, credentials, note text or stack traces. Expose the technical status/code in Details or Activity, with a direct Privacy recovery action when appropriate.
- Only a received client-error response, excluding HTTP 408, can establish a confirmed refusal. Network errors, timeouts, malformed/truncated responses and server errors remain uncertain. A later refusal cannot erase a prior uncertain admission; its latest-attempt result is separate.
- An accepted request with a known run ID is recovered by GET of that same run, with unchanged ownership/run verification and no new message POST. A legacy uncertain request without a run ID checks effective privacy first; when AI is off, this read updates the concrete diagnostic without posting the original again or inventing an HTTP refusal.
- Explicit retry retains the frozen body, original request ID and receipt. Only a known rejected request without any accepted/uncertain admission evidence gains the rejected-request retry path. No recovery action silently enables processing or sends historical notes.

## Verification and delivery

Four initial transport/API/bridge regressions were observed failing before the fix. Independent review identified the later-refusal uncertainty case; its two sequence regressions failed before correction and passed afterward. The legacy permission-off recovery and cancellation during its delayed permission check also have recorded failing-then-passing cases. Stop or disabling the Agent prevents dispatch after that check. Chromium and WebKit verify that the visible recovery action opens the real privacy panel with both permissions unchanged and no write or message request.

All 76 final Mac cases passed, including Chromium and WebKit. The root check passed; the full host suite recorded 1,368 passes, nine explicit skips and no failures. The installed Mac app was updated after signature verification, and the selected live request was reconciled by a read-only privacy check: the concrete permission cause is now retained, its original frozen request is unchanged, and both processing grants remain off. No original admission was repeated. Exact PR/CI head and installed candidate hashes are recorded in [PR #87](https://github.com/getyak/tormie/pull/87) and owner-private receipts. Private account identifiers and request text are absent from this document and tests. This is a Mac correction; changing production processing permissions, running the original AI request, broader service publication and native iPhone changes are distinct operations.
