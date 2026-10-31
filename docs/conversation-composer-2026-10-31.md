# Conversation composer and multimedia

Status at acceptance on October 31, 2026: local implementation, synthetic service/provider and simulator checks, before private-service deployment or TestFlight upload. The owner subsequently requested the 0.1.2 release; [the release record](testflight.md) tracks its publication state separately. Physical microphone/speaker, hardware keyboard/IME and broad network/device acceptance remain separate from simulator evidence.

## Design and behavior

The composer now has one original-attachment menu, a distinct microphone entrance, one send action and an expanding text field. Draft and sent words use semantic body typography and modest leading. Return adds a line; Command-Return sends. An explicit full editor keeps long multilingual drafts usable while preserving all words. Accessibility text sizes get a full-width, two-line field with tools in a separate row and concise attachment notices with inspectable explanations. The media tray has a bounded height. Editing remains available during the earlier message's local save; newer words and any media they still reference are retained.

Photos and files first become owner-bound local originals, with preview/remove actions and visible preparation/error states. Up to four originals of 30 MiB each are staged. Photos use the system picker’s current representation. The raw bytes retain an integrity hash. A derived still viewing copy is prepared separately; unavailable previews do not prevent an original from being attached. A notice explains that sending also preserves these originals in Records.

Photo understanding is off by default and explicitly chosen for each draft. Only currently attached, prepared viewing copies can reach the configured DeepSeek Flash model after Send. A neighboring historical image reference cannot be included by that choice. Captions, note references and source IDs remain separate from the ephemeral image request; no private URLs or automatic historical-image scans are used. The [official vision documentation](https://api-docs.deepseek.com/guides/vision/) supports the same model's image-input route; this implementation uses bounded JPEG/PNG viewing copies and does not change providers.

Voice has deliberate record/stop, actual elapsed time, local playback, recovery of recordings and a separate transcription action. Imported voice files can also be previewed/transcribed. Transcription preserves the recording, is marked derived/unreviewed and leaves the typed caption unchanged. Pure originals can be sent quietly; a caption or explicit transcript can request a response. Sent voice offers playback, transcript disclosure and exact-original inspection. Downloaded playback copies are removed when their player leaves; local source recordings are never removed by playback.

Received attachments render in Web too: photo previews, intentional audio playback (`preload=none`) and source inspection. Assistant sources stay collapsed there; the native companion retains a quiet original/source action rather than repeating full media cards.

## Persistence and recovery

Small text/reference/media draft files are stored separately from the full record cache, keyed by origin and user. Revision checks prevent stale writes, and an unread saved draft cannot be overwritten by an initial empty UI. Account activation restores the draft before the workspace becomes ready rather than relying only on view appearance. Saving one owner's draft cannot cancel another owner's pending save. Photo consent resets on account activation/sign-out and after a completed draft; restoration reads only that owner's existing draft choice.

Conversation resizing follows the bottom only when the user was already following it. Otherwise, it restores the first visible message after layout settles. Touching an input tool does not count as browsing history; actual dragging and deceleration still pause automatic following. This fixes the blank viewport observed after changing text size or composer height.

The message outbox snapshots the original text, ordered references, media and AI/photo consent. Each media upload, viewing copy and durable original is checkpointed. Record creation and final message bodies are frozen before their first requests, including timezone/source order; stable IDs alone are insufficient. Lost upload/record/message acknowledgements can be replayed without extra originals, duplicate messages or automatic ASR. A message acknowledgement cleans files only when no newer draft or queue still uses them. Each asynchronous queue boundary checks the active account generation, preventing a former client's credentials from sending the next account's queue.

Independent review found cross-account queue/consent windows, a historical-image inclusion bug, required-thumbnail staging and temporary-audio accumulation. These were fixed with targeted regressions and/or lifecycle cleanup; the initial failures are not presented as passing results.

## Actual acceptance evidence

Synthetic data only; no flomo/private originals were used or dispatched in this iteration.

- A real simulator → local service → configured provider image turn completed. Selecting a photo left zero messages/runs and no new original record. Explicit consent plus Send preserved one original and one viewing copy, transmitted one image, and correctly identified a blue square whose color was not present in the question or filename.
- A generated local speech file played through the simulator player, with actual elapsed/total time advancing. Explicit Doubao transcription recognized the code word Bluebird while typed text remained empty. Sending preserved original audio plus a distinct transcript; the model replied to the spoken content without resending the prior photo.
- Native regressions cover exact bytes, path/owner isolation, stale draft writes, old queue decoding, original/viewing-copy uploads, lost original/message acknowledgements, retained newer draft media, zero attachment feedback and cross-account queue/consent boundaries. A further regression protects unread draft restoration.
- Server regressions cover authoritative owned revision media, unsupported purpose rejection, model modality descriptions, explicit vision consent, no historical-reference inclusion, image integrity, ephemeral requests, no historical-image resends and captionless voice context.
- Browser regressions cover received photo/audio and collapsed assistant sources. One old source-inspection test was updated to explicitly expand that disclosure before inspecting its contents.

Final verification:

- `npm test`: 237 checks passed, zero failures/skips.
- `apps/ios/test.sh`: 232 checks passed, zero failures.
- `npm run check` and `git diff --check` passed after the acceptance-document updates.
- Native arm64 Release simulator build passed after the final viewport fix; the optimized synthetic QA app also built and ran.
- A 624-character draft mixing English, Chinese, Japanese, Arabic and emoji survived restart. System PhotosPicker selection preserved that draft, staged one local photo and left photo understanding off; no new service message/run appeared before Send.
- Maximum accessibility text size and normal text size were inspected in the running simulator. The final two-way resize retained visible conversation content and restored the ordinary layout. Full draft editing, photo preview/consent, voice playback, separate transcription and received replies were also inspected.

Synthetic screenshots and provider aggregate results are saved under `outputs/conversation-composer-2026-10-31/` (ignored by Git). Playback progress proves simulator playback, not physical audibility; microphone capture and real-world ASR quality are not inferred from generated speech. Hardware Return/Command-Return and Chinese IME interaction remain unverified. Image understanding uses a still viewing copy of at most 1,200 pixels, not full-resolution or animated-image analysis. These results were recorded before the service/TestFlight release and do not themselves establish publication.
