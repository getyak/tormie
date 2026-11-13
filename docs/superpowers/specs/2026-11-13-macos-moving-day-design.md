# Tormie for Mac — A little moving day

Status: design concept, November 13, 2026. The owner selected **Desktop theatre**: stronger unboxing, more scene changes and playful motion. This document proposes a buildable experience; it does not claim a released installer, notarization, data migration or completed native acceptance.

## The experience

Tormie arrives in a small paper moving box. A familiar drag into Applications gives it a home. On first open, the box unfolds into a writing desk; the paper companion steps aside as the person's first note takes the foreground. Returning after reinstall gets a brief welcome, not the entire show again.

Three scenes carry the story: **Move in → Unpack → Leave a thought**. All essential actions work immediately. There is no timed Next button, mandatory film, onboarding checklist or sound. A small “Skip introduction” action opens the same sign-in or sample entry. Completed or skipped introductions remain available through Help → Welcome to Tormie.

The installation artwork is expressive, but the installation operation remains Finder's. App-owned theatre starts only after the application opens from its installed location. Users can turn motion off; the operating system's Reduce Motion setting always wins.

## Current implementation audit

Inspected source: apps/macos-prototype/build.sh; TormieMac.swift; server.mjs; DESIGN.md; docs/product.md; docs/decisions.md; docs/brand-companion.md; docs/onboarding-and-connections-2026-10-31.md.

- The current build produces an AppKit/WKWebView application and starts its Node helper immediately. Its generated runtime configuration contains absolute development-machine executable paths. Signing is currently ad hoc.
- The helper currently requires Node and a Pi path. A public release must package the base runtime independently; installing or signing into Pi, Codex or Claude cannot be a prerequisite for writing notes.
- The default local data folder is “Tormie Pi Prototype” in the user's Application Support folder; bundle identity is com.cubxxw.tormie.pi-prototype. Preserve both identities for the first installer release. A later rename requires an explicit migration, not a clean slate.
- Existing account onboarding and unified account connections/Skills already exist. This proposal reuses that state and service-provided sign-in availability. Reinstall must not reset account progress.
- The existing minimum deployment target is macOS 14. Actual supported systems and processor variants require release validation before publishing.
- No public DMG, notarization, application relocation or Sparkle delivery pipeline was found in the inspected build. Every release badge in this proposal is conditional on a real release receipt.

## Journey 1: download and installation

### 1. Download page

One product scene: paper box, Tormie peeking over its edge, and a small Mac window containing one original note. Headline: “A little room for your thoughts.” Supporting sentence: “Keep the original. Come back with a companion.”

Primary: “Download for Mac”. Resolve the correct supported artifact on the download page. If both Intel and Apple silicon are supported, offer a readable architecture disclosure; do not promise a universal binary until every bundled runtime and native dependency has been audited. Show verified minimum OS and the actual release version beside the download. No invented size, “verified” stamp, performance number or download progress.

A compact “Already have Tormie?” link opens update/reinstall instructions. App data and the cloud account are never deleted by downloading another build.

### 2. Disk image: move in

Finder artwork content size: 680 × 430 pt at 1×. The native window frame is 680 × 518 pt, allowing for the user’s enabled Finder title/path/status bars; the full artwork and upgrade instructions were checked in mounted Finder at 2×. Layout: native Tormie.app icon at (164, 222), native Applications alias at (508, 222), icons 112 pt; evaluate label baselines in actual Finder at 1× and 2×. Background artwork is a pale paper room. A flat moving-box outline sits beneath the left icon; a folded paper path leads to the Applications folder. The companion is printed once beside the path, never painted over the native draggable icon or label.

Copy:
- “Tormie is moving in.”
- “Drag Tormie into Applications.”
- Small lower instruction: “Then open Tormie from Applications.”

The background is static. Finder owns dragging, copying, filename conflicts, authentication and progress. Do not draw fake native progress or claim a custom hover reaction inside a standard DMG. The interactive concept rehearses this action and labels it as a simulation.

Escape/missed drop returns the preview icon to its origin. Pointer tracking preserves the exact grab point; a keyboard-accessible “Preview installation” action provides the same design review path. In shipping Finder, the native keyboard, copy/paste and VoiceOver alternatives remain available.

### 3. Opening from the disk image

Run the app's location check before starting the helper or opening the user profile. If running from the mounted image or an uninstalled download, show a real native window:

“Let's put Tormie in Applications.”
“Tormie works best from your Applications folder.”
Primary: “Move to Applications”; secondary: “Cancel”.

The first implementation may prefer “Show Applications” with a simple manual drag instruction if a reliable unprivileged relocation path is unavailable. Never quietly install a privileged helper. Do not bypass macOS Gatekeeper. If a previous app is running, ask the user to finish or stop its work and quit before replacement. Do not force-kill unrelated CLI processes. A verification failure leaves the previous app intact.

After a successful copy, launch the installed, verified bundle, quit the image copy and let the user eject the image through Finder. Do not silently run both copies. The production window must report actual outcomes; prototype progress is explicitly simulated.

### 4. Gatekeeper and first launch

Developer ID signature, hardened runtime, notarization and stapling are release prerequisites. System security panels remain system panels; the concept does not imitate them or teach users to disable protections. App-open errors link to signed download/help information. No “Open Anyway” marketing instructions.

## Journey 2: the first desk

### 5. Unpack

The first app window contains an accessible, immediately active primary button. A 1.1-second paper-box opening plays once while controls remain usable: the two flaps open, the companion rises, and a blank card slides onto the desk. The next view inherits the same card position. The companion remains a foreground illustration only during this welcome scene.

Copy:
“Make yourself at home.”
“A place to leave a thought, and return to it.”
Primary: “Open my desk”.
Secondary: “Try a sample”.
Quiet link: “Skip introduction”.

No permission prompts, agent installation, file scanning, account discovery or automatic model calls occur here. Pressing the primary CTA early interrupts the opening cleanly. No audio by default or hidden audio setting is needed.

### 6. Account entrance

Reuse current native sign-in presentation and the service's actual enabled providers. Restore an existing session before flashing sign-in. Email lives beneath a disclosure. Avoid adding an unimplemented identity provider to the product screen.

“Your desk, wherever you return.”
“Sign in to bring your notes and connections to this Mac.”

“Try a sample” is a separate, explicitly synthetic sandbox. It makes no account and cannot receive real passwords. Exiting it returns to sign-in; synthetic sample notes are never silently merged into a real account. Offline first-run allows this sample; real signed-in capture behavior follows the existing confirmed local-save and sync contract.

The browser concept offers only “Continue with sample account” and explains the simulation. It never collects credentials or performs authentication.

### 7. First note

After verified sign-in, open the real writing workspace rather than another welcome page. If account onboarding already has progress, continue its applicable in-context tip. Otherwise use one small coach near the composer:

“Leave one thought. It doesn't need a title.”
Optional example: “Tomorrow, leave twenty minutes for a walk. Start after lunch.”

The person edits freely and presses “Save note”. Saving alone never sends the text to an Agent. Show the companion's saved pose for one finite nod only after the relevant local/server save acknowledgement. State “Saved on this Mac” or “Synced” according to the real receipt, never a decorative timer.

The original card retains its exact text, timestamp and version. A quiet “Ask Tormie about this” action is optional. Choosing it shows the selected exact-version source and an editable unsent message; a separate “Send” submits it. A small answer can demonstrate returning to an original, with an inspectable source and a correction path. No automatic advice after capture.

### 8. Make a useful first return

For the provided synthetic sample only, scripted preview:
Question: “What did I want to make time for?”
Answer: “A twenty-minute walk after lunch.”
Citation: “First note · version 1”.

The prototype marks the entire response as scripted, not a model result. Arbitrary user-entered text is not sent anywhere and does not receive fabricated personalized analysis. A “View source” action always opens the exact in-memory note version. Editing an original creates a new version; old sample citations do not silently switch.

### 9. Optional companions and connections

Agent connection is available beside the conversation recipient and in Settings. It is not another mandatory onboarding step.

“Who would you like to work with?”
“Tormie is here. Add other Agents when you need them.”

Display actual detected/authenticated state separately: available, installed/sign-in needed, missing, device offline. Detection checks executables and safe status metadata only; no imported conversations, credentials or arbitrary workspace scans. Clicking an Agent opens its existing connection flow, without global CLI installation or credential rewriting.

Account MCP connections, tools and Skills use the current unified account configuration. Local files, stdio MCP servers and device credentials retain their device boundary. A compact explanation near a local item says “Available on this Mac”; other devices show “Needs this Mac online” only when supported by a real transport/host receipt. A new installation cannot inherit local authority from a matching device name.

Third-party connection prompts explain the requested access and the actual authority owner. The product says “Connections” and “Skills”; protocol and CLI details belong in the relevant advanced panel.

### 10. Permissions and optional conveniences

Request microphone only when starting voice capture; files only through a deliberate file/folder selection; notifications only when enabling a notification-based feature. Explain purpose in the same context, show denial/retry, and retain a usable alternative.

Notes do not require Accessibility, Screen Recording or Full Disk Access. Login at startup is optional and off by default; it does not hold up entry. A missed permission can be revisited in Settings. The companion does not express disappointment.

## Journey 3: uninstall and return

### 11. Normal uninstall

Finder's “Move to Trash” removes the app bundle and normally retains Application Support data and the app's Keychain items. Tormie cannot intercept a normal Finder deletion or reliably perform cleanup afterwards. Do not promise a farewell panel during deletion.

The documented quick path:
1. Finish/stop active work in Tormie; retain receipts for already dispatched or uncertain external actions.
2. Quit Tormie.
3. Drag Tormie from Applications to Trash.
4. Reinstall the signed app when ready.

Do not tell users to delete broad Library folders or use a cleaner's unchecked default list. An optional in-app preparation flow below helps inspect data before quitting.

### 12. Settings → This Mac → Prepare for reinstall

Neutral, welcoming scene with the companion holding a label on a closed box. Heading “Taking a little break?” Copy: “Choose what stays on this Mac.”

Default row: **Keep my desk**.
“Keep local notes, drafts and this Mac's setup. Replace the app when you're ready.”
Primary: “Check & prepare”.
Then show actual sync/outbox state and active work, including local conversations, tool receipts and app-owned artifacts. The owner’s implementation approval permits “Uninstall app, keep desk”: after preparation, a separate helper waits for this app and its runtime to exit, then moves only the installed app bundle to the recoverable system Trash. Finder deletion remains available. A failed sync says “Some notes are only on this Mac”; preserving local data remains possible. Never describe pending data as backed up.

Separate row: **Start fresh on this Mac**.
“Review local data before clearing this Mac.”
Secondary by visual weight; the destructive action appears only inside the review. Account deletion is not present here.

### 13. Local reset review

Show an itemized inventory from actual local state, with counts only after identity verification:
- Local-only originals, drafts, Agent conversations/replies, execution/tool receipts and app-owned artifact metadata: export/preserve/review required before destructive continuation. Export app-owned artifact bytes where present. User-selected external artifact files stay in their original folders; archive their references and clearly report missing bytes instead of claiming a complete backup. Uncertain external effects keep their receipts even when the conversation is cleared.
- Synced cache and temporary files: removable.
- This installation's local MCP credentials and selected folder grants: removed/revoked.
- Account notes and account-level connections/Skills: retained in the account; cannot be selected for deletion in this flow.
- Pi/Codex/Claude global sign-in, CLI settings and user-selected workspace files: untouched.

“Export local-only items” writes a user-chosen archive through a native save panel, including original media, metadata, draft state, local-only conversations/replies, execution/tool receipts, app-owned artifacts and a readable manifest. Inventory every local store category and copy opaque regular files byte for byte, including interrupted saves. Unsupported main store formats, symbolic links and special filesystem items block reset. Verify the archive and destination before offering “I have a verified copy”. If the export is cancelled, fails or cannot be verified, the default remains preserve. An independently deliberate discard path may be provided in a later product decision; it is NOT proposed for the first release.

Once a verified export exists or there are no local-only items, enable “Clear this Mac's Tormie data…”. A native confirmation names the verified signed-in account, the local scope and irreversible deletion, with Cancel as default keyboard choice. Clear only paths/Keychain entries proven owned by this installation and this workspace. Do not follow arbitrary symlinks or delete user-selected folders.

Before clearing, cancel owned work and invalidate the local app session/device authority. Record outcomes and uncertain effects in the appropriate retained account receipt before removing local state. For the first release, clean reset requires online acknowledgement of remote device/session revocation and receipt persistence whenever this installation has account authority or dispatched work. Offline users can export, preserve data and uninstall the app, but cannot finalize the destructive reset. There is no pending offline-reset transaction or retained authentication material. If safe shutdown, revocation or receipt persistence fails, stop reset and keep data.

After local cleanup, quit the current app so the next launch starts fresh. This separate “Clear this Mac” action retains the installed app; only the explicitly labeled uninstall action moves the app to Trash. Retain a minimal non-sensitive reset receipt outside the deleted workspace only where necessary for recovery; this must not preserve note content or authentication material.

The browser concept's sample export/reset changes memory only. Its “Preview verified export” action is visibly a design rehearsal, not a real backup.

### 14. Reinstall: keep my desk

Preflight bundle/runtime checks, then restore the app-owned local session using its existing origin/account binding. Preserve the existing offline contract: an unexpired, previously verified Keychain identity bound to this local workspace and service can open its cached desk offline; label the sync state as unchecked/pending and do not claim a fresh server verification. Revalidate online when available. Invalid, expired or mismatched identity must sign in before private data is shown. This rule is identical on normal launch and app-only reinstall; do not invent a fragile reinstall detector. Unknown ownership shows “Local data found. Sign in to continue”, without email, counts or note snippets.

After valid local restoration (or successful fresh sign-in), one compact welcome:
“Welcome back.”
“Your desk is right where you left it.”
Primary: “Open my desk”.

Show real cache/sync status only after identity verification. Never replay past dispatched Agent work or re-request permissions just to stage a return. Interrupted work remains inspectable. A local endpoint is “Ready” only after its health and authority are checked.

### 15. Reinstall: start fresh

Sign in through the same account entry. Restore account notes, portable connections, tool policy and Skills from the verified account, preserving onboarding completion. Create a new installation/host identity.

“Welcome back. Let's settle in.”
“Your account setup is here. Review what this Mac can access.”

Local folder permissions and local MCP credentials show “Reconnect”; do not automatically copy old host credentials or infer grants by name. Agent binaries may already be installed globally; detect them without changing their state. This is a short reconciliation sheet, not the first-time story again.

### 16. Updates are another route

Routine updates use a proposed Sparkle integration: Check for Updates, truthful download/install states, signed/notarized releases and archive signatures. Preserve the same data and account state. Update should never instruct the person to uninstall or replay onboarding. Download cancellation and network failure leave the old app usable.

Sparkle is an implementation proposal, not a dependency already added by this work. No automatic background updates or telemetry consent is invented in the concept.

## Scene language and motion

Use the existing original Tormie paper-companion artwork without redrawing its face or replacing the brand. Small hand-drawn geometric props (paper box, folded path, label, desk line, plant) add theatre without becoming a second mascot.

Colors: paper #fffdf8; workspace #f5f4ef; pale blue #e6eef0 for install-stage depth; sage #375a4b for action; ink #252a28; muted text #617168. Warm coral is an accent on a moving-box label, never a competing CTA. Standard system sans, 36–44 pt stage headline, 15–16 pt body, 12–13 pt supporting UI. No downloaded fonts.

| Trigger | Motion | Duration / stop |
| --- | --- | --- |
| Download-stage entrance | Paper box settles once, companion peeks | 650 ms, settle to static |
| Drag rehearsal | Icon follows pointer with retained grab offset; destination highlights | Direct 1:1 movement, cancellable |
| Missed drop | Icon returns to known start | 180 ms; zero travel with Reduce Motion |
| App first open | Two flaps open, companion rises, blank card slides forward | 1.1 s maximum, buttons active throughout |
| First confirmed save | Companion changes to saved pose, small nod; no confetti | 650 ms then static |
| Enter writing workspace | Settle the existing paper card into composer position | 280 ms, interruptible |
| Welcome back | Companion gives one small wave | 600 ms then static |
| Error / denial / uninstall | No emotional performance | Stable text and recovery action |

Reduce Motion replaces travel/rotation with a 100 ms opacity change or an immediate state. No idle loop, continuous parallax, cursor-chasing character, countdown or mandatory spectacle. Window resizing never restarts the opening. Interactive controls meet native-sized targets, have visible focus, readable contrast and VoiceOver labels. All narrative information survives as text.

## Handoff and release gates

Build in this order; existing stack stays AppKit/WKWebView with no framework change:
1. Release foundation: self-contained base runtime, optional Agent adapters, preserved identities/data map, signing/notarization and real artifact metadata.
2. Native install location guard; create-dmg background/layout; clean-machine install/replace/cancel/launch/eject tests.
3. Shared onboarding-state adapter and a one-time Mac theatre entry; existing sign-in/sample routes, first-original coach, exact-source conversation path.
4. Data inventory/export verification, safe owned-work shutdown, scoped reset, verified return/new-host reconciliation.
5. Update integration, accessibility/performance verification and full release packaging.

Acceptance matrix must distinguish concept review, unit/integration tests, native Mac, clean user profile, another physical Mac, Apple silicon/Intel where shipped, offline states and existing account/device boundaries. A headless browser concept is visual/interaction evidence only; it does not prove native Finder behavior, signing, syncing, backups or real third-party execution.

Required native scenarios: fresh install without Node/Pi/Codex/Claude; image-launched app; duplicate running copy; existing newer/older install; interrupted copy; Gatekeeper; offline first launch; cancelled sign-in; sample exit; denied microphone; write while upload fails; app-only reinstall; reset export cancelled/failed/successful; active Agent with uncertain side effect; account mismatch; blocked offline clean reset; valid offline cached return; new installation grants; Reduce Motion and VoiceOver; non-ASCII username; 1×/2× Finder layout. No private account data may be used.

## Sources and what was borrowed

Sources inspected November 13, 2026. Interaction references only; no third-party source code, artwork or release claims are copied into the concept.

- Apple onboarding HIG: interactive, optional onboarding; defer nonessential setup and permissions. https://developer.apple.com/design/human-interface-guidelines/onboarding
- create-dmg: static Finder background, app/Applications positions, signed/notarized disk-image build options. https://github.com/create-dmg/create-dmg
- IINA's actual create-dmg packaging: native layout and release validation pipeline. Immutable source: https://github.com/iina/iina/blob/685a40ee1d4165107182f7236751ad9d5873f267/other/generate_dmg.sh
- Ice permission UI: explain purpose and show permission status/next action. Do not copy its product-specific required permissions or blocking window behavior. Immutable source: https://github.com/jordanbaird/Ice/blob/11edd39115f3f43a83ae114b5348df6a0e1741cf/Ice/Permissions/PermissionsView.swift
- Sparkle: a separate macOS update route with signing and archive verification. https://sparkle-project.org/documentation/
- Apple notarization: public distribution prerequisites. https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution

Pearcleaner was considered but is currently source-available under Apache 2.0 with Commons Clause, so it is not presented as an unrestricted open-source reference or an implementation dependency.

## Artifact boundaries

index.html is a self-contained desktop design rehearsal with embedded existing artwork. It uses synthetic account/note/Agent states, in-memory editing and scripted responses. It performs no installation, download, file deletion, credential collection, account change or model invocation. Every simulated operational state remains under a persistent “Concept preview” label.

The concept covers download, Finder drag rehearsal, relocation guard, first-open theatre, sample account entrance, first note, explicit unsent question, source inspection, optional Agents, reinstall choice, reset review, kept return, clean return, offline recovery and updates. Preview navigation is outside the proposed product UI. The production first journey is short; optional settings and recovery scenes are available to inspect rather than forced into a linear tour.

## Implementation rulings — November 13, 2026

The owner approved automatic non-authority transitions and real Three.js. The finite introduction automatically continues to the actual sign-in or verified desk; Help replay remains open until dismissed. A returning greeting is nonblocking and never resends work. Demo data cannot export the shared root, which may also contain private account caches.

Earlier ad-hoc previews may contain custom local runtime settings inside the app. Before a Finder replacement, opening the signed installer offers a deliberate one-time migration of the known app’s local data location, service and optional Agent/model paths into the unchanged preference domain. It cannot automatically replace an unsigned or unrelated destination. A Finder overwrite performed without this preparation cannot recover already-lost custom metadata; the installer artwork names the preparation step.
