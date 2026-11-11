# Continuous website film — November 11, 2026

Status: implementation complete and locally verified; publication pending. Publication remains authorized. This replaces the earlier six-panel presentation following the owner’s rejection of its static appearance.

## Experience and implementation

One persistent full-viewport stage follows import → new thought → earlier sources → selected context → grounded reply → illustrative ChatGPT captions → illustrative Codex gallery. The actual note objects travel through the scene. Scroll position continuously controls their spatial poses, word reveal, thread drawing and gallery assembly. There are no complete-panel switches, chapter buttons, autoplay waits or wheel interception. The guide shows where the film is going. The rejected “A memory companion / Made to make room for you” footer and old hero mode controls are removed.

Foreground text remains DOM content with CSS perspective. A progressive Three.js paper field supplies depth and slight idle movement, rendering more frequently during active scrolling and slowing when idle. It stops offscreen, in background tabs and on lifecycle suspension. Reduced motion and short landscape windows receive all chapters inline, with no WebGL requirement. Mobile also animates, with earlier notes taking turns in the foreground so their text can be read. Resuming animation restores the nearest inline reading chapter.

Visual clones are hidden from assistive technology; the complete originals, reply and captions stay in semantic order. The artifact link remains accessible and keyboard focus shows the finished gallery. Downloaded HTML contains the same captions and exact original sources, with no script or remote asset dependency.

The device chapter, independent Web/Mac sample routes, invitation form, website database, restrictive response policies and private application boundary remain separate. All case content is fictional. ChatGPT/Codex scenes are illustrative handoffs; no provider, account, private service or filesystem is used by the film.

## Verification

Website tests: **27 passed**, including continuous/reversible pose sampling, finite viewport coordinates, non-overlapping stopped headings and the existing source/export, synthetic-client and Worker tests. Source checks and build passed. The progressive Three.js chunk is about 133 kB gzip; the bundler retains its large-chunk warning.

Browser plugin unavailable; acceptance uses local Playwright against the actual built Worker. Frame review caught and corrected an old hero variable aborting later initialization, CSS3D child-centering cuts, a misleading folder depth intersection, text overlap on narrow phones, original sheets piercing selected context and reading-position loss when restoring animation. Focused mobile notes now enter sequentially; context waits until the last source has been read. Each card is independently composited, while perspective remains active.

Built-Worker browser checks passed focused-object bounds and heading separation at 1440 × 900, 1000 × 700, 768 × 1024 and 390 × 844; a subsequent 320 × 667 run passed after short-phone corrections. The complete narrow-phone run also passed native wheel motion, persistent object identity, forward/reverse seeking, idle stability, exact originals, short-window reading restoration, reduced motion, pause/resume, keyboard positioning and an actual HTML download. Wheel sampling observed 59 distinct foreground transforms across 61 rendered frames. The case made zero network API requests and emitted zero application errors. The invitation handler was separately checked with a browser-only intercepted synthetic response, producing no server write. Independent review also checked WebGL-disabled fallback.

Root serial regression passed **471 tests, zero failures and one existing optional skip**. Source checks, production build and whitespace checks passed. A recorded browser scroll also exercised persisted page-transition event handling: the paper renderer was disposed and remounted once, with no duplicate foreground objects or application error. This event test is separate from an actual browser back/forward-cache certification.

Final layer acceptance samples each visible paragraph/definition line with the browser’s actual hit stack, requiring the focused object to be in front. It passed for all seven focus objects on 320 × 667 after floating photographs were placed behind the reply and captions. Independent review confirmed the final third caption is fully readable and reported no remaining release blocker. Headings have disjoint reveal ranges, tested at 1,401 stopped positions, so stopping mid-transition does not layer titles.

Public publication results are recorded after they complete. Screenshots, motion recordings and temporary scripts remain outside Git. Local and public evidence, authored illustration and actual provider/native execution are distinct. No native build or physical-device acceptance is claimed.
