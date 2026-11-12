# Platform access page

Status: local design and implementation direction requested by the owner on November 12, 2026. Public deployment and app distribution are separate operations.

## Intent and constraints

Make the existing platform support discoverable without traversing the homepage's continuous film. Refer to the information architecture of [Claude's download page](https://claude.com/download): a clear acquisition entrance, desktop/mobile groups and explicit platform actions. Retain Tormie's existing paper, ink and sage palette, system typography, actual synthetic interface captures and continuous homepage demonstrations.

Only the iPhone invitation intake is public acquisition. Mac is a private preview with no public installer; Web and Mac public demos are isolated browser examples. Watch requires the paired iPhone app. No native Windows, Linux or Android app is advertised. Do not add a release date, public TestFlight link, automatic invitation or new collection of contact data.

Current native build floors are iOS 26 and watchOS 26, read from `apps/ios/project.yml`; display those next to the respective access paths. The Mac browser example does not imply a portable/notarized native release.

## Approaches

- Expand only the homepage: least navigation, but acquisition still sits among long scroll demonstrations.
- Add a focused `/download/` page: directly linkable and lets each platform explain its actual access path. Selected as the implementation judgment under the owner's instruction to proceed when the goal is clear.
- Replace the homepage with a download page: discards the existing accepted source-to-outcome story; rejected.

## Layout and behavior

The homepage header and footer link to Platforms, and its mobile-visible primary action becomes Get Tormie. The new page has a short centered introduction, iPhone beta and browser-demo actions, a four-platform anchor navigation, two desktop cards, two mobile cards, an explicit other-device boundary and native disclosure FAQs. Desktop cards share a common visual baseline; small screens stack them. Platform state and actual destination are always visible. No dependency, account, private service, capture or model request is added.

Use `#f4f2eb` paper, `#253f34` ink, `#294f3c` action, `#e9eddf` sage and `#d3d8c9` dividers. Use system sans, 37–78 px hero type, 25–27 px group headings, 13–16 px body. Keep action text concrete. The screenshots carry their existing fictional content, with an explicit sample label. The page is semantic static HTML and works without JavaScript; system reduced motion disables smooth anchor scrolling.

## Verification

Check the rendered page at 1440, 1024, 768, 390 and 320 px; exercise platform anchors, disclosures, demo links and the existing invitation entrance. Check static/no-JavaScript and reduced-motion reading, image decoding, overflow and browser errors. Run website build/tests, repository checks/tests and the existing homepage scroll acceptance. Keep screenshots and temporary verification outside Git. Local website verification does not verify real installation or invite delivery.

## Actual local acceptance

The production website build and all 32 website tests passed. Repository source/resource/document checks passed, including the full `npm run check` before the final copy adjustment. Regular Playwright was used because the Browser plugin skill was unavailable; the separate computer-use reference-tab attempt timed out. The official reference was subsequently inspected with a local browser capture.

All five viewport widths passed page identity, meaningful content, image decoding, absence of horizontal overflow/error overlays, four platform anchors and disclosure interaction. A 320 px illustration/text collision was corrected and verified with at least 8 px clearance. The Mac/Web demo destinations rendered their actual sample records. The iPhone link reached the existing form, the homepage primary returned to the new page, and no form was submitted. The page and its disclosures work with JavaScript disabled; reduced motion disables smooth scrolling. No browser runtime errors or network API requests were observed in this flow. Existing homepage forward/reverse wheel acceptance passed at 1440×900 and 390×844.

The repository-wide `npm test` run was interrupted before a final summary and had failures in session recovery, two waveform checks and editor persistence. The two waveform checks and editor test passed on isolated serial rerun (3/3). A separate full client-parity rerun still failed browser reload/session recovery and subsequent Mac-helper recovery, with a load timeout and connection reset. These application paths were not changed by this website work; the evidence does not establish a clean full-suite result or the cause of those failures.

Screenshots and temporary logs are outside Git. No service, DNS, website publication, installer or TestFlight audience was changed.
