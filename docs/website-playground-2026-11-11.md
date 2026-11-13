# Scroll-led website refinement — November 11, 2026

The later [continuous-film revision](website-continuous-film-2026-11-11.md) supersedes this six-panel presentation. This record describes the earlier accepted deployment.

Status: published and verified on [tormie.com](https://tormie.com/#playground), under the owner’s existing publication authorization.

## Accepted public deployment

Runtime source: `9111125`. Cloudflare Worker version: `1afa57bf-6f43-42d4-95d6-5f82d09e1014`. Later documentation-only commits do not change these assets. The existing website Worker, independent invitation database and domain bindings were reused.

The complete public-browser run passed six scenes forward/backward, idle stability, wheel scrolling over the visual, exact originals, real gallery download, all six viewport sizes below, reduced motion, pause/resume and privacy-page back navigation. It recorded **zero application errors and zero network API requests**. Live HTML matched the exact built main asset, retained `no-transform` and contained no injected analytics beacon. Homepage, sample and privacy returned 200; www/HTTP redirects retained 308; intake GET retained 405. No form submission or applicant-data access was made.

Final local checks: website **24/24 passed**, root **471 passes, zero failures and one existing optional skip**; source checks, build and whitespace checks passed. No paid CI ran. Screenshots and the accepted HTML artifact are saved outside Git.

## Visitor experience

One fictional photo-essay idea unfolds through six scenes: capture, two earlier originals, selected context, a grounded Tormie reply, illustrative ChatGPT captions and an illustrative Codex gallery. Native document scrolling advances and reverses the desktop scenes. There are no required chapter clicks, autoplay timers, embedded homepage frames or nested scrolling surfaces. Input words and source connections follow scroll position; idle time does not advance the story.

The scene window stays beside the narrative on desktop screens at least 1000 × 680 CSS pixels. Smaller or shorter windows, reduced motion and the existing global animation pause place all six scenes inline. This preserves readable text and complete outputs. Desktop visual scenes are decorative; complete source/reply/caption text remains in semantic reading order. The download link sits in the narrative, outside the hidden decorative viewport.

The case ends with a concrete three-frame gallery. Its actual `slow-mornings.html` download contains the same captions and three exact fictional original source texts. It opens without scripts or external assets. Captions and illustrations are authored demonstration content. The site does not execute ChatGPT or Codex and does not claim automatic provider integration.

The Three.js paper-world hero and independently accessible Web/Mac sample routes remain. The old timed four-chapter example still exists at `/playground/?story=1`, separate from the main story. Its previous homepage chapter/player/expansion controls were replaced following the owner’s scroll-first correction. The tutorial footer, redundant record-list headings and duplicate static conversation remain removed.

## Data and service boundaries

All example content is fictional. The new homepage story uses a shared source/context/caption/gallery package and makes no network API requests. Exact originals and selected versions remain separate from interpretations and later outputs. The independent Web sample still uses the actual client with its isolated in-memory synthetic transport; Mac remains a labeled browser recreation, not a native runtime or public Mac release. No private identity, record, filesystem, microphone, model or service is accessed.

Only `/playground/` and `/playground/index.html` permit same-origin framing, with `connect-src 'none'` and `form-action 'none'`. Other documents retain frame denial. The invitation form and independent website database are unchanged. No applicant row was read or submitted during acceptance.

The existing HTML `Cache-Control: no-transform` protection remains. This prevents Cloudflare’s automatic analytics injection from conflicting with the restrictive CSP, as documented by [Cloudflare](https://developers.cloudflare.com/web-analytics/get-started/). No analytics setting, service credentials, DNS/mail binding or paid plan changes are part of this revision.

## Local acceptance

Website tests: **24 passed**, including exact source/immutability preservation, consistent standalone artifact content, HTML escaping, the independent synthetic transport and existing website Worker behavior. Repository source checks and production build passed; the existing progressive Three.js chunk warning remains.

Built-Worker browser acceptance passed all six chapters forward and backward, wheel scrolling over the scene, idle stability, exact original text, caption/gallery consistency and a real HTML download. Layouts checked: **320 × 740, 390 × 844, 768 × 1024, 1000 × 600, 1000 × 700 and 1440 × 1000**. The short desktop layout now reflows inline after acceptance found a clipped gallery in the fixed scene. Reduced motion, global pause/resume and privacy-page back navigation passed. The run recorded zero application errors and zero network API requests. Screenshots and temporary verification scripts remain outside Git.

Independent source/browser review found no remaining release-blocking issue and confirmed reverse scrolling, inline motion-paused content, the 390-pixel reduced-motion layout and actual download. Static source connections also remain visible when resizing from desktop into the inline layout.

An initial complete root run recorded 470 passes, one local test-service connection reset in an existing offline-outbox test and one existing optional skip. The clean complete serial rerun passed **471 tests with zero failures and one existing optional skip**. No native source changed; no native build, physical-device, Safari/Firefox or exhaustive screen-reader acceptance is claimed. All tests run locally without paid GitHub Actions.

## Earlier published iteration

The preceding four-chapter homepage was published from `c78c36d` as Worker `a1219ed6-c877-4ce3-bad1-5dcd6fbac8fc` and passed public browser/HTTP acceptance. It preserved source inspection, outline edits/downloads and isolated sample routes. Those results describe the earlier presentation, not evidence for the new scroll-led runtime.
