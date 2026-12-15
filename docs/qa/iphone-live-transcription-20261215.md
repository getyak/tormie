# iPhone live transcription

15 December 2026 · Development verification · Synthetic audio and text only

A microphone tap opens SystemRecordingView. Its coordinator previously used installed Apple dictation for the entire preview. The locale came from the phone's language preferences. The hold gesture already had its own streaming client. A language mismatch can produce English approximations of Mandarin speech. No translation instruction was present in the tap path.

The full-screen recorder now uses the existing authenticated Doubao stream with an eligible account, a matching service origin and live captions enabled. The first five seconds of audio stay buffered on each new connection. A short recording can still be reviewed. The device check for short speech does not fill the review with a guessed transcript when Doubao is selected. Final file transcription follows the separate save choice. Pausing, switching sources or stopping cancels the stream. A disconnection leaves the recording running and offers retry.

[WhisperKit](https://github.com/argmaxinc/argmax-oss-swift/blob/main/Sources/WhisperKit/Core/Audio/AudioStreamTranscriber.swift) keeps confirmed segments separate from provisional text. That distinction helps keep resumed segments stable while the current sentence changes. [FluidAudio](https://github.com/FluidInference/FluidAudio) offers local models with different language and streaming coverage. Adding model downloads and a second runtime would require separate device evaluation. The existing [Doubao streaming interface](https://docs.volcengine.com/docs/doubao-voice/access-must-read-1-1?lang=zh) fits real-time Chinese and English. Broader automatic language recognition uses a different, sentence-oriented interface. Only 2.0 resources are allowed for streaming. Older settings migrate within their original billing mode. An empty setting still disables streaming. See [provider pricing](https://docs.volcengine.com/docs/doubao-voice/billing-instructions?lang=zh).

## Development evidence

- Both Doubao streaming resources returned the same Mandarin sentence from one synthetic 7.2-second sample. A separate Swift client streamed synthesized Mandarin followed by English to an isolated local Tormie service and real Doubao 2.0. Thirteen revisions ended with “明天下午3点我们去图书馆。please bring your laptop and review the design。” This small check cannot establish a general accuracy ranking.
- Mac mini built the iPhone simulator app. The simulator lacked usable microphone input. A separate fixture used generated PCM, an isolated account and a loopback WebSocket stand-in. Verified the initial hold, captions, pause, resume, disconnection, retry affordance and the local review with original playback controls. No hosted user data was involved.
- Passed 32 caption checks, 22 audio checks, three native socket integration checks, the system capture test script, 29 focused server and browser checks, and npm run check. The broader npm test run stopped after 1,501 top-level results. Two HEIC preview failures reproduced separately. Local heif-convert 1.19.8 rejected the codec thread option.
- The initial development app was Tormie Dev 0.1 (2), com.tormie.prototype, from main 8c994c1f43eedd119c7de1b86180101f8f5b2cce plus working changes. Signed binary SHA-256 is 86b8544ef78f1cdda88797c13336e172a87fe8b3b7f9d6177409664ca73487ea. The development target is standalone and omits release extensions and the watch app. Installation and version were checked. This initial development check did not change the production service or release app.

## Platform update

The service now restricts live Web, Mac, iPhone and Watch (via iPhone) streams to Doubao 2.0. The compact iPhone recorder also waits for cloud text unless the user explicitly requested device preview. The file transcription resource is independent. The Windows client has no live streaming route.

- A separate bridge using the production configuration sent synthetic Mandarin and English with the 2.0 duration resource header. The provider returned 14 updates with both languages preserved. The deployed service passed package integrity, live configuration and public health checks.
- Installed and launched Mac 0.2.32 (104) and iPhone 1.0.32 (1065). Verified the signatures and inspected the share extension, widgets and bundled Watch app. The simulator build passed. The physical microphone and a paired Watch were not tested. No store or TestFlight release was submitted.
