# Voice capture and focused records

Status: owner-requested implementation direction for GET-386. This supersedes the November 3 long-press expansion and November 4 Transcript disclosure. Implementation details below are agent choices under the owner's standing authorization to proceed autonomously.

## Intent

Keep voice capture focused, readable and small. Show live speech-to-text before send, then put recognized text above a compact original-audio control. A hold should lift a record into a readable preview with actions immediately below it.

## Chosen approach

Use the existing Doubao bilingual live-caption transport and durable original-audio journal. Enable live text by default when no explicit preference exists; preserve an explicit opt-out. Its visible control names Doubao and explains streaming. No Apple Speech, language picker, new provider or automatic processing of historical audio.

Use native Liquid Glass for the floating recorder, with a solid reduced-transparency fallback. The input waveform is a softly tapered history of real microphone levels, never random animation. Keep live words readable in a bounded region, notices inline, and Send/Cancel in a stable footer. Large text stacks controls.

Use a custom workspace focus overlay for record holds. A native context menu was considered, but its bounded static preview cannot provide the requested full long-text reading. An ordinary detail sheet was considered, but loses the lifted-card/action relationship. The chosen overlay dims the workspace, shows the complete exact-version text in its own scroller with no Show more, and keeps Share, Copy, Edit, Reference and Original actions in a separate region. Close, outside tap and accessibility escape dismiss it. Share opens the system share flow; opening it does not send anything.

Feed cards remain content surfaces. Text is immediately visible above original audio. Provenance remains available in inspection. A failed saved transcription has an inline explicit retry with progress and recoverable failure, using the existing expected-version API.

## Boundaries

- iOS 26+, existing SwiftUI/UIKit architecture; no dependency changes.
- Original media, derived text, exact source versions, identity and account boundaries remain intact.
- English-first product copy. Chinese and mixed-language recognition retain model auto-detection.
- Full text appears on demand; the feed retains bounded previews for scrolling cost.
- Reduced Motion uses opacity; Reduced Transparency uses opaque surfaces; Dynamic Type reflows controls.
- Only source/lightweight work while the incident pause remains. Build, Simulator, service deployment and TestFlight are separate gates and evidence.

## Acceptance

Exercise hold on card text and metadata, long Unicode text, scrolling with actions reachable, close/escape, Share, Copy and Edit, reduced motion and larger text. Exercise direct text-before-audio cards and retry/failure states. Verify existing caption transport and voice delivery tests; use a synthetic recorder scene for visual UI evidence, never the owner's microphone/history.
