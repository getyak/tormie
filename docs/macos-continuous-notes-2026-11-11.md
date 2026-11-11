# Continuous Mac note browsing

Date: November 11, 2026, Asia/Singapore.

The owner identified the manual Earlier notes boundary and requested continuous reading. The Mac client now requests the next page when the remaining distance is within one viewport, with a 600 px minimum lead. The existing batches and source/cache adapters remain unchanged.

The trigger runs after scrolling, rendering and resizing, so a short page can fill the viewport without another gesture. One request per reading context can be in flight. Existing record and player nodes remain mounted, and the existing visible-record anchor restores the same reading position. Quick note, inactive note surfaces, dialogs, composition and refresh/loading states suspend continuation. Ordinary notes, search results and service-backed tag scopes are covered; review mode remains finite.

A failed page retains the loaded originals and offers explicit retry. Non-advancing offsets and tag cursors enter recovery instead of repeatedly fetching the same page. Changing the search immediately invalidates the previous request and clears its continuation offset before the debounced first-page request. Workspace changes retire pending continuation state. Reading and pagination never authorize AI or transcription.

## Verification actually performed

- `npm run check`: passed.
- `npm test`: 814 discovered, 813 passed, one skipped, zero failures.
- Mac continuation, tag navigation, note reading/editing and scoped voice regression suites: 61/61 passed in Chromium and WebKit where applicable. Coverage includes three consecutive pages, duplicate-request prevention, exact mounted-node retention, less than 2 px anchor movement, explicit retry and delayed search results.
- Actual shared HTTPS service: verified the designated test email/session, created 65 uniquely tagged synthetic notes, and exercised the production `readTagPage` adapter with the real Mac browser client. Scrolling admitted pages of 60 and 5 without a button. The surrounding browser shell used synthetic fixture state; this was not a complete native sign-in walkthrough. Desktop and narrow screenshots contained only synthetic notes. All temporary notes were deleted and the temporary session revoked; no AI/ASR request was made.
- Local Mac preview: replaced only the three changed browser assets after checking their installed baseline hashes, retained the previous assets outside Git, re-signed and verified the existing bundle, and relaunched it. The running helper returned the exact updated client source and reported the designated test account signed in. Native window pixels and physical-device behavior were not independently accepted.

No Swift source, service schema, DNS, remote deployment or Apple distribution changed. Local screenshots, account metadata, credentials and temporary acceptance files remain outside Git.
