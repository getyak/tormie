# Conversation entry and media polish

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

Status: scoped continuation of the owner-confirmed Mori iOS v8 layout. Keep the existing service, message contract, original records and explicit model/transcription actions.

The existing system page container handles both swiping and explicit page selection. Keep the capture dock and conversation composer within their respective pages so a selection does not resize the entire pager. Restore native navigation when entering the conversation. Preserve reading intent rather than following every layout change or new message.

- [x] Give all existing record-reference entry points one observable selection event; same-version reopening retains its original snapshot and never sends a message.
- [x] Add authenticated, memory-only bounded image previews with fixed slots, ImageIO downsampling, owner/version keys, cancellation and explicit error recovery.
- [x] Present exact-version source media in record cards, draft references and message sources. Keep newer media separate from older quotes.
- [x] Use native source zoom and a short image fade; preserve the original file and expose full original preparation explicitly.
- [x] Protect older-message anchoring and late detail/image responses against new gestures, account changes and newer selections.
- [x] Run native checks, Node/source checks and a simulator build with synthetic data.
- [x] Inspect the populated conversation, source-image, delayed/failed preview and named flow preview. Record their evidence separately from real touch gestures and providers.

No raw image is added to a message or model request. Preview originals are limited to 8 MiB compressed input and 1200 px output; the 16 MiB shared cache stores derived thumbnails only. A bounded per-account in-memory source-media map keeps just-sent references visible when their original was found through search rather than the loaded record page. It does not change persisted or wire schemas.
