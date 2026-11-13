# Fresh production public API acceptance

Status: actual public-service and provider checks completed November 13, 2026. Core API, generated-audio processing and anonymous Google/Apple login-entry acceptance passed. Google is published for production use. These checks do not establish completed real-account social sign-in, physical-device acceptance or App Store submission/approval.

All requests used `https://api.tormie.com` with `User-Agent: TormieReleaseAcceptance/1.0`. The test created random `@example.invalid` accounts with passwords and bearer credentials held only in memory. It did not use the owner, existing QA/reviewer credentials, the old Mac, SSH or a database console. All records, media, prompts and generated speech were synthetic. Temporary accounts were deleted; credentials, flow URLs, passwords and bearer tokens were not placed in logs or Git. Detailed receipts remain outside Git in the task-private output directory.

## Completed public checks

The main public API run passed 48 checks:

- Fresh registration/login and canonical account/session identity; two independently generated accounts had distinct UUIDs.
- Unicode/whitespace/newline original text returned as the exact same UTF-8 bytes. A 4,122-byte synthetic binary original and its attachment reference were saved and read back byte-for-byte.
- AI and audio permissions started off. AI and ASR requests without consent returned their respective 403 consent errors. Granting a current disclosure version created no messages or runs by itself.
- A real, deliberately requested small DeepSeek reply completed on its first attempt, with first-token timing around 1.2 seconds. It answered the synthetic note’s 09:10 question and included the exact original/version/layer inline source citation and trusted source hash.
- AI/audio grants were independent and revocable. New processing requests after revocation returned the expected 403 errors.
- Cross-account original, asset and AI-run reads returned 404. A mismatched expected-account header returned 409.
- A scoped synthetic API token was issued to the test account. Deleting that account invalidated its registration session, login session and scoped token; records/original bytes were no longer readable with them. The peer’s original and default-off permissions remained unchanged. Both accounts were then deleted.
- Real Doubao transcription accepted a locally generated synthetic English WAV, returned a separately labeled derived transcript, and retained exact original bytes. No human-speech transcription quality claim is made.

An additional native-like voice run passed 13 checks. Locally generated speech was encoded as mono 44.1 kHz AAC/M4A, uploaded as an immutable raw audio record, then admitted through the actual durable transcription-job route only after the separate audio grant. The production Doubao adapter’s M4A path uses server-side FFmpeg conversion; the real job completed. Derived words formed content version two while the blank/raw version-one snapshot remained available, and the original 29,820-byte M4A was still byte-for-byte identical. Transcription created no AI messages or runs. Its disposable account was deleted successfully. This proves the tested generated-audio transport/conversion/versioning path, not human voice recognition accuracy.

The initial main-run harness had an expected-account header precedence error. Its disposable accounts were deleted, the harness was corrected without application/configuration changes, and the full 48-check run above was repeated with fresh accounts.

## Live preview through the public tunnel

A separate generated-PCM WebSocket run passed seven checks against the public production service. The default-off account was refused before opening a provider session; after a separate audio grant, the public tunnel and real Doubao streaming provider became ready and returned nonempty live captions. The client explicitly checked that its socket remained open before revocation, then observed closure and refused a new stream after permission was turned off. The disposable account and its sessions were deleted. No microphone was opened, and no speech-quality claim is made. The final harness exited zero; an earlier completed run left a client-side rejected-handshake handle open, which was corrected before this full repeat. Application source/configuration was not changed for this check.

## Social sign-in entry boundaries

Both public OAuth starts returned 302 with callback origin `https://api.tormie.com`. No owner login, identity binding, consent submission or token callback exchange was attempted, and no state/nonce/flow URL was retained.

The initial Google entry returned `redirect_uri_mismatch`. After the owner confirmed saving the new callback, the relevant OAuth client retained its old Mac return URL and added `https://api.tormie.com/api/v1/auth/callback`. The public homepage and application privacy URLs were saved. After a separate action-time confirmation, the Audience was published and persistently read back as `In production`, External. The existing basic identity scopes and keys were retained. Anonymous HTTP navigation subsequently reached Google's 200 sign-in page, identified Tormie and displayed its email input without the earlier configuration error.

The initial Apple entry reached a generic homepage without an explicit OAuth error. After the owner confirmed the registration changes, the existing Web Sign in service retained its primary app and old website URLs while adding the public API domain and callback. An independent anonymous browser then displayed Apple's sign-in page specifically for Tormie, using Services ID `com.tormie.web`, without `invalid_request` or `invalid_client`. This is entry/configuration evidence; no Apple account was signed in and no callback token exchange or real credential revocation is claimed.

## Evidence limits

The tests only accessed their own synthetic accounts. Deleted-session 401s, deletion acknowledgements and peer readback are public API evidence; this run did not inspect production database rows or original-file storage through SSH. Separate synthetic regression tests cover physical owned-file erasure and key/restore behavior. Real Apple credential revocation remains independently gated on a real complete Apple sign-in and retained credential. Native bundle signing, simulator/device behavior, public policy/support publication and App Store distribution remain root release checks.
