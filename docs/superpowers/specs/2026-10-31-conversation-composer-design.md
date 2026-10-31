# Conversation composer: text, photos and voice

Status: owner-requested local implementation. Retain the October 30 native glass/capsule direction and simulator acceptance scope.

## Intent

Make composing a message a complete, calm interaction: readable multilingual text, an expanding editor for longer drafts, photos with removable previews, voice recording with playback, explicit transcription, durable drafts and honest retry feedback. Preserve full originals and exact references. Do not make picking an attachment or recording audio a send/model request.

## Approach

Reuse the existing original-record and immutable-source model. Media sent in conversation is also kept in Records, explained once in the attachment tray. Save originals before sending their exact-version attachment references. This avoids a second media ownership/version/deletion system. A new direct message-assets schema was considered; it would duplicate these rules and broaden migrations. A purely visual attachment button was rejected because it cannot deliver files or recover failures.

The active source contract gains optional `purpose` (`reference` or `attachment`), `kind`, and server-authoritative `assets` from the cited revision. Clients send IDs/version/quote/purpose only; the server derives media metadata. Model context projects type and provenance, never raw media or access URLs. Existing clients/old sources remain compatible. Web should offer readable attachment/source inspection for received media.

## Interaction

- Use the same semantic body font for draft and sent words, with modest leading and wrap. Return makes a newline; Command-Return sends. Keep 1–6 lines inline, with an explicit full editor for a long draft. Never clear edits entered while an earlier send is persisting.
- One add entrance offers Photos and Files. A separate microphone entrance opens recording. At most four originals, each at most 30 MB. Choose current photo representations through the system picker; retain bytes rather than silently recompressing originals.
- Show 72-point previews/chips and 44-point remove controls, a loading state while importing, and errors without losing other draft items. Selecting/removing media stays local. Inform the person that attached originals also appear in Records.
- Voice: deliberate Start/Stop, actual elapsed time, play/pause preview, retained interrupted recording. Attach original or explicitly Transcribe and attach; never fabricate waveforms. Transcription remains a derived, unreviewed layer. It does not replace original audio or silently overwrite typed words.
- Raw image/audio delivery is supported independently of model understanding. With no caption/transcript, send without an AI run. The configured DeepSeek Flash model now supports image understanding (verified against current official documentation). Keep it off by default; only explicit per-draft consent can share current attachment viewing copies, never ordinary historical references. Preserve raw originals and indicate the smaller still copy used for model viewing. Other providers stay unavailable unless actually supported. Do not silently choose another model/provider.
- Outgoing image attachments render as images; audio offers an intentional original load/play entrance and a separate transcript disclosure. Ordinary old note references remain compact source cards. Assistant replies do not repeat these originals.
- Sending first writes an owner-bound outbox; upload, original creation and final message use stable identities. Persist each completed step, reuse it on retry, and expose failures with an explicit Retry. Remove local queued files only after acknowledged sending. An uploaded original may exist before its message; report that distinction honestly.
- Store text/reference/media draft separately from the full record cache, so typing does not rewrite 4,515 records. Debounced small draft writes, immediate background flush, revision protection and origin/user keys prevent cross-account reuse or stale restoration.

## Verification

Use synthetic images/audio and text. Check old draft/source decoding, exact-version media after later edits, unauthorized asset/reference rejection, source-only messages, no-AI raw media, transcript provenance, offline/import/upload/message failures, lost acknowledgements, duplicate retries, account changes, edits made during sending, long text/emoji/bidi, normal/large type and keyboard. Run native checks, optimized simulator build, source checks and service/Web tests. Simulator capture/playback does not establish physical microphone/speaker behavior or real ASR quality.
