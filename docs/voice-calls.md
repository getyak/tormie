# Voice calls in chat

## User contract

Calls are opt-in, online, one-to-one conversations with Tormie. Dictation, stored voice notes and asynchronous transcription keep their existing paths. Opening the phone button or pressing Command/Control + Shift + L displays the disclosure. Only **Start call** initiates a session. The caller can speak over Tormie. The model receives continuous audio, including silence, and manages overlap. There is no separate endpoint detector or text-to-speech request.

The initial choices share neither previous messages nor a note. Each call can include up to three recent plain user messages (500 characters each). In Web and Mac card discussions, an explicitly selected note excerpt must match the displayed revision, version and text layer (up to 2,000 characters). The AI cannot search the workspace, run tools or make changes. These settings reset on the next call. Use headphones on Windows, which uses the existing NAudio device path without a software echo canceller.

The bookmark control marks the caller's current automatic caption for review and copying. It does not create a note. Captions can contain errors and may cover words interrupted during playback. Selecting **Keep automatic captions** stores one typed, source-linked message on confirmed shutdown if the user spoke. The message has a mixed-speaker text fallback for older readers. Automatic text-model history skips it. Explicit reply can reuse it subject to source checks. Tormie stores no audio for this feature. OpenAI processes the call and selected context with session storage off. This setting is not a guarantee about provider abuse monitoring.

## Service boundary

Enable with `TORMIE_LIVE_CALLS=1` and the service OpenAI key. The capability remains absent by default. Use a service project allowed to open GPT-Live 1.2 sessions with Responses delegation. Configure the proxy for same-origin WebSocket upgrades and at least a 30-second idle timeout. Disable the flag and restart to withdraw the capability. Existing saved messages remain readable. No media migration is required.

`/api/v1/voice/call` accepts a signed-in browser session with its exact Origin and owner query, or a native session bearer with X-Tormie-User-ID. Scoped API credentials cannot dial. The Mac bridge also checks its local cookie, workspace, epoch and session. Check both AI and transcription grants before opening upstream. Recheck authentication on every packet, and source and consent validity periodically and on completion. Fail closed on account changes, congestion, revoked grants or a stale source.

1. The first text frame contains `type=start`, `disclosure=openai-live-v1`, `conversation_id`, `voice`, `patience`, boolean `recent` and `keep`, and optionally a `note` with record_id, version, coordinate and revision.
2. Wait for `ready` with model, id, sample_rate and max_seconds. Stream mono signed 16-bit little-endian PCM at 24 kHz in binary frames of 10–200 ms. Clients target 40 ms. Audio is ephemeral. Caption frames replace an id and carry speaker, text, start and end in milliseconds. The service sends heartbeats and verifies transport liveness. Clients release audio after 15 seconds without downlink.
3. Send `mute` with a boolean value. Suppress audio immediately on mute. Resume after the correlated provider acknowledgement. Send `end` to release local audio and drain final text for at most 4.5 seconds. Only `ended.message_id` confirms persistence. Never redial or retry audio automatically.
4. GPT-Live handles speech. Responses delegation uses gpt-6-luna without tools. The relay accepts no client-selected endpoint, upstream prompt, credentials or raw provider events. Usage is reserved atomically per UTC day. Defaults are one call per account, six on the service, 600 seconds per call, 1,800 per account per day and 36,000 across the service. An attempt costs at least 15 seconds of internal allowance. The final provider duration replaces the reservation. Retain anonymous service totals independently from account erasure. These caps are not an invoice or a hard dollar limit.

## Disable and rollback

Set `TORMIE_LIVE_CALLS=0`, restart the current service and verify that discovery omits `live_calls` and new upgrades fail. Keep the schema-aware service running. A disabled deployment must still label previous transcripts, exclude them from automatic model history, and erase them with their owner. A pre-feature binary lacks these guards and may reject account erasure when the anonymous daily totals table exists. Roll back clients independently. For an emergency service regression, retain the receipt and privacy handling in a forward fix. Do not restore an outdated database over subsequent writes.

## Validation protocol

Use synthetic speech and a dedicated test account. Keep recent context and persistence off for measurements. Report cold start separately. Define response latency from the last audible input sample to the first audible rendered output sample. Report network packet arrival separately. Check overlapping speech, hesitations, mic denial, muted reconnect, headset removal, backgrounding, partial captions, identity change and hangup while generating. No raw user speech, tokens or transcripts in telemetry.

| Dimension | Weight | Required evidence |
| --- | ---: | --- |
| Privacy and data integrity | 25 | Consent, origin, owner, revocation, no implicit persistence or actions, exact sources and typed receipt |
| Spoken answer quality | 25 | Chinese, English, correction, mixed language, one specific suggestion, no invented context |
| Timing | 20 | At least 30 completed turns per measured client, median ≤1.5 s and p95 ≤2.5 s, report actual playout |
| Interaction and accessibility | 15 | Keyboard, clicks, captions, bookmarks, draft preservation, small viewport, text scaling and screen reader |
| Reliability | 15 | Interrupted sessions, quota, mute, timeout, recovery and platform regression suites |

Score each dimension as passed checks divided by planned checks. Unknowns remain unverified and cannot earn points. Require over 96 in every dimension and no unresolved critical or high-severity defects before broad rollout. Provider-only, simulated, production and device evidence must stay separate.

See the [OpenAI WebSocket guide](https://developers.openai.com/api/docs/guides/voice-websockets), [Live conversations](https://developers.openai.com/api/docs/guides/live-conversations) and [Live prompting guidance](https://developers.openai.com/api/docs/guides/live-prompting).
