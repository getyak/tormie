# Tormie public website

Date: November 7, 2026. Owner request: complete an expressive, contemporary official website with dynamic interaction and 3D, then connect the Cloudflare domain and deploy. Owner clarification: visitors should both try an interactive demonstration and request early access; the product is already in TestFlight testing.

## Direction

An original paper-world product story: warm paper, deep ink, sage light and the selected folded-paper companion. Large editorial typography meets a real interactive Three.js sculpture, spatial note fragments and scroll-linked unfolding. This public marketing surface can be more expressive than the quiet application reading surface. Keep a strong readable still composition when motion/WebGL is unavailable.

Considered approaches: a Framer product-template adaptation (quick but constrains the bespoke paper narrative and deployment portability); a heavy film-style cinematic site (expressive but slow and inaccessible as the only explanation); selected original lightweight 3D storytelling with real semantic HTML, a local interactive demo and a functional early-access form. Template research informs pacing and layout, not copied branding or unlicensed source.

## Visitor journey

1. Hero: “Your life, in good company.” A 3D folded-paper companion and original notes respond to pointer/drag and a bounded unfold action. Direct links lead to an on-page demo and TestFlight application.
2. Capture: voice-first origins plus text/photos/files are illustrated with explicitly synthetic examples.
3. Return: an operable demonstration switches a source note and a clearly labeled example interpretation, opens exact original context, and allows correction of the example. No input goes to a model or private product service.
4. Principles: originals stay original; interpretations can be inspected and corrected; tools require deliberate permission. Do not imply end-to-end encryption, universal offline recovery, production readiness or public App Store availability.
5. TestFlight: email application with explicit consent and real durable storage in a separate Cloudflare D1 database. No private-app records, authentication or audience changes. Confirm submission only after server acknowledgement; duplicate submissions remain neutral.
6. Footer: privacy explanation, motion control, brand and platform status. No invented testimonials, user counts or claims.

## Implementation decisions

Isolated `apps/website/`: Vite static build, Three.js scene, GSAP scroll transitions and native responsive HTML/CSS. One website-only Cloudflare Worker serves assets and the waitlist endpoint. Public `tormie.com` and `www.tormie.com` use Cloudflare Custom Domains after inspecting existing DNS/routes; preserve unrelated subdomains/MX/TXT/mail settings. Reuse existing authenticated tooling. Free services only; no paid templates, plan upgrades or GitHub-hosted deployment dependency.

Keep secrets, account IDs/administration URLs, application emails and operational exports outside Git. Bind D1 through deployment configuration, use prepared queries and same-origin JSON-only submissions, bounded bodies, honeypot and server-side throttling; store no original note or demo text. Do not send email automatically. No public listing of applicants. Browser demonstrations are transient and marked synthetic; never request microphone/camera permission.

## Acceptance

Desktop and mobile visual inspection, working keyboard navigation, native form validation and failure/retry behavior, reduced-motion/static fallback, no horizontal overflow, bounded rendering work and offscreen/hidden pause. Exercise worker validation, consent, duplicate, oversized/cross-origin and rate-limit paths with synthetic tests. Build/deploy exact committed source; verify public HTTPS, core assets, form storage and canonical redirect. Report local/provider/domain/production evidence separately.
