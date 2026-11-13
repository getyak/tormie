# Shared voice publication — November 11, 2026

The owner authorized direct Web, macOS, shared-service and private TestFlight publication. This record follows the earlier [implementation verification](shared-voice-waveform-2026-11-11.md).

## Published source

The immutable `v0.1.22` candidate is `28cb5e50ddd05f8df5ed5135579ad01c76c8319c`. Web and the service use this complete canonical graph plus the separately reviewed resident context, reaction and tool-loop overlay. The deployed source manifest binds 965 files, SHA-256 `b1d5be0baab754194c5cb4cb53dc544796abd8350224498b3f5f9a714fd53e25`; the replayed retained overlay patch is `cedcb160792994b3d27a4a1db76ea1439b7530cc516bed28bdfb52798afbfb4f`. This is a private candidate publication, not a claim that the feature branch was merged into main.

The API source pointer was switched atomically to a new immutable release. Actual process, working directory, every source hash, configuration, fresh locked dependencies and HTTP/HTTPS health were checked afterward. All pre-existing table digests and original source were preserved; the separate MCP gateway process and binary remained unchanged. An online backup and an independent copy of its media/database/connection key were verified before activation. Recovery preserves later writes and changes the source pointer rather than restoring an older live database.

macOS was updated at the existing installed application path. All 117 bundled source resources match the final candidate. The original native payload, runtime paths, secure-session helper, local data and account profile were preserved; the complete previous app remains available separately. Strict signature verification and live intended-account restoration passed. The native window displayed the known synthetic caption, corrected transcript, both originals and real waveforms. The installed helper and shipped frontend passed hover-without-audio-loading, horizontal seek/playback at 13.22 seconds and HTTP 206 original streaming.

## Live voice acceptance

Only newly generated synthetic audio was submitted to the configured live recognition provider. One record held two original recordings; only the explicitly selected second recording was transcribed. The shared job remained at attempt one. Web, the installed Mac account adapter and the shipping Swift ServiceClient all observed the same processing and completed job. A correction through the native client converged on record version three on the peer clients. Original audio bytes, the written caption and earlier versions remained intact.

The real waveform had 256 bounded bins, including 32 truly quiet bins. Web drag/release playback, original byte ranges and the Mac shipped-frontend player passed. Playback position remains local; transcription state and results belong to the shared service. No historical recording was sent to recognition or AI by this release canary.

## Verification

- Final complete integrated check/test: 837 tests, 836 passed, zero failed, one conditional skip. The actual Node 22 service host also passed 331 server checks, with zero failures and eight optional environment skips.
- Native source remains byte-identical to accepted `30045ff0b6b79d9e153c1859820b39acdb0164d9`, apart from English testing notes. Full native checks previously passed; final focused shared-voice checks passed 74/74. Final actual Simulator voice cases passed 2/2. The 5,000-note scrolling case passed in the preceding phase. The prior failed QA-only startup phase remains retained.
- The native motion probe recorded 61 advancing media samples in approximately two seconds and no display-link callbacks after pause or view removal. System, Widget/Share and waveform SDK type checks passed. The macOS suite passed 380/380.
- Exact old → new → old-write → new catch-up → repeated-new migration and independent backup/restore passed. Source, original revisions, sessions, reactions and media remained unchanged; repeated startup caused zero derived-index writes. The separate voice rollback drill rejected a stale queued job before another provider dispatch.
- The optional Web guide recovery fix was verified with retained workspace/draft/layout assertions. The final two amendments only corrected a deterministic fresh-guide test setup and an old-source tag expectation; executable runtime hashes were unchanged.

## Private TestFlight

App, Widget, Share and Watch were archived and exported as **0.1.22 (1023)** with the existing distribution identity. Independent signature/profile/entitlement/device-architecture and prototype-exclusion checks passed. The IPA is **17,016,382 bytes**, SHA-256 `da65fd70d6b389e0e72ba8aca8c7fc79300ac2cded4f242f1bc64546c37c13c1`. Apple validation and the single binary upload returned zero errors; a durable dispatch marker prevents repeating an uncertain upload.

Independent GET-only readback at **2026-11-11T07:28:41.887Z** confirmed `VALID`, `INTERNAL_ONLY`, unexpired status, membership in the existing automatic **Private Preview** group and `IN_BETA_TESTING`. English testing notes match the committed text.

The first local archive preflight stopped before opening the signing keychain or starting a build because its ordinary file mode differed from the helper requirement. The exact existing file was temporarily restricted for the accepted archive; its original mode, keychain search list and locked state were restored immediately afterward. The original failed dispatch record remains retained. No signing identity, login ACL, account or audience was replaced.

## Evidence boundaries

The existing private network and automatic internal audience remain the publication boundary. No external beta, public link or App Store submission was requested. The tag workflow allocated build 1023 and stopped without any runner or step; local checks and signing do not imply hosted CI success.

Live iOS evidence here uses the actual shipping ServiceClient over HTTPS, combined with the separately verified exact-source Simulator UI. An additional registered live UI session was left untouched because another test session held its reservation. Physical iPhone microphone/speaker/Bluetooth, VoiceOver, keyboard/IME, haptics and perceived frame pacing still require device acceptance after installation.

Private receipts and generated canary assets remain outside Git. They include exact source/manifest and backup digests, full test logs, installed-app/source inventories, live client samples, signing/export verification, Apple validation and final distribution readback.
