# Tormie public website

The public website for Tormie. The production Web entry is app.tormie.com. Native and programmatic clients use api.tormie.com. The homepage and download page check one cookie-backed signed-in status bit for their Web entry link. The status response contains no account or note data.

## Run and verify

Run these commands from the repository root with Node 22 or later. The Web demo uses the shared assistant UI bundle.

```sh
npm ci
npm run build:chat
cd apps/website
npm ci
npm test
npm run build
npm run test:scroll  # requires Playwright Chromium
npm run dev
```

The Vite development server shows the experience. The built Cloudflare assets/Worker are authoritative for directory URLs, response headers and the application endpoint.

## Homepage and story

The homepage pairs a fictional Kyoto chat with an illustrated riverbank. The original photos, the shorter plan, the explanation and the source dialog work independently of scroll position. A keyboard-accessible viewer, offline gallery export, device tabs, FAQ and the TestFlight form follow. The gallery always shows the complete three-frame essay. Newsreader and DM Sans are served locally with their OFL licenses. The public Web entry still uses the signed-in status bit.

The longer scroll film is available at `/story/`. `src/film-world.js` progressively loads the original Three.js paper companion behind the continuous DOM film. `src/memory-field.js` renders five edge cards: multilingual text, a static voice waveform, a photograph, a video poster and a place. `src/memory-motion.mjs` drives their position, angle, size and emphasis from the same reversible scroll position as the foreground. The writing/connection chapters show an exact preview of their synthetic original; the picture chapter highlights the same photograph as its foreground print. The focused card stays stable while other cards update every 1.55–1.95 seconds during idle, with a 160 ms exit and 240 ms entrance (280 ms spatial settling). Main-film scroll travel is 290svh; the platform relay travels 300svh. These authored synthetic examples reuse only the public generated Kyoto photographs; they play no media and request no location or account data. Hidden/offscreen work pauses and pending replacements are cancelled on teardown. Interrupted chapter selections resume when visible. The DOM cards and foreground story work without WebGL. The existing visible motion control and system reduced-motion preference select the static story layout. The audio sample is synthetic system speech; all note/conversation examples are fictional and local.

For a local workspace handoff, start the account service with `TORMIE_LOCAL_SERVICE=1 TORMIE_PORT=18481 TORMIE_WEBSITE_PREVIEW_URL=http://127.0.0.1:8374`, then start Vite with `TORMIE_WEB_PREVIEW_URL=http://127.0.0.1:18481`. This points the development site at the local Web session.

## Platform access

`/download/` is the public platform overview. It links directly to the notarized Apple silicon ZIP and checksum, the region-neutral App Store listing, the Web workspace and the optional beta request. The Watch app requires the paired iPhone app. The Web gallery uses captures of the real desktop client with a disposable synthetic workspace, the three website photo essay images and a scripted conversation. The expandable Windows example is text, not a native screenshot. The Windows 11 x64 preview links directly to its installer and SHA-256 file. The Worker reads the Windows release manifest and redirects to a versioned GitHub release. The page works without JavaScript. See [the design](../../docs/superpowers/specs/2026-11-12-platform-download-design.md).

The Mac previews on the homepage and download page show native 0.2.41 (168) windows at 900 × 564 and 558 × 538 points. The Story uses the wide capture. Both were captured at 2× with the same fictional note, website photos and synthetic audio in an isolated copy using a local fixture server. When refreshing them, check that the full card and playback waveform are visible, update the intrinsic dimensions in both pages and keep the enlarged view linked to the full window.

## App privacy and support

`/app-privacy/` and `/support/` are public, script-free static documents copied intact from `public/` by the website build. They use the existing website privacy typography and colors, work without sign-in, and do not call the application service. `/privacy/` continues to cover only the website demonstration and TestFlight invitation form, with a link to the separate app policy.

The app documents describe the production 1.0 privacy/account controls and owner-managed Singapore service. Verify matching app behavior, production backup policy and public HTTPS reachability before publication. See [the App Store materials and release gates](../../docs/app-store-listing-2026-11-13.md). Adding these documents does not establish Apple approval or public availability; the marketing site’s TestFlight copy remains unchanged.

## Interactive case and sandbox

The optional story is one continuous, reversible scroll film, starting with two imported notes and continuing through a new thought, source connections, selected context, Tormie’s reply, illustrative Claude captions and an illustrative Codex gallery. The same foreground objects move through the sequence. Scroll drives position, perspective, scale, writing, source threads and gallery assembly rather than switching complete static panels. Chapter buttons jump within the example, and the reply sources open their exact fictional originals. The story follows native scrolling in either direction.

`src/main.js` mounts the controller from `src/scroll-story.js`. `src/film-motion.mjs` samples continuous numeric tracks independently of the renderer; its tests check continuity, reversibility and valid desktop/phone coordinates. `src/film-world.js` owns the progressive WebGL depth field and resource lifecycle. Desktop and phones animate with distinct compositions; phone sources take turns in the foreground. Short landscape windows, reduced motion and global pause show the full sequence inline. Returning to animation restores the nearest reading chapter. The rejected memory-companion footer and former hero mode controls are removed.

`src/creative-package.mjs` owns the source/context/caption/gallery package and standalone HTML export. Exact fictional originals still come from `src/playground/story-data.mjs`. Desktop and phone visuals are decorative; complete source/reply/caption text remains in semantic order. The artifact link is outside hidden decorative content and keyboard focus reveals the final gallery. Claude and Codex remain authored handoff examples, with no real provider execution or automatic integration claim.

The former timed four-chapter case remains at `/playground/?story=1`, independently of the homepage. The instruction footer, redundant record-list headings and duplicate static conversation remain removed. See [continuous-film acceptance](../../docs/website-continuous-film-2026-11-11.md).

The homepage CTA opens `/playground/?platform=web&case=essay` with the three exact fictional notes and an editable, unsent question. The visitor must press Send. The other cases are `walk`, `read` and `make`. The Try a question action keeps existing drafts. The website uses local, authored replies only. A question can select a sample topic, request a shorter plan, ask for evidence or correct an interpretation. Inline links reopen the cited version. New and edited notes never receive a seed note’s interpretation. Reloading resets the example.

The independent `/playground/?platform=web` sandbox still builds `apps/web/workspace.mjs`; `vite.config.js` adapts the sample presentation, polling, original asset references and outbox namespace. `/playground/?platform=mac` is the labeled browser recreation of the local Mac prototype. Neither is an installable public Mac release. `sample-api.mjs` replaces fetch before any client loads, keeps bounded in-memory records/messages with immutable versions and idempotent mutations, and rejects unsupported/external requests. It reuses the service's pure tag parser. No service worker or real account is initialized. Session records reset on reload; transient outbox data uses a website-specific IndexedDB namespace.

Only `/playground/` and `/playground/index.html` allow same-origin framing. Their production CSP forbids network connections and form submissions. Other documents retain frame denial. The invitation form remains outside the case and submits only consented contact fields to the separate website intake.

## Deploy on Cloudflare

Use the existing authorized Wrangler login. Copy `wrangler.example.jsonc` to the ignored `wrangler.local.jsonc`, select the intended account outside Git and replace the D1 database ID with the separate website database. Keep those operational values out of source control. `WAITLIST_DB` must point only to this website database.

Create the database and apply `migrations/0001_early_access.sql` with Wrangler D1 migrations. Set `WAITLIST_SALT` through `wrangler secret put` using stdin; do not pass it as a command argument or commit it. It must contain at least 32 characters. Build the exact reviewed commit, deploy using the ignored configuration, then connect the root and `www` Custom Domains after checking for DNS/route conflicts. Static assets must use `run_worker_first: true` so canonical redirects and security headers apply. Root/www are the only intended domain changes; preserve unrelated DNS and mail configuration.

The example configuration is a template, not an instruction to deploy into an arbitrary account. Resource names and the public domains are not credentials. Confirm actual free-plan limits before changing capacity; this workflow does not create a paid plan or rely on GitHub-hosted deployment.

## TestFlight applications

The browser sends only `{email, consent:true, website:''}` to `POST /api/early-access`. The original examples and local corrections never enter this request. A successful response means the application was durably stored or already exists; no invitation or confirmation email is sent automatically. All active database administration remains private to the Cloudflare owner. There is no public application listing endpoint.

Stored fields are normalized email, creation time and consent version. Hourly anti-abuse buckets store only a keyed HMAC and count/expiry; duplicate requests count toward the five-per-hour limit. Later valid submissions delete at most 100 expired buckets at a time. Runtime SQL uses prepared statements and atomic D1 batches. Database/secret failure does not acknowledge successful storage. See `/privacy/` for the public explanation.

The owner can review applications or honor a privately verified removal request through their Cloudflare D1 administration, outside Git. Do not print or commit applicant exports, account-specific management URLs, secrets or application rows. Synthetic verification rows should be removed by exact test identifier after acceptance; never run bulk cleanup against real applicants.

## References

- [Cloudflare static assets](https://developers.cloudflare.com/workers/static-assets/)
- [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [D1 transactional batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
- [Three.js](https://threejs.org/)
- [Product-template reference](https://www.framer.com/marketplace/templates/cofounder/)

A source build, local synthetic API result, public domain/TLS result, actual applicant use and TestFlight invitation are distinct evidence.

## Public guides

The [Docs page](https://tormie.com/docs/) is rendered by Vite from the [public product guide](../../packages/knowledge/product-guide.mjs). Each topic is a stable section link. Search filters the rendered document locally. With JavaScript disabled the entire guide and its links remain available. The download page uses the same availability labels. Follow the [edition checklist](../../docs/product-help.md) when a client or access condition changes.

## Product tour

The homepage and project README link to `/watch/`. The full 5:08 tour has Mandarin narration, in-picture Chinese subtitles, an English track and chapter links. The poster and captions are in Git. Keep the MP4 out of Git.

`npm run build` retrieves the public 1080p master from R2 and verifies its length and SHA-256 before writing segments below the Workers asset limit. For a repeat or offline build, set `TORMIE_FILM` to the absolute path of the verified MP4. Preview playback with Wrangler locally after the build. Vite alone does not implement the media route. Confirm a seek across segments, a suffix request and an ordinary GET before publishing. The Worker serves the original bytes from same-origin static assets without a storage binding or an external player.
