# Interactive website refinement — November 11, 2026

Status: published and verified on [tormie.com](https://tormie.com/#playground), following the owner's publication authorization and focused-case correction.

## Accepted public deployment

Runtime source: `c78c36d`. Cloudflare Worker version: `a1219ed6-c877-4ce3-bad1-5dcd6fbac8fc`. Later documentation-only commits do not change the deployed assets. The existing website Worker, independent invitation database and root/www bindings were reused; no private application service, DNS/mail configuration, native build or testing audience changed.

The final public-browser run passed the entire animated case, all four chapter controls, exact originals, result revision/edit/download, retained frame state through expansion/Escape, keyboard platform switching and 320/390/768/1440 layouts. Reduced motion remained operable. It recorded zero application errors and zero network API calls from the case. A separate 320-pixel check confirmed the complete three-shot outcome and revision control fit; screenshots remain outside Git. Homepage, playground and privacy returned 200, www/HTTP retained 308, and intake GET retained 405. No application was submitted and no applicant data was read.

Final website tests: **22/22 passed**; source checks and production build passed. The complete root serial run retained **471 passes, zero failures and one existing optional skip**. These are local test results, separate from the real public browser and HTTP acceptance; no paid CI ran.

Public acceptance caught automatic Cloudflare analytics injection conflicting with the unchanged restrictive CSP. HTML now preserves its cache policy and adds `no-transform`, which [Cloudflare documents as preventing automatic beacon injection](https://developers.cloudflare.com/web-analytics/get-started/). Live HTML confirmed no injected beacon. No analytics account setting or CSP network allowance was added. It also caught iframe interaction problems after native modal promotion; expansion now keeps the frame in its existing context with a fixed overlay, background inertness, keyboard containment and focus restoration. Normal unforced Edit clicks and the complete live regression passed after that correction. An initial network-idle navigation wait timed out; the accepted run waited for the actual interface instead.


## Focused case, following owner feedback

The homepage now tells one complete story: a saved idea for a photo essay, two selected earlier notes, inspectable source-based work and an editable/downloadable Markdown outline. Four chapter controls support direct navigation, finite autoplay, pause and replay. A ten-minute variation retains its own confirmed edits; returning to the full variation preserves its edits too. Slow iframe startup retains the visitor's requested chapter/playback intent. The original thought and cited versions remain unchanged.

The tutorial footer, visible list headings and old static conversation section were removed. The case window is capped at 1,120 CSS pixels with a 620-pixel desktop interior; mobile uses a single reading surface per chapter. It remains an explicitly labeled authored example, not a live-model or native-runtime claim. The direct Web and Mac sandbox routes remain available independently.

Updated acceptance: website suite **21/21 passed**; root source checks passed. A parallel root run hit a 30-second existing MCP-onboarding browser wait; the complete serial rerun passed **471 tests, zero failures, one existing optional skip**. Built-Worker browser checks passed the whole animation, source reads, saved-original invariance, smaller output, actual Markdown download/edit, pause/resume, expansion/Escape, platform keyboard navigation, 320/390/768/1440 layouts and reduced motion, with no application errors or network API calls. Independent review found delayed-load intent loss and variant edit loss; both were reproduced and corrected, then passed their browser regressions. The earlier acceptance below records the initial sandbox iteration.


## Visitor experience

The homepage now leads to an operable sample workspace before the existing iPhone chapter. Three fictional cases cover a walk, finding a place to read and developing an idea. Web and Mac tabs retain separate mounted sessions; expanding the workspace uses the same iframe nodes and preserves unsent drafts. Reset and example switching deliberately start a fresh session.

Web uses the repository's actual account client with a website-only synthetic transport. Visitors can save text, search, follow Unicode/hierarchical tags, inspect originals/versions, attach an unsent reference and explicitly send a message. Replies are labeled scripts. Save feedback is an explicit, default-off example option. Public sample adaptations change labels, companion asset paths, the outbox namespace and unnecessary peer polling; the private client source remains unchanged.

Mac is explicitly a browser recreation of the capture-first local prototype. It supports capture, search, original inspection, deliberate scripted analysis and correcting an interpretation. Confirmed corrections and unfinished correction drafts are retained by original ID/version within that example session. It is not a native process, an installable Mac release or evidence of current native acceptance.

The paper-world hero now offers three deliberate modes and visible source threads. Selecting a paper note through Three.js raycasting opens its matching example. Clicks are distinguished from drags; ordinary example buttons provide the same content without WebGL. Medium-width iPhone presentation reflows to avoid the rotated device crossing the viewport edge. Section introductions remain readable while their optional entrance motion settles.

## Boundaries

All initial records, replies and audio remain synthetic. User-entered text is handled only inside the example session. The preview replaces fetch before the Web client loads and never falls through to a network transport. Production CSP additionally sets `connect-src 'none'` and `form-action 'none'` on the exact playground documents. No microphone, camera, filesystem, provider, private account or application service is accessed. No service worker is registered. Temporary queued originals use the website-specific outbox namespace; sample records reset on reload.

Only `/playground/` and `/playground/index.html` permit same-origin framing. Other documents retain frame denial and the existing permissions policy. Invitation fields, consent, independent database and intake handling are unchanged. Browser acceptance created no applicant row and sent no email.

## Verification actually run

- Website suite: **19/19 passed**, including idempotent local saves, old-version reads, explicit scripted feedback receipts, Unicode/hierarchical tag updates, the existing intake behavior and the exact framing boundary.
- Repository `npm run check` passed. Complete root suite: **472 total, 471 passed, zero failures, one existing optional private-resident-overlay skip**. No native source changed or native build ran.
- Production Vite build and whitespace checks passed. The existing Three.js chunk remains progressive (about 153 kB gzip); the sample workspace/CSS load separately from the homepage. The bundler reports its existing large 3D chunk warning.
- Browser plugin was unavailable; local Playwright Chromium exercised the actual built Cloudflare Worker, with production response policies. Verified save/search/tag filtering, unsent exact-version reference, deliberate Send, explicit save feedback, Mac capture/analysis/source/correction, retained correction drafts, platform keyboard wrapping and expanded-view Escape with unchanged drafts.
- Homepage, Web frame and Mac frame had no horizontal overflow at **320, 390, 768 and 1440 CSS pixels**. Reduced motion retained capture controls; a WebGL-disabled browser retained the image fallback and functional Mac sample. Privacy navigation/back remained usable. An actual raycast click on a 3D paper note selected the reading example.
- The accepted browser run reported **zero application errors and zero network API requests**. Headless GPU readback emitted graphics-driver performance warnings during screenshots; these are not an application console-clean claim.
- Independent source/browser review identified a platform-selector collision, missing save-feedback message, discarded Mac corrections and incomplete tag parsing. Each was reproduced, corrected and checked by a failing-then-passing unit or browser regression. Screenshots and temporary verification scripts remain outside Git.

No public deployment, native distribution, real-model response, physical-device interaction, Safari/Firefox acceptance or exhaustive screen-reader certification is claimed. Local tests are not GitHub Actions results; this task used no paid CI.
