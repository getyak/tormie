# Living companion and platform film

This revision preserves the accepted continuous homepage film and adds idle character motion, phrase-streamed replies, photographic scenes, agent marks and a second scroll-controlled platform sequence. All foreground objects retain their identity while moving forward or backward. Native scrolling remains in control; no wheel interception, required chapter clicks or timed chapter changes are used.

## Asset and screenshot provenance

The three Kyoto photographs in `apps/website/public/assets/photo-essay/` were generated specifically for this story, then resized and encoded as WebP. They are not photographs from the owner's private life. The location is a city-level creative setting, not extracted GPS metadata. Visible AI/example badges were omitted at the owner's explicit request; this internal provenance remains distinct from original user media.

The public screenshots in `public/assets/platforms/` contain only five newly authored synthetic Kyoto records, in English, Japanese, German, Russian and Chinese, in the dedicated isolated test workspace. Fresh service and application identity checks preceded writes and captures. Existing imported records were excluded by the unique tag and exact record set. Passwords, account identifiers, private service URLs and exports remain outside Git. Screenshot preparation only crops the actual captured interface and encodes it; it does not repaint UI text or create a fictional native interface.

| Asset | Actual capture | Scope and limits |
| --- | --- | --- |
| `iphone.webp` | Installed SwiftUI app on the registered iPhone QA simulator | Actual source inspector for the newly saved audio record; original and referenced version are visible. No physical-device claim. |
| `web.webp`, `web-mobile.webp` | Authenticated live Web client at desktop and phone viewport sizes | Same new audio record and multilingual notes; account controls excluded from the public crop. |
| `card-*.webp` | Individual actual Web record elements at a phone viewport size | New synthetic originals only; exact original language and text preserved. |
| `mac.webp` | Actual native AppKit/WebKit preview window, captured after the owner unlocked the Mac | Task-owned copy with isolated session namespace; actual shared account content. Owner's running app and session were not modified. Crop excludes account identity and desktop background. |
| `watch.webp` | watchOS 26.5 simulator rendering the unchanged production `WatchCaptureFace` | Task-only screenshot host with seeded recording state and the same safe transcript. This is native visual evidence; paired Watch transport, microphone recording and physical Watch use were **not** verified. |

The original recording was a newly generated 8.7-second English voice file. The configured live transcription endpoint returned its text and retained the original media; those are separate from the Watch screenshot's seeded state. Capturing a source for the iPhone screenshot attached one unsent reference; that task-owned reference was removed afterward while preserving the existing reply quote. No user message was sent and no agent run was dispatched. The website itself fetches only its public photographs/screenshots and the consented invitation endpoint when deliberately submitted; it has no account tokens or private service integration.

The Claude, ChatGPT and Codex assets came from installed first-party application resources. Pi and OpenClaw marks came from their official public favicon endpoints. Marks and combinations communicate the story's selected handoff roles. They do not represent live connected accounts, automatic provider execution or third-party endorsement. The existing native prototype's actual agent capabilities retain their separate implementation and verification boundaries.

## Runtime behavior

The original procedural paper companion breathes, turns and blinks beside the unfolding envelope even with no scroll input. Visible responses emit small text phrases and continue while the visitor stops scrolling. Background, offscreen, suspended and paused states stop work; full semantic text is always available in the static layout. The gallery export embeds all three photographs as data URIs and contains no scripts or network dependencies.

`relay-motion.mjs` samples Watch, iPhone, transcription, Web, Mac and multilingual cards from a single reversible path. `device-relay.js` applies it to genuine screenshots. On phones, language cards come forward one at a time at readable scale; on desktop, they resolve into a four-card composition. Reduced motion, explicit pause and short windows use complete inline sections. A page-level reading anchor coordinates both sequences before layout changes so one section cannot steal the other's reading position.

## Verification

Acceptance results and publication version are appended after final local and public checks. Native visual capture, configured transcription, simulator UI, website animation and production publication are separate evidence; none implies physical-device acceptance or real-time cross-device transport.

Local acceptance: website **30 passed**; repository **471 passed, zero failed, one existing optional skip**. Source checks, production build and whitespace checks passed. Browser checks covered 1440×900, 1024×768, 768×1024, 390×844 and 320×667 for the platform sequence, and the existing five-size main-film checks plus a final narrow-screen regression. Focused objects stay inside the viewport without heading collisions. Forward/reverse movement, stationary streaming, original source text, embedded-photo downloads, native wheel scrolling, explicit pause, reduced motion, short-window restoration and page lifecycle recovery passed. The invitation handler was exercised with a browser-only mock; no production application was submitted.

Review found and corrected cross-section resize anchoring, offscreen stream restart and the Pi mark's dark-mode contrast. Fresh screenshots confirmed the idle companion changes pose without scroll input. Export review independently opened the downloaded HTML and decoded all three 1200×800 photographs without network dependencies. A deployment-text scan found no private service origin or test-account identity. Public acceptance and the final release version are recorded after publication. No PR or release tag is created by this website-only delivery; the branch push does not match the repository's CI triggers.

Published to [tormie.com](https://tormie.com/) on November 11 from source **0299269**, Worker version **9b888fa5-446c-4af6-97de-9006236120e1**. Public HTTP acceptance matched the exact built script and stylesheet, retained `no-transform` and frame/CSP policies, and passed root, playground, privacy, redirect and intake-method checks. Public browser acceptance passed all five platform viewport sizes, reverse traversal, stationary streaming, pause/resize restoration, complete static fallback, image decoding, page recovery and the gallery download. The public main film passed its focused narrow-screen and lifecycle regression. Both public browser suites reported zero application errors and zero case API requests. No production invitation was submitted. The task-owned remote Watch simulator was shut down after capture; the existing QA monitor state and unrelated devices were preserved.
