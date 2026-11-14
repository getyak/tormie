# Local Web AI readiness — November 14, 2026

Tracking: GET-561. Follow-up to the local Web delivery in GET-557 / PR #97.

## Confirmed cause

The independent local preview was started with `TORMIE_AI_PROVIDER=none`.
Three user messages were saved without requesting an AI run. The composer
correctly reported that AI replies were unavailable, but that environment did
not provide an end-to-end conversation acceptance test.

Provider availability, account processing permission and an explicit message
request are separate requirements. Enabling a provider does not grant account
permission or replay previously saved messages.

## Configuration and verification

The local preview now uses the existing service's DeepSeek configuration.
Only the necessary DeepSeek fields were passed to the local preview process
environment; unrelated service credentials and audio-provider configuration
were not forwarded, and production data was not copied. No credentials were
added to source, client assets, logs or this record.
The existing local database, messages and browser session were retained.

An independent synthetic account with no records exercised the real HTTP
message route and RunService, including the chat tool capability header and
reaction support. One DeepSeek request returned HTTP 200; the run completed
and published one assistant message. This validates that particular request
and configured model (`deepseek-flash`), not every tool or provider operation.

The first operational polling harness incorrectly read the run response
without its `run` envelope. Its final acceptance receipt was corrected using
the same isolated run's persisted terminal state, without another model call.

The local test realm still has 5,028 imported notes, the same 203 original
assets, three saved user messages and no AI runs. Its processing permissions
remain off. The browser displays the actual DeepSeek disclosure in Settings
> Privacy. User confirmation to enable AI processing and send one synthetic
greeting is pending; audio transcription stays off.

## Acceptance boundary

Real-account Web reply acceptance is **pending**, not completed. Existing
messages must not be silently replayed, and imported history must not be
automatically sent to a model. After authorization, enable only AI processing
against the current disclosure and send a new explicit greeting through Web.
Confirm the assistant reply, preserve the earlier messages and recheck that
audio remains disabled.

This follow-up changes the local runtime configuration and documents evidence.
It does not change product source, deploy the shared service, update installed
clients or establish physical-device acceptance. Local paths, identities,
private records and credential material remain outside Git.
