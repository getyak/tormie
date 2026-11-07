# iPhone presentation and motion — November 7, 2026

Status: public website refinement deployed and verified. [View the capture chapter](https://tormie.com/#why).

The owner requested an elegant iPhone presence with a stronger motion-design treatment. The folded-paper hero remains; the capture chapter now presents an original illustrated graphite iPhone, subtle rim highlights, a Dynamic Island silhouette, a glass capture dock and separate paper fragments. The phone settles from a three-quarter pose toward the visitor while scrolling, with restrained fine-pointer depth. It introduces no native application feature or hardware claim.

## Behavior and boundaries

The screen retains the existing synthetic Voice/Text/Photo panel. Its three dock controls switch the same examples as the external tabs, and the existing synthetic voice sample remains playable. The device illustration is explicitly labeled. No microphone, camera, model, private service or personal record is used. The application form, database, DNS bindings and private native app are unchanged.

Scroll transforms live on `.iphone-lift`; pointer response lives on `.iphone-tilt`. Screen content is composited as one hit-testable face; decorative device layers do not intercept button input. Pointer movement pauses while a visitor aims at a control. Pause, system reduced motion and hidden-page handling remove active phone motion; page-history restoration creates a fresh, cleaned-up controller. Touch scrolling is never intercepted.

## Actual verification

- Production build, JavaScript syntax, repository checks and whitespace checks passed.
- Website Worker suite: **13/13 passed**. Complete serial root suite: **464 total, 463 passed, zero failures, one optional private-resident-overlay skip**. Native source was not changed, so no new native or TestFlight build was performed.
- Real browser inspection covered the desktop composition and actual **320/390 CSS-pixel** widths. Both narrow document widths matched their viewports. A rim/power-button overflow was corrected by fitting the narrow device geometry, rather than hiding the entire page’s overflow.
- Unforced dock clicks switched Photo and Text; keyboard Photo→Voice wrapped correctly; voice playback showed the actual Pause state. The external tabs and phone dock stayed synchronized.
- System reduced motion was emulated through the browser developer interface: both phone transforms were `none`, and Photo remained operable. Explicit Pause produced the same static presentation. Temporary media/viewport overrides were reset.
- Independent review found a shared `data-capture` selector collision. The device state moved to `data-capture-mode`. Actual browser hit testing additionally exposed a transparent 3D parent intercepting controls; the compositing/input fix was verified with ordinary clicks, not forced events. The front paper was moved clear of the dock. Final targeted independent review found no remaining P1/P2.
- Live canonical HTML contained the new device and isolated state attribute, and both new production bundles returned successfully. Real public-browser Photo/Voice switching passed, the application form initialized enabled, and the accepted flow produced no console warnings/errors. `www` and HTTP retained **308**; the intake read guard retained **405**. No applicant row was read, added or deleted for this presentation-only refinement.

Runtime source: `eb1e7dc0fab5bd5fdfbd41bb7aadc2c4a34d13ae`. Cloudflare Worker version: `4c0ee423-ea34-41fc-9b58-ff85f2aaaaa1`. Later documentation-only commits do not alter the deployed assets. Account configuration, credentials, operational outputs and screenshots remain outside Git.

The device is a website illustration, not a screenshot of a freshly accepted native build. Physical iPhone/Watch behavior, touch-to-photon latency and native distribution remain separate evidence. The previous [website launch record](website-2026-11-07.md) retains the original intake and domain acceptance.
