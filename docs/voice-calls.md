# Voice calls in chat

## User contract

Calls are opt-in, online, one-to-one conversations with Tormie. Dictation, stored voice notes and asynchronous transcription keep their existing paths. Opening the phone button or pressing Command/Control + Shift + L displays the disclosure. Only **Start call** initiates a session. The caller can speak over Tormie. The model receives continuous audio, including silence, and manages overlap. There is no separate endpoint detector or text-to-speech request.

The initial choices share neither previous messages nor a note. A GPT-Live call can include up to three recent plain user messages (500 characters each). In Web and Mac card discussions, an explicitly selected note excerpt must match the displayed revision, version and text layer (up to 2,000 characters). Standard calls cannot search the workspace, run tools or make changes. On iPhone, Doubao also offers a separately disclosed tool mode. These settings reset on the next call. Use headphones on Windows, which uses the existing NAudio device path without a software echo canceller.

The bookmark control marks the caller's current automatic caption for review and copying. It does not create a note. Captions can contain errors and may cover words interrupted during playback. Selecting **Keep automatic captions** stores one typed, source-linked message on confirmed shutdown if the user spoke. The message has a mixed-speaker text fallback for older readers. Automatic text-model history skips it. Explicit reply can reuse it subject to source checks. Tormie stores no audio for this feature. OpenAI processes the call and selected context with session storage off. This setting is not a guarantee about provider abuse monitoring.

On iPhone, Capture & voice holds the default call model, voice where supported, and listening preference. The same controls open from the model row before a call. Preferences stay on that device and are scoped to the account and service. Sharing recent messages and keeping captions remain per-call choices.

Before dialing, iPhone checks for fresh microphone buffers with a sustained nonzero PCM signal. A broken route can deliver continuous digital silence even with recording permission. In that case the client retries capture locally and asks for a sound check. If that fails, it stops before contacting the voice provider. The app discards all preflight audio. A connection cue and haptic follow the provider’s ready event. The input meter measures local audio, while user captions reflect recognition by the provider.

## Chat tools during a Doubao call

On iPhone, select **Use chat tools** before dialing or save that preference in **Capture & voice** for this account and service. It is off initially. The confirmation button changes to **Call with tools**. This mode saves delegated requests and replies in the current chat even when full call captions are off. Volcengine can receive an excerpt of the reply. The service sends neither the raw tool log nor a copy of the workspace. A reply can include information from notes and connected services.

The tool delegates a request to the signed-in Tormie chat agent. The normal agent has access to the conversation and the same account grants as a typed request. To review sources, inspect the full reply in chat. Actions requiring approval, including a proposed new note, still require review in chat. A provider response cannot approve a request. Ending or interrupting a call does not cancel a chat request that was already accepted. Check the current conversation before retrying it.

## Service boundary

Set `TORMIE_LIVE_CALLS=1` and configure one or both providers on the server. Both are off by default. To limit a pilot, set `TORMIE_LIVE_USER_IDS` to comma-separated account UUIDs. An empty value admits nobody. Omitting the variable keeps the usual service-wide behavior. In a pilot, an authenticated session must refresh configuration after login. The WebSocket endpoint enforces the same restriction independently of discovery.

| Model | Service credential | Discovery | First frame |
| --- | --- | --- | --- |
| GPT-Live 1.2 | `TORMIE_OPENAI_API_KEY` with Live and Responses delegation | `live_calls` | `openai-live-v1`, model `gpt-live-1.2` or omitted for existing clients |
| [Doubao Seeduplex 3.0](https://docs.volcengine.com/docs/doubao-voice/end-to-end-real-time-voice-full-duplex-version?lang=zh) | `TORMIE_SEEDUPLEX_API_KEY` from Doubao Voice | `live_seeduplex` | `volcengine-seeduplex-v1`, explicit model `doubao-seeduplex-3.0`, voice `vv`, `recent=false`, no note |

An eligible signed-in client can also discover `live_seeduplex_tools` when chat AI is configured. Use native bearer authentication, the same Doubao voice and model, `recent=false`, no note, `time_zone` with the device time zone, and `disclosure=volcengine-seeduplex-tools-v1`. Old disclosures cannot request tools. A GPT-Live session retains its existing behavior.

Choose the model before dialing. Switching clears sharing and caption persistence. A failed call never switches providers. Discovery indicates configuration only. Confirm project permissions, balance and regional availability separately. Volcengine processes audio and may retain conversation turns. Tormie starts a fresh provider session with no previous session ID, previous messages, note excerpts or provider web search. Only tool mode registers the single chat function. No speech recognition credential is reused.

Configure the proxy for same-origin WebSocket upgrades and at least a 30-second idle timeout. Disable the flag and restart to withdraw the capability. Existing saved messages remain readable. No media migration is required.

`/api/v1/voice/call` accepts a signed-in browser session with its exact Origin and owner query, or a native session bearer with X-Tormie-User-ID. Scoped API credentials cannot dial. The Mac bridge also checks its local cookie, workspace, epoch and session. Check both AI and transcription grants before opening upstream. Recheck authentication on every packet, and source and consent validity periodically and on completion. Fail closed on account changes, congestion, revoked grants or a stale source.

1. The first text frame contains `type=start`, the model and disclosure above, `conversation_id`, `voice`, `patience`, boolean `recent` and `keep`, and for GPT-Live only, optionally a `note` with record_id, version, coordinate and revision.
2. Wait for `ready` with model, id, sample_rate and max_seconds. Stream mono signed 16-bit little-endian PCM at 24 kHz in binary frames of 10–200 ms. Clients target 40 ms. Audio is ephemeral. Caption frames replace an id and carry speaker, text, start and end in milliseconds. The service sends heartbeats and verifies transport liveness. Clients release audio after 15 seconds without downlink.
3. Send `mute` with a boolean value. Suppress audio immediately on mute. Resume after the relay confirms the change. GPT-Live supplies a correlated acknowledgement. For Seeduplex the relay discards queued and partial input, updates its forwarding gate and sends the upstream mute or unmute command. The acknowledgement confirms the relay state only. Send `end` to release local audio and drain final text for at most 4.5 seconds. Only `ended.message_id` confirms persistence. Never redial or retry audio automatically.
4. Seeduplex receives a continuous stream of 20 ms, 16 kHz PCM frames from the relay and returns 24 kHz PCM. The relay sends `interrupt` on speech onset. Immediately clear pending playback while keeping capture active. Replace partial user transcripts by turn. Synthesis can arrive faster than playback. The relay paces it to a short client buffer (up to 120 ms ahead on an uninterrupted link). Sustained microphone activity after quiet can pause the queued portion for up to 1.2 seconds. Only a confirmed speech onset discards it. On iPhone, two consecutive 40 ms blocks above the local speech threshold after a quiet interval lower the Doubao player to 8% while waiting for the server. The microphone stays open. A false trigger recovers after a short pause or 1.8 seconds of continuous noise. The system volume does not change. Background noise can also cause a brief pause. Captions may include words that were interrupted before playback.

   With extended waiting enabled, the relay also holds audio and captions for up to 3.2 seconds after some unfinished Chinese or English phrases and explicit requests for time. New speech cancels that pending reply. This heuristic depends on transcription, so it can miss a pause or delay an answer. It does not change the GPT-Live turn detector.

5. GPT-Live Responses delegation uses gpt-6-luna without tools. The relay accepts no client-selected endpoint, upstream prompt, credentials or raw provider events. Usage is reserved atomically per UTC day. Defaults are one call per account, six on the service, 600 seconds per call, 1,800 per account per day and 36,000 across the service. An attempt costs at least 15 seconds of internal allowance. The final provider duration replaces the reservation when available. Otherwise the relay counts elapsed connection time. Retain anonymous service totals independently from account erasure. These caps are not an invoice or a hard dollar limit.

6. In tool mode, match the provider’s `response.function_call_arguments.done` quotation to a fresh final ASR item and use only the final text as the chat request. Ignore duplicate calls, stale items and text from before unmute. Report `tool` events with `running`, `review`, `complete`, `pending` or `failed`. After accepting a request, speak a short acknowledgment with `speech_text_buffer.commit`. The chat run continues while the caller talks. Only one tool request can be outstanding. A second tool request receives `busy` and is not queued. Ordinary conversation continues. Wait for recognition, the next response and queued playback to finish before rechecking ownership, consent and evidence. Synthesize a separate brief answer. Caption synthesized lines on audio start. Interrupting playback discards the remaining audio. Muting during a lookup or asking to keep it in chat suppresses the spoken result. At 45 seconds release the slot, leaving unfinished work in chat. Never retry an action automatically.

For explicit Chinese requests to check a named event time in Notes, the chat worker can start an authorized literal search before asking the model to plan. A single full original with an unambiguous matching time can supply a quoted answer. The normal tool receipt and source checks still apply. Otherwise the agent continues with the search results. This optimization does not apply to GPT-Live or standard Doubao calls.

## Diagnosing rejected calls

The project can list a model before a provider grants access. A provider handshake returning 401 or 403 ends the call with `call_model_access`. Check the credential and API entitlement for that specific project. A visible trial allowance in the provider playground alone does not establish API access. An explicit GPT-Live credit exhaustion error before audio returns `call_model_quota`. A 429 returns `call_busy`. No provider error body or credential goes to the caller. A different provider always requires explicit selection and a new start action.

## Disable and rollback

Set `TORMIE_LIVE_CALLS=0`, restart the current service and verify that discovery omits both `live_calls` and `live_seeduplex` and new upgrades fail. Keep the schema-aware service running. A disabled deployment must still label previous transcripts, exclude them from automatic model history, and erase them with their owner. A pre-feature binary lacks these guards and may reject account erasure when the anonymous daily totals table exists. Roll back clients independently. For an emergency service regression, retain the receipt and privacy handling in a forward fix. Do not restore an outdated database over subsequent writes.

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
