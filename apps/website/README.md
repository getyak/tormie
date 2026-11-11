# Tormie public website

An independent public marketing website for Tormie’s TestFlight stage. The application’s private service, identities, records and release audience are separate.

## Run and verify

```sh
npm ci
npm run dev
npm test
npm run build
```

The Vite development server shows the experience; the built Cloudflare assets/Worker are authoritative for directory URLs, response headers and the application endpoint. `src/scene.js` is a progressively loaded original Three.js paper sculpture. The image fallback and all semantic content remain usable without WebGL. A visible control and system reduced-motion preference govern animation. The audio sample is synthetic system speech; all note/conversation examples are fictional and local.

## Interactive playground

The homepage embeds `/playground/` with independent Web and Mac sessions. Web builds the existing `apps/web/workspace.mjs` client; `vite.config.js` adapts only public-sample presentation, original asset references and the outbox namespace. `src/playground/sample-api.mjs` replaces fetch before that client loads, implements bounded in-memory records/messages with immutable versions and idempotent mutations, and refuses all unsupported or external requests. It reuses the service's pure tag parser. No service worker or real account is initialized. Saving and searching work; all replies are explicitly scripted. Session records reset on reload; any transient outbox uses a website-specific IndexedDB namespace.

The Mac surface is a browser recreation of the capture-first local Mac prototype, not an embedded native process or public Mac release. It supports text capture, search, original inspection, deliberate scripted analysis and per-original interpretation corrections/drafts retained within the session. Platform switching and expanded presentation keep each frame mounted; choosing another example or resetting explicitly starts fresh.

Only the exact `/playground/` and `/playground/index.html` documents allow same-origin framing. Their production CSP forbids network connections and form submissions. Other documents retain frame denial. The public invitation form is outside the playground and continues to submit only its consented contact fields to the independent website intake.

`public/assets/companion*.webp` are optimized derivatives of the selected generated brand assets in `design/assets/tormie`; the source images are preserved. `social-card.png` retains the existing icon artwork. No template code, third-party product artwork, personal photographs or application records are imported. Product-template research informed presentation pacing; the page and sculpture are original implementations. Three.js and GSAP remain dependencies under their respective upstream licenses; no repository license is selected by this work.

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
- [GSAP](https://gsap.com/)
- [Product-template reference](https://www.framer.com/marketplace/templates/cofounder/)

A source build, local synthetic API result, public domain/TLS result, actual applicant use and TestFlight invitation are distinct evidence.
