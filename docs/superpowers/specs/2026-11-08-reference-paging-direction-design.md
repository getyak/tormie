# Reference and page direction

Status: owner-requested correction, November 8, 2026. Supersedes the November 6 trailing-Reference direction; verification is recorded separately.

## Intent

In the English/Chinese left-to-right workspace, a leftward drag beginning on a closed Notes card must interactively page to the conversation. A rightward card drag reveals Reference; a full native swipe may invoke it once. The previous trailing action consumed the page gesture and required users to discover the narrow card-free gutters.

## Choice and boundaries

Use SwiftUI's native leading swipe action and invert the existing direction-only row priority policy together. Keep native reveal, full-swipe thresholds, cancellation and animation. A revealed action retains both directions so that the reverse drag closes the action before another gesture pages. Semantic leading mirrors with the existing layout-direction environment.

Retaining the trailing action would retain the conflict. A custom distance threshold for Reference versus paging would give one gesture two meanings and duplicate native cancellation. Neither is needed for the requested direction correction.

Keep explicit navigation, gutter paging, long-press/menu/accessibility Reference, exact-version unsent sources and existing drafts. Referencing must not create a message, start AI or alter an original. Chat's own leftward time/Reply gesture and rightward return-to-Notes gesture remain unchanged. This change does not publish a service or TestFlight build.

## Verification

First observe the updated pure direction tests fail on the old code. Then run the native host suite, UIKit delegate tests, production Simulator build and focused synthetic UI cases for card-origin/gutter paging, short cancellation, closing a revealed row, partial Reference and repeated full Reference. Retain before-release movement, source identity, draft preservation and unchanged message/run/provider assertions. Actual RTL rendering, physical-device feel and VoiceOver speech require separate evidence.
