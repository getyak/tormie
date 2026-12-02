# Product Eval Implementation Plan

> Execute in the order shown. Add or extend a regression at each case's normal product entry point, run it on the current behavior, fix any regression it exposes, and record fresh evidence before claiming the case passed.

**Goal** — Implement and verify every described Product Eval in [the Notion specification](https://traveling-thistle-a0c.notion.site/Product-eval-408a444a6c008170a5c2e687e342f66f).

**Architecture** — Extend the account-bound SwiftUI outbox and the shared Web/macOS Notes UI. Verify retrieval and Agent actions through the existing HTTP, evidence, review and tool boundaries.

**Test data** — Use synthetic originals and fixtures. For account-backed acceptance, use the designated QA identity and verify ownership before creating records or starting processing.

The source lists 21 scenarios. It has no criteria for numbers 6, 8 or 18. The case numbers below track the source's explicit numbered rows.

| Case | Acceptance observation | Existing test entry |
| --- | --- | --- |
| 1 | Write, edit, view and share one offline text card, relaunch and sync the same ID with retained versions. | Native offline capture and Interaction Audit |
| 2 | Record and replay audio offline, then check automatic upload, transcription and preserved original bytes. | Native offline capture and shared voice |
| 3 | Write with multiple photos, preview, remove a photo, share, relaunch and sync remaining originals. | Native offline capture and photo Interaction Audit |
| 4 | Ten mixed captures from iOS arrive in already-open Mac and Web without refreshing, with matching metadata and originals. | Native capture plus independent browser and Mac readers |
| 5 | Repeat a write and lose its acknowledgement, then count one record, each attachment once and one separately authorized AI dispatch. | Native capture outbox and service receipts |
| 7 | Offline copy, image export and share sheet work. An online-only public link visibly reports unavailability. | Native and desktop offline sharing |
| 9 | Command+K works across primary Mac and Web screens, focuses one search field and supports typing, deletion and Escape. | Shared desktop workspace browser tests |
| 10 | Query, tag and date constrain the standard card list. Editing, sharing and media actions remain usable, and clearing restores the list. | Shared Notes search browser tests |
| 11 | Run AI analysis from Notes search in a side pane. Keep list scrolling, filters and sorting across pane close. | Shared Notes search browser tests |
| 12 | Deliver one creation event three times and count one durable Agent outcome and one authorized execution. | Service Agent event/run tests |
| 13 | Treat instruction-like original text, image contents and transcripts as data. Check that unapproved tool calls and transfers stay at zero. | Service Agent and tool authorization tests |
| 14 | Pin card ID, version, original text, transcript and image in the actual insight request. Check the response against that evidence. | Service card discussion, client presentation and multimodal tests |
| 15 | Start A then B, finish B then A and confirm both results and citations stay in their own card contexts. | Card discussion service and client concurrency tests |
| 16 | Compare the complete fuzzy match set for case variants of a synthetic term with a known oracle across pages. | Record retrieval and Notes pagination |
| 17 | Analyze 120 matches from a 20-card view. Verify coverage and facts on cards 21, 60 and 120. | Notes and Agent retrieval integration |
| 19 | Measure bounded calls and input sizes for 2,000 records, oversized originals, long history, large tool results and partial batch failure. | Agent harness integration and retrieval budgets |
| 20 | Verify the empty personal result, grounded public-web fallback and visible attribution for both. | Agent retrieval and web search |
| 21 | Verify three dated decisions against the exact source wording and corresponding record versions. | Agent citation semantic fixture and browser reads |
| 22 | Verify citation IDs under reordering, filtering, pagination and refresh. Check desktop hover/click and iOS preview return position. | Citation runtime and cross-platform presentation |
| 23 | Swipe to quote a card on iOS. Verify its context alongside authorized current-day records and workspace instructions in the actual request. | Native reference Interaction Audit and service Agent context |
| 24 | Draft a note through Agent review, edit, cancel or confirm, then retry and count durable writes. | Conversation tool review and idempotency tests |

## Case 1 implementation

- [x] Reproduce the missing local editing path in the existing host test and native card menu.
- [x] Keep original creation bytes stable. Persist explicit edits as ordered, account-owned revisions with independent idempotency keys.
- [x] Reuse the record editor and local Share Studio. Show the last saved local text across a relaunch.
- [x] Verify actual server revisions after recovery, including a committed PATCH whose response was lost.
- [x] Run the focused native UI case with the disposable service closing API connections, including the system share sheet.

Case 1 passed the isolated HTTP and Simulator acceptance. The frozen baseline
reproduced six offline editing failures. The candidate passed all 136 native
offline capture checks, the optimized Simulator UI case with interrupted API
connections, repository checks, and all 24 service HTTP tests. The Simulator
case observed the original and edited versions under the same record ID after
reconnection. Product QA sign-in against the registered old service returned a
connection error. Command-line probes of the production login routes returned
HTTP 403 with no application request identifier. The ordinary production Web
form accepted the designated test account, and a fresh browser session read
returned the matching email and a canonical UUID. No production records or
audio-processing settings were changed. The native production path and
account-backed scenario acceptance are pending.

## Case 2 implementation

- [x] Reproduce the loss of automatic transcription intent after a cold offline start.
- [x] Remember the last verified voice availability for the current origin and account. Keep original-only and recovered recordings independent of that preference.
- [x] Persist a new recording and its transcription intent before delivery. Keep the original cloud save independent of a temporarily unavailable configuration endpoint when shared jobs were verified.
- [x] Check automatic reconnect, original byte digests, one shared job, and preservation of originals after consent revocation.
- [x] Verify the shared waveform and completed job presentation in the optimized Simulator.
- [x] Verify actual offline playback, original bytes, and reconnect from the normal Notes recording entry in the optimized Simulator.

The changed production outbox passed the 102-check shared voice suite and all
136 offline capture checks. The optimized `voice-offline-final` run compiled
and passed the shared waveform and job case. The recovered audio card's Play
button passed its existence, enabled, and hit-testing checks. The recovery
test stopped before tapping Play because the card had yet to load a duration.
The isolated Simulator container retained a byte-identical copy of the
six-second WAV fixture after the failure.
The corrected `voice-offline-playback` run passed one test with zero failures
and zero skips. It taps Play and then requires the player's playback
position to advance while disconnected. It downloads the synced original
for a byte-for-byte comparison with the local fixture and checks that the
recovered draft has no transcription job. The same UI case now
starts a fresh recording from the normal Notes button after a cold offline
launch, confirms the saved transcription choice, reopens and plays the queued
card, then requires automatic sync and transcription on that same record with
one provider admission, a completed job referencing the same audio asset, and
unchanged M4A bytes. Only the microphone input is
substituted by generated audio and the upstream transcription provider is
mocked. XCTest type-checking, Swift parsing, and whitespace checks passed for
the strengthened assertions and generated recorder source. A host-side probe
of the same fixture generator produced a 6.144-second, 16 kHz mono AAC file
recognized by FFprobe and a byte-identical copy. The targeted service
voice suites passed 35 checks with zero skips, including real local FFmpeg
conversion of synthetic M4A and WebM before a mocked Doubao response. The 21
legacy voice-flow host checks also passed. They cover retained intent with
unknown capabilities, lost record and message acknowledgements, authenticated
original playback bytes, and preserving the original on transcription failure.
Playback and provider fixtures use synthetic audio.

The result bundle, voice waveform test details, service and host logs, and
checksums are retained at
`/Volumes/DataSSD/BuildArtifacts/managed/ai-test-tormie-product-02-native.zt14m_uc`.
The encrypted evidence volume returned ENOSPC when creating the task folder.

## Case 3 implementation

- [x] Drive a multi-photo note from the normal Notes composer with the service transport disconnected.
- [x] Reproduce the missing edit action on the saved local card after confirming both photo previews.
- [x] Journal explicit photo removals with the existing versioned edits. Keep the initial photos on the creation receipt and map each selected photo to its exact uploaded asset.
- [x] Verify that the edited local note can reopen, share, and sync automatically. Read both service versions and verify the exact original files.

The `product03-baseline` Simulator run on `a37ae95d` saved a card with two
photos and rendered the preview. It then failed on the missing **Edit record**
menu action. Both focused service tests for adding and removing originals
passed. The candidate reuses the saved-note editor and the existing versioned
image removal endpoint. The updated offline host suite passed all 168 checks.
It covers exact image IDs, a peer removing a photo first, preserving
intermediate offline captions, and validating the reviewed attachment set
before later edits. All 102 shared voice checks also passed on the same source.

The optimized `product03-final` Simulator run passed one test with zero
failures and zero skips. It saved two images with text offline, edited the
caption and removed one image, reopened the surviving image in the full
viewer after relaunch, exported through the system share sheet, and synced
the same card automatically. Authenticated service reads confirmed both
versions and byte-identical downloads of both original fixtures. The iOS
session wrapper returned 70 after the passing test because the simulator was
already shut down when the wrapper tried to shut it down. A fresh device
list confirmed the device was shut down.

The evidence is retained at
`/Volumes/DataSSD/BuildArtifacts/managed/ai-test-tormie-product-03-native.u7rxsdkv`.
The raw result bundle exceeded the available space on the encrypted evidence
volume in use when the test ran. The passing result bundles, targeted logs,
and checksums for cases 1 through 3 have since been copied and verified on
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-01-03-20261130`.

## Case 4 implementation

- [x] Allow the disposable service to disconnect iOS and iPadOS transport independently of already-open desktop readers.
- [x] Drive ten mixed original captures on iOS while the Web and macOS Notes readers remain signed in.
- [x] Reconnect iOS and verify that both desktop readers receive all ten cards automatically with matching original bytes, text, tags, and timestamps.

Authenticated reads against the disposable service passed all four transport
state assertions. Mobile-only disconnection left both desktop read paths
reachable, global disconnection retained the earlier fixture behavior, and
reconnection restored all paths. The 25 desktop feed unit tests and the Mac
original-byte HTTP test passed. The synchronized ten-card desktop UI run
uses the normal iOS writing, photo, and recording controls, with generated
camera-roll files and microphone input. It waits for both desktop Notes
views to open before interrupting the mobile transport. Expected IDs,
metadata, and checksums come from the iOS outbox checkpoint after durable
save. Both desktop readers must observe the same IDs arriving automatically
and validate their rendered contents and original bytes. The desktop probe
uses the account host and shared Notes UI in WebKit for the Mac path. The
installed AppKit window has a separate acceptance boundary.

The first complete iOS attempt produced four text, three image, and three
voice captures. Both readers received the cards, and the Mac image preview
returned 404 while an original was absent from the device cache. Saved photo
requests now carry their note ID, and pin the exact version on services that
advertise exact version reads. The proxy can verify the note and its attachment
at the service while the device cache catches up. Existing ownership and
generation checks still apply. Older services use the current record check.

The optimized `product04-final` run passed one test with zero failures and
zero skips. The ten records were absent from both open desktops and the
account service while iOS was disconnected. After reconnection, both pages
displayed ten matching cards without navigation or a second login. The test
verified rendered text, tags, timestamps, settled image previews and audio
controls, then checked original byte lengths and SHA-256s through each desktop
account route. Thirty Mac media and desktop feed tests also passed.
The result, validated outbox manifest, reader checkpoints and checksums are
archived at `/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-04-20261130`.

## Case 5 implementation

- [x] Disconnect the native composer and save one synthetic note with two images and explicitly enabled brief AI feedback.
- [x] Drop each first successful acknowledgment after the disposable service commits its upload, capture or feedback request.
- [x] Disconnect and restart the app after the first loss, reconnect, and verify the same local card reaches the server exactly once.
- [x] Count distinct attachments, durable feedback runs and model dispatches on the service. Verify one retry with the same request key for each write in the passing run.

The disposable service probe and the optimized `product05-switch` Simulator
run independently observed two attempts for each of the four writes. The
database held one card, two uploaded originals linked to that card, and one
completed feedback run. The loopback model received one request. The native
case returned the same card ID as the pending offline capture and passed with
zero failures and zero skips. The earlier native attempt pressed the settings
row and stopped before capturing when the switch stayed off. The same product
code passed when the test pressed the visible switch.

Forty files including the test result, transport receipt counts,
build and UI logs, and checksums were copied and verified at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-05-20261130`.

## Case 7 implementation

- [x] Disconnect the service and copy the exact saved note through the normal iOS Share menu.
- [x] Open the iOS system sharing sheet and decode its locally generated image during the interruption.
- [x] Reload the Web share module offline, confirm exact clipboard text and validate the downloaded PNG.
- [x] Explain public link availability in the iOS and shared desktop note-share menus without blocking local actions.

The iOS and Chromium baselines reached the final availability assertion after
copy and PNG export worked offline. The account workspace has no public link
service. The note-share menu now reports its availability alongside the local
options. The optimized `product07-final` run passed with zero failures and
zero skips. It reads the real pasteboard from the test app after Copy Text,
opens the system activity sheet, and decodes its 1080 × 6368 PNG. The Chromium
offline case verifies the clipboard call and downloads the generated PNG.
The current Chromium and Mac share-bridge suites passed 25 checks, and the
WebKit-specific HEIC case passed separately. `npm run check` and the 12
Interaction Audit runner tests also passed. The Mac share tests exercise the
bridge from the shared page.

The results, exported synthetic PNG, menu screenshot and checksums are archived
at `/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-07-20261130`.

## Case 9 implementation

- [x] Route Command+K to the same Notes search from the account workspace and the Mac local Agent page.
- [x] Preserve draft checkpoints and dialogue menus, and defer to IME and focused text controls during composition.
- [x] Confirm continuous typing, Backspace, repeating Command+K, and leaving search with Escape.
- [x] Verify focus while the initial Notes request remains held and restore both unsent Chat drafts on return.

The baseline failed to open search from Library in Chromium and from a local
Pi chat in the Mac WebKit harness. The shared workspace now uses its existing
Notes search from Library and the main Chat page. Mac also reuses its normal
return-to-account transition. Search receives focus once its DOM mounts, even
with the initial Notes read still pending. Escape clears the keyword and
leaves search focus. Date, tag, sort, and unsent draft state are preserved.

The final shortcut and nearby regression suites passed 56 checks with zero
failures and zero skips. The Mac checks drive its shipping WebKit page and
local Agent view. `npm run check` passed. Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-09-20261130`.

## Case 10 implementation

- [x] Apply a keyword, nested tag, and date range through the ordinary Notes controls. Verify the exact IDs and order of the matching text, voice, and photo cards.
- [x] Save an edit on a matching note, open Share, play the original audio, and decode the photo in its viewer while the filters remain active.
- [x] Clear the filters and recover the original list and order.

The scenario passed in Chromium and WebKit with the existing product behavior.
The fixture uses a real decodable WAV with byte-range responses and a synthetic
PNG. It measures from selecting Apply to the three correct cards appearing.
The selected runs measured 68 ms in Chromium and 37 ms in WebKit with the local
fixture. The wider checks passed 12 Chromium, 3 WebKit, and 69 host tests with
zero failures and zero skips. The host tests include real service filtering,
chronological pagination, and desktop feed recovery. `npm run check` passed.

Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-10-20261130`.

## Case 11 implementation

- [x] Freeze the active keyword, nested tag, capture bounds, and order when opening Ask AI. Preserve the scope through rewriting and the outbox.
- [x] Use the Notes feed predicate inside the existing Agent grant for listing, search, counts and exact reads.
- [x] Keep inherited conversation evidence and Memory out of scoped analysis. Check support at Send and on delivery retry.
- [x] Keep browsing available during analysis, then retain the filters, order and current reading card after the side pane closes.

The baseline lost tag and date scope when it sent the question. The final
HTTP test runs two mutually exclusive searches in the same Main conversation
through the actual service with a synthetic model. Each request sees its own
question and the matching notes, then returns a citation to the exact source.
Scope remains on a rewritten question and queued delivery keeps its original
key while waiting for service support. The note list follows SQLite's order
at timestamp ties and omits blocked context before returning its page.

The browser tests hold the analysis response while the reader scrolls through
25 filtered notes. Closing the pane preserves the reading card, the keyword,
the tag and date filter, and oldest-first order. The reviewed host suite passed
123 checks. Chromium passed 40 checks, and WebKit passed four, with zero
failures and zero skips. `npm run check` passed. Logs and checksums are archived
at `/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-11-20261130`.

## Case 12 implementation

- [x] Deliver three copies of one `note.created` event with different delivery
  keys. Confirm one stored feedback run, one synthetic model call and zero
  tool dispatches.
- [x] Keep automatic feedback pinned to the acknowledged version and preserve
  explicit manual feedback and retries.
- [x] Reconcile an existing unversioned receipt only when it points to the
  same source version. Replay queued native and Web captures safely.

The baseline created three runs. The service now commits the event receipt and
delivery-key aliases in the same transaction. Web sends the existing
`expected_version` field, including for an explicitly accepted transcript.
The native Simulator test forced lost acknowledgements and verified one card,
two originals, one creation receipt, one AI run and one synthetic model call.
It used the final Swift code and the service revision from before the final
Web compatibility changes. Those changes passed the final host and browser
suites independently.

`npm run check` passed. The final checks passed 42 Node host, 17 Chromium,
105 Swift host and one Simulator test, with zero failures or skips. Logs,
native receipts and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-12-20261130`.

## Case 13 implementation

- [x] Mark selected notes, image text, and transcripts as data in model policy.
- [x] Check exact selected PNG bytes and the image data label in both provider
  formats. Keep the full policy within the ordinary context budget and retain
  the compact policy at the minimum budget.
- [x] Discover a Notes read limited to the selected card and prove that reading
  another card fails for each modality. Decline the pending web request and
  confirm zero external dispatches.

The loopback service test uses original text, a PNG with a synthetic printed
request, and a saved derived transcript. The unrelated note's contents never
reach the model. The tests drive signed-in HTTP requests, persisted grants,
the tool runner and explicit approval. The pinned DSH SDK also verifies the
Anthropic image block with a synthetic provider. These checks verify permission
enforcement and provider request formatting with scripted model responses.

The final reviewed suite passed 145 checks with zero failures or skips, and
`npm run check` passed. Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-13-20261130`.

## Case 14 implementation

- [x] Send the exact saved card ID, version, capture time, tags, text and
  available explicitly selected media. Keep other card and Main history out.
- [x] Analyze the saved photos with separate consent for the anchored version.
  Reserve picture context before deciding if the full caption fits.
- [x] Select both saved text layers explicitly. Verify that a later caption-only
  request also excludes a prior reply that repeated the transcript.
- [x] Check the same card entry, saved-image permission, and transcript choice
  in Chromium and WebKit. Preserve pending intent on older services.

The loopback tests edit the note before selecting its earlier version. Text
uses the exact long original when it fits. Voice can use the caption and
transcript as separate evidence. Two saved photos, including one removed in a
newer revision, reach the model as the exact selected images. The synthetic
provider decodes both photos and answers with their colors. The same long
caption fits fully without a photo and is marked truncated alongside one.
The browser tests use the shared Web and Mac workspace with synthetic replies.

The reviewed host and pinned DSH suite passed 113 checks. Chromium and WebKit
passed eight combined checks, with zero failures and zero skips.
`npm run check` passed. Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-14-20261130`.

## Case 15 implementation

- [x] Send card A, leave its provider response held, switch to card B and send.
- [x] Inspect each actual model request and its distinct conversation and run.
- [x] Complete B first. Complete A while B is still open and wait for the
  Notes feed to reflect A's completion. Check that B's displayed answer and
  exact citation remain intact, then reopen A and verify its own answer.

The existing implementation passed the new scenario in Chromium and WebKit
with a loopback service and separately gated synthetic model responses. The
provider receives A then B and completes B then A. Each answer shows the ID,
version and layer of its own source. The final browser suite passed 10 checks
and the nearby service and delivery suite passed 54 checks, with zero failures
or skips. `npm run check` passed. Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-15-20261130`.

## Case 16 implementation

- [x] Apply the existing Agent spelling rules to online Notes keyword search
  and the same frozen Notes analysis scope.
- [x] Compare exact result IDs for lowercase, uppercase, and full-width
  queries across default and explicit page sizes. Verify text, tags and
  transcripts alongside four irrelevant cards and a separate account.
- [x] Count and page matched IDs from a single spelling pass. Compare the
  shorter matcher to the existing distance algorithm on 76,160 pairs.

The baseline returned 54 of the expected 125 cards. The final online Notes
feed and Agent fuzzy tool both returned the complete expected set across
pagination. A five-thousand-note local benchmark measured 35–39 ms for the
selective first page, 36–39 ms for its next page, and 36–39 ms for a query
with zero matches. These measurements use five-character query terms.

The reviewed host suite passed 94 checks and the browser suite passed four,
with zero failures or skips. `npm run check` passed. Logs and checksums are
archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-16-20261130`.

## Case 17 implementation

- [x] Keep 20 cards loaded in the real Notes view and send Ask AI using the
  saved search scope.
- [x] Read every authorized matching version when the corpus fits. Display
  the coverage in the reply and verify exact citations for cards 21, 60
  and 120.
- [x] Exercise the pinned DSH transport, citation eligibility for empty notes,
  and authorization for reusing a prior answer in normal chat.

The baseline had no provider input or receipt proving full corpus coverage
from the first page. The current service enumerates the search in capture
order within the saved Agent grant and reads exact revisions independent of
the visible page. The browser continued to show 20 cards while the synthetic
provider received 120 and returned the three required facts and citations.
Blank text contributes to coverage. Ineligible links never become citation
sources. Revoking note access prevents the Agent from reusing the earlier
analysis in its next conversation turn.

The reviewed service and pinned DSH suite passed 115 checks. The Chromium
suite passed five checks. Both finished with zero failures and zero skips,
and `npm run check` passed. Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-17-20261130`.

## Case 19 implementation

- [x] Review 2,000 matching short notes within a fixed model input budget.
- [x] Verify a passage near the end of a single oversized original.
- [x] Exercise a long Main conversation and a separate Main conversation
  with five large tool results before asking about a fresh scoped search.
- [x] Recover from an unavailable revision during one batch and report
  the verified subset. Cancel a long local scan before model dispatch.
- [x] Verify the actual DSH wire size with escaping and Unicode.

For an oversized search, the service reviews the authorized exact versions
locally in groups of fifty. It selects exact passages for the question,
checks the provider-specific wire budget, and sends one synthesis request.
The reply exposes matching, locally reviewed, and model-supplied record
counts. An unavailable revision yielded 99/100 locally reviewed with one
affected batch, and the reply retained the supporting surviving source.
Coverage identifies the excerpt strategy and any incomplete scan.

The reviewed host and pinned DSH suite passed 143 checks. Chromium passed
five nearby checks, with zero failures and zero skips. The seven targeted
scenarios include cancellation, which completed with zero provider calls.
`npm run check` passed. Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-19-20261130`.

## Case 20 implementation

- [x] Ask the original quantum-computing question from both Main and a
  scoped Notes search with no matching personal records.
- [x] Check the exact public query in its approval card and verify that no
  network adapter runs before approval or after a decline.
- [x] Verify that approved public results are attributed from the adapter
  receipt, including the pinned DSH transport. Retain unrelated confirmed
  operation receipts when public research fails or returns no results.
- [x] Keep public research unavailable to a nonempty scoped search even
  when a narrower lookup returns zero matches.

With zero matching personal notes, both entry points showed that result
explicitly and excluded fabricated personal claims, sources and URLs. A
mixed run retained separate operation evidence. The scoped search matched
its own canonical filters before it offered public search and used the
existing review interface for the exact external query.

The host and pinned DSH suite passed 128 checks, including the 14 targeted
checks for Cases 19 and 20. The Chromium approval suite passed five checks.
All completed with zero failures or skips, and `npm run check` passed.
Logs and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-20-20261130`.

## Case 21 verification

- [x] Seed the three supplied Chinese originals with their stated capture
  dates, write them out of order, and ask the supplied question.
- [x] Verify real scoped listing and exact batch reads. Exclude a fourth
  architecture-related note outside the selected tag.
- [x] Check each chronological claim against its own supporting original,
  and resolve every returned citation through the exact version route.

The existing Notes search path passed with a synthetic provider that builds
its response only after receiving the three exact text passages. Each
citation retained the verified version, layer, hash, Unicode range and
original quote. All three references resolved to their own supporting
sentence and the original capture date. This check measures the retrieval,
grounding and citation contract with a deterministic model response.

The serial host and pinned DSH regression passed 56 checks with zero
failures or skips. `npm run check` passed. A concurrent run earlier timed
out in a neighboring DSH route test while it was still running. Logs and
checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-21-20261130`.

## Case 22 verification

- [x] Generate a cited Notes answer in Chromium and in the Mac host's
  desktop interface running in WebKit.
- [x] Change sort order and tag, load another page, then refresh. Compare
  the saved answer's numbered record IDs, versions, layers and hashes.
- [x] Hover and click each source. Compare its exact original and confirm
  that closing the source restores the answer's position.
- [x] On the native iOS Simulator, scroll to a saved answer above the latest
  viewport and open two different version-one citations whose latest
  originals are version two. Compare the visible anchor after each close.

Both desktop flows generated a saved reply, loaded a second real Notes page,
and verified that two original citations still opened after a source edit
and a full page refresh. The WebKit check ran the actual loopback Mac host
and its account service proxy. The native iPhone 17 Pro Simulator passed
both source openings and restored the visible anchor within four points.

The focused Chromium and Mac host suite passed two checks and the native
suite passed one. The serial host regression passed 27 checks, the isolated
Mac route passed one, and the Python runner passed 12. `npm run check`
passed. Logs, screenshots, the
Simulator result bundle and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-22-20261130`.

## Case 23 implementation

- [x] From native Notes, swipe right on an original, open the prepared
  reference and verify its exact saved version. Confirm the swipe and the
  same-day selection dispatch nothing until Send.
- [x] Freeze the selected device-local day at Send. Exercise the capture
  timezone across a UTC boundary and distinguish a saved Agent Space from
  original note content.
- [x] Supply exact same-day excerpts under the current tool grant before
  the first model request in both ordinary and DSH modes. Exercise missing
  permission and plain references, plus turning off implicit reuse for the
  next turn and explicitly quoting the earlier answer.

The same-day setting is off by default. It applies to a selected note in a
cloud reply after the sender selects **Include today's notes** and sends.
The service uses the existing capture-date and exact-read grants and
limits automatic evidence to six candidates and a fixed byte budget.
Earlier supplemental evidence stays out of an ordinary follow-up. A
deliberate quotation rechecks its saved evidence before reuse.

The iPhone 17 Pro Simulator passed the native swipe, exact original,
default-off control, explicit Send, saved Space and visible cited reply.
The run used the simulator's Asia/Shanghai capture day, read two allowed
records, and omitted both a record outside that day and a same-day record
outside the Agent's grant. The host regression passed 120 checks, the
Swift host passed 63 and `npm run check` passed. The targeted host and
pinned DSH proof passed four checks. Logs, screenshots, the simulator
result and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-23-20261130`.

## Case 24 implementation

- [x] Require an interactive and explicit review. Keep the Agent's proposal
  separate from the exact wording the owner approves.
- [x] Cancel without writing to Notes. Commit the approved original,
  decision and acknowledgement atomically. Exercise same-key concurrency,
  a competing stale writer and recovery after the owner signs in again.
- [x] Open the editable review in a real browser and in native iOS. Edit
  and reopen the saved original. Recover the exact browser decision after
  transport failure and refresh.
- [x] Verify that the pinned DSH transport pauses for review and approval
  completes without another model request.

Chromium and WebKit each passed the review, cancellation, editable wording,
failed delivery, refresh and exact retry. Both clients reopened the one
resulting original. The iPhone 17 Pro Simulator passed native review,
editing, cancellation and original readback. Local approval also passed
the pinned DSH transport with a single model request. The targeted host
suite passed 101 checks and Swift wire passed 10. `npm run check` passed.
Logs, screenshots, the simulator result bundle and checksums are archived at
`/Volumes/AgentArchive/Private/Evidence/TaskRuns/tormie-product-eval-24-20261130`.

## Final regression

All 21 specified Product Evals passed in their documented test environments.
The repository-wide `npm test -- --test-concurrency=1` completed with 1,955
passes, 31 skips, and three shortcut assertions that still expected the
pre-Case-9 behavior. Those assertions were updated to check the requested
shared Notes search and Escape behavior, while keeping the original draft,
filter, and reading-position checks. The three corrected browser tests
passed on rerun. The entire suite was not repeated after those test-only
adjustments. Optional DSH cases used the separately verified pinned SDK.

The product cases use synthetic records and provider fixtures. The native
product cases ran on an iPhone 17 Pro Simulator. The Mac host and shared
desktop interface were exercised in WebKit. Production deployment and
physical-device acceptance were outside this run.
