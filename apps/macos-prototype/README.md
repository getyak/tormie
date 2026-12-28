# Tormie for Mac

AppKit hosts the [shared desktop](../../docs/structure.md) in WebKit. A loopback helper owns account isolation, the local archive, drafts and local Agent sessions. The directory name and installed identity remain stable for upgrades.

Both **On this Mac** and signed-in workspaces mount the same desktop. Local mode reads originals from this Mac and saves captures, attachments and drafts in the local archive. Account-only actions offer sign-in. Switching workspaces does not upload local originals. The local host has no shared-service transport. Keep this boundary covered in `tests/local-workspace.test.mjs`, including offline startup, relaunch and sign-in.

## Run

Use macOS 14+, Xcode command-line tools, Node 22+ and the Rust CLI toolchain. The app packages its Node runtime. Install and authenticate a local client only when using that client. Pi uses RPC. A local build does not publish or notarize a release.

Build a bundle, then open it:

```sh
bash apps/macos-prototype/build.sh '/absolute/output/Tormie.app'
open '/absolute/output/Tormie.app'
```

The default dedicated data directory is `~/Library/Application Support/Tormie Pi Prototype`. Override `TORMIE_PROTO_DATA` while building to use another independent local dataset. Do not run two helpers against the same data directory at once. For browser development, launch `node apps/macos-prototype/server.mjs` and open the loopback URL it prints.

## Capture and window sizes

The Mac interface opens as a lightweight note stream, with the composer first and Agent discussion on request. Click a real reply preview to open its discussion; ordinary save and card selection keep the note surface primary. The `#` and formatting controls edit the unsent draft. Original authored line breaks are retained in note presentation.

In the Notes writer, click **Float this draft** beside Close to keep writing in a 420 × 308 window above other apps. Drag the title bar to move it. Click the pin to turn off Keep on top without expanding. Expand workspace restores the previous frame and window level. The editor, selection and attachments stay mounted until you save. The global Quick Note shortcut (Control-Shift-N by default) opens a separate recoverable draft, with its own pin. See Settings → Keyboard Shortcuts for the active bindings.

Choose **View → Floating Capture → Show Floating Capture** to keep a small control over other windows while Tormie is running. The floating draft toolbar also offers **Collapse to Floating Capture**. It minimizes the current writer without submitting it. Use the Dock to return to that draft.

Drag any control to move the bar. Drop it near a side to dock it. Click **…** or right-click to choose Voice and Text, Voice Only or Text Only, reset the position, hide until next launch or turn the feature off. The bar is off by default. Its position and controls are local to this Mac.

- Click the microphone to record. Live words appear above the controls, or below them near the top of the screen. The preview grows to three lines. Scroll back to check an earlier phrase or return to the end to follow new words. If live transcription is unavailable, the strip shows the current status and available alternatives. Finish saves a new voice note. Existing drafts, permission problems or a failed save open the full panel for review.
- Click the pen to type. Return saves and Shift-Return adds a line. Escape or switching apps retains the draft without submitting it. Pin the editor to keep it open across apps. The global shortcuts retain their usual editing keys.
- A checkmark confirms local storage. Sync may still be pending.

The signed-in feed opens with the newest 80 account records and automatically loads earlier records in batches of 60 as scrolling approaches the end. Search and tagged notes continue the same way. The current reading anchor, mounted originals and unsent draft stay in place; a failed page offers explicit retry. Its status shows the number currently displayed and the full cached account total. Search is labeled Search results and has a Show all notes control; selecting Notes also clears search/review filters without touching the unsent draft. A preview `q` parameter is consumed once and removed from the address, so refreshing cannot silently restore a QA filter. See [continuous browsing and verification](../../docs/macos-continuous-notes-2026-11-11.md).

The macOS icon now has a dedicated transparent-corner asset and correctly sized native ICNS representations. The app display name is Tormie; the existing local bundle identifier and Keychain namespace remain the prototype's own.

Agent work stays beside its note. Each Agent has its own compact state and reply preview; earlier sources have a version label. Longer replies provide Read result, a full reader with Inspect source and Continue discussion. Reading does not start a new run. The same writing draft survives result inspection, synchronization and native window changes. Details and validation are recorded in [the November 10 Mac UI delivery](../../docs/macos-record-work-ui-2026-11-10.md).

Search, capture and writing tools stay above the independently scrolling notes. Longer live/source drafts scroll inside the editor. Incoming notes keep the first visible note in place; the saved-note region keeps keyboard focus through updates. Quick note restores the reading position after the native window finishes resizing, while a new search starts at the first match.

## Card actions

Each card’s ellipsis opens a source-bound menu: Share, Edit, Reference in conversation, Ask an Agent, Open in new window, Pin, Floating window, Related notes, Add annotation, Copy link and Delete. More contains Open note, Remind me, Copy text and Export Markdown. The footer shows the saved version, word count and update time. Keyboard navigation, right-click, viewport bounds and delayed account/source changes use the same menu.

Pin orders cards on this Mac and survives restart without changing original versions. Separate native windows retain their selected source version, share the verified account context, support actual floating levels and close when that context retires. Copied `tormie://record/<UUID>?version=N` links contain no account credentials or helper addresses. Annotations have separate source-scoped drafts and save a new synchronized note with an inspectable source reference; they do not edit the source or request AI feedback. Related notes uses only matching cached tags and words.

Delete requires confirmation, a stable request identity and an atomic saved-version check. Pending originals, unresolved edits and active work must finish first. Unconfirmed deletion retains its receipt for explicit recovery. Older account services without the actual deletion endpoint/capability leave Delete disabled. A local-only disappearance is never presented as synchronized deletion. Deployment of the shared service is separate from installing this Mac preview.

## Sign in and synchronize

A fresh native Mac installation opens an empty local workspace. The sidebar offers sign-in and local settings. Existing verified accounts retain their own cache. After explicit sign-out or an expired session, choose sign-in or continue on this Mac. Untouched historical samples are retained outside the feed. Edited notes and linked records stay visible.

Local attachments allow up to 12 files totaling 12 MiB per capture. Notes export contains the current text, tags and original attachments. Large exports are split into independently importable JSON files up to 18 MiB each. Import skips IDs already present. Use the full Mac workspace backup for history and private settings. Signing in can offer to copy local notes to that account through bundle import. Choosing Later or keeping them separate sends no notes. The local originals stay on the Mac.

Apple, Google and email entrances come from the same service configuration. Email uses the existing native account contract; Apple/Google open the system authentication session and exchange a one-use callback code. Sessions are stored only in this app’s macOS Keychain namespace. The service origin comes from the existing iOS configuration; override `TORMIE_SERVICE_URL` while building for a different intended service. Normal HTTPS verification remains enabled.

Notes opens and searches the account's saved device copy first, then refreshes against the service. A cached original or exact saved version opens immediately while its version list refreshes. The helper checks for account updates roughly every four seconds during normal operation and also retries pending uploads. Account details show identity, record count, synchronization, manual sync and sign-out. Previously verified unexpired sessions can reopen their own saved records during a transient outage. Sign-out hides the account cache and remains signed out even if credential removal fails.

The account Library keeps up to 60 recently downloaded browse entries per Mac workspace. Search and category filters show local matches first. The first Library page checks for changes while visible and refreshes on reconnect. The Library labels partial coverage while the device copy is on screen and distinguishes it from a confirmed empty Library. Entries retain exact source references. Sign-out clears the account's derived Library copy.

Photos and attachments already on this Mac open from local bytes. macOS creates image previews at the requested size when it has the original. It downloads missing media on demand and keeps eligible complete downloads in a replaceable disk cache. Large or partially downloaded files may still need a connection. Audio and video keep their playback across ordinary synchronization.

New captures and explicit edits are saved locally before upload. An edit can change text and attachments together. Its queued changes appear immediately, and the service applies the edit against its expected version. A conflict keeps the draft available for review with the newer saved version. A rejected capture or remotely removed original can be explicitly saved as a new card while preserving its earlier original and failed request. That recovery saves only. Stale windows, delayed requests, search responses and native callbacks are rejected by workspace and session generation. Each account has separate records, cursor, outbox, local Agents and conversations.

Synchronization, restoration and remote/imported records never invoke Pi, capture feedback or transcription. Only an explicit invitation or this Mac’s later capture receiving rules can do so. Older labeled examples remain with their original owners. A fresh installation writes no sample workspace. An existing unowned archive is recoverable separately from signed-in accounts.

## Connect and chat

Discovery checks the local clients. Creating a contact opens its profile. Open Chat opens an editor without sending, making a note or running the Agent. Direct chats keep their own history and drafts. A discussion attached to a note retains the selected version.

Main Chat opens its most recently cached message page while it checks for newer messages. Its composer retains unsent text and staged files. Older pages, live model runs and current approvals use the service.

## Verify the flow in a test workspace

1. Connect Pi and create a contact. Check that no note, run, output file or planning Skill appears. Leave receiving set to When invited.
2. Open Chat, enter a draft and switch away. Return to the same contact and verify that the draft is still unsent.
3. Save a synthetic note yourself. Open it, select its exact version and invite the Agent explicitly. Verify one run. Reopening the reference must not repeat it.
4. For a file test, grant the intended workspace tool in Abilities and request a file in a new discussion. Compare its read-back with the local artifact. Nothing here synchronizes the file to a phone.
5. Test subsequent capture rules separately. Enabling a rule does not replay imports or earlier records.

Stop remains Stopping until Pi settles. A failed or interrupted run retains its partial reply and confirmed file writes. Changing a contact applies to new conversations, while existing threads retain their environment revision. Editing a record preserves old versions and does not run an Agent automatically. Reopening or re-inviting an already admitted conversation reuses its receipt; Ask again is a deliberate new run. Existing Pi conversations are not read. Signed-in originals come from the verified account. A recovered local archive stays separate.

## Built-in account Tormie

A verified signed-in account automatically adds its real Tormie contact before local Pi contacts. It reads identity, model readiness, saved setup version and enabled Skill names from the shared Agent module. Its profile uses the existing companion artwork and says Your account; Pi remains On My Mac. Pausing Tormie here pauses this Mac’s entry only.

Discuss opens the saved version without requesting a reply. The first human Send starts or reuses that card’s owned account discussion. Further messages retain its ID and reviewed context revision. Previously saved account conversation IDs and frozen requests keep their original associations. Results link to the source version and identify account Memory separately. The assistant identity opens Agent settings, scheduled tasks, Tools & connections, local activity and host setup.

Choosing Brief reply when saving a note requests record feedback with an exact saved version. Its run remains accessible on the note, including when the note is an owned synthetic example. A later human Send uses the card discussion. An interrupted account request can be checked using its original receipt. Native personal Agent discussions remain On this Mac. Review fresh context preserves earlier session references, raw messages and receipts, and uses the selected original and current setup on the next explicit Send.

## Skills and service connections

Library stores reusable Skills and connections for the signed-in workspace on this Mac. Create an instruction Skill or import a selected SKILL.md, then choose it in an Agent’s Abilities. Editing a Skill creates a new version; existing Agent selections and conversations keep their previous versions. Use the explicit Update action and Save abilities to apply a version to new conversations. Imported instructions do not install referenced scripts or global Harness extensions.

Connections use real MCP Streamable HTTP. Local services must use a literal loopback address; remote services require public HTTPS. No authentication and a write-only bearer token are supported. Bearer tokens stay in this app’s Keychain namespace. An existing bearer connection can update its token in place; that resets automatic approval and invalidates earlier run configurations. OAuth and arbitrary local process connections are not implemented.

A connection in Library grants no tools by itself. Select individual tools on each Agent; external tools default to Ask each time. The discussion shows the exact service, tool and arguments before Allow once or Decline, and keeps a service receipt afterward. Disconnecting a service or withdrawing a grant stops future use, including pending calls. A changed schema requires a new selection. An uncertain dispatch is retained without an automatic retry.

The broker checks both the conversation’s frozen configuration and current grants. Required connections block a run while leaving the original capture saved. Older conversations whose Skill provenance cannot be recovered ask for a new conversation. Library and Abilities are local in this slice; they are not yet phone-editable shared-service settings.

For a disposable local service, run `node apps/macos-prototype/tests/synthetic-service.mjs` and add the printed URL as a Local connection with no authentication. Select only `reading_hint` on a test Agent, then explicitly ask it to use the service and save a new Markdown plan. Disconnect it and stop the fixture after acceptance. The fixture only handles synthetic input; it is not a personal-data connector.

## Checks

```sh
node --test apps/macos-prototype/tests/*.test.mjs
node --check apps/macos-prototype/server.mjs
node --check apps/macos-prototype/web/app.mjs
npm run check
```

The focused tests cover path normalization/traversal and symlinks, protected original/storage paths, immutable sources, uncertain recovery, Host/Origin boundaries, duplicate invitation, one active run, environment revision ownership, same-session follow-up, exact tag reception, Save only, cancellation before dispatch and while running, verified partial outputs, and failed model-initialization recovery. Their Pi fixture performs no network/model requests. Real-provider acceptance is recorded separately from fixture checks.

See the [November 9 delivery record](../../docs/macos-capability-library-2026-11-09.md) for earlier provider and native acceptance evidence.

## Account-bound collaboration source — November 11

The source implementation can register enabled Pi contacts with the updated shared service through outbound account-bound requests. Tormie can discover recent host availability and request approval of a task with explicit source excerpts. The host executes through the existing Pi runtime and returns confirmed outcomes through a persistent result outbox. Cloud waiting does not block the local Pi queue. Both service and helper must be updated; this paragraph does not establish an installed or deployed release.

Delegated work receives only its supplied excerpts and cannot use full-card tools to expand them to whole records. Ordinary local Pi discussions and files remain local; delegation outcome text and artifact metadata return to the requesting account. No local file is automatically uploaded. Mac-origin Tormie requests freeze `builtin_tools_only:true`, retaining separate approval for web calls and delegation without silently enabling account MCP services. See [the tool assessment](../../docs/tools-exploration-2026-11-11.md).

## Phone conversations — November 12

The account-bound host advertises Pi, Codex and Claude readiness to the shared conversation directory. The native phone conversation can switch between these contacts and account Agents. Phone messages execute in a fresh conversation-only local runtime and return through a durable lease/result ledger. Credentials, ordinary pre-existing local conversations, local files and file/MCP grants stay on the Mac. Previously shared exact-version text excerpts remain in bounded shared history. Reconnecting the same installation preserves the shared contact and conversation UUIDs.

Direct remote chat is distinct from approved model delegation: delegation currently targets Pi, while direct phone conversations support Pi, Codex and Claude. Remote chat never inherits local tools, Skills or service connections. The Mac must run Tormie and retain network access; the phone shows stale/offline contacts in gray and keeps history readable. Shared file transport, host-management screens and merging ordinary local chats remain separate work. See [implementation and delivery evidence](../../docs/mobile-local-agents-2026-11-12.md).

See [interaction and visual contract](DESIGN.md) and the official [Pi RPC reference](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md).

## Note questions and the bundled CLI

The signed Mac installer puts Tormie in `/Applications` and registers `/usr/local/bin/tormie`. The app includes a native Rust command and the [Tormie Agent Skill](../../skills/tormie-cli/SKILL.md). The CLI runs before sign-in. In-place updates keep the app, CLI and linked Skill together.

Opening the signed app from a download reuses the existing `Tormie.app` in Applications. The install window shows where the app will go and stays open while the verified bundle is copied and the workspace launches. The installer keeps the previous bundle until the new workspace reports that it opened, and restores it if a failed launch can be rolled back safely.

1. Open the installed copy and choose **Help → Install Command Line Tool…**. The panel shows the bundled version and the current links. The CLI’s `tormie doctor --fix` can open the same panel. Opening it changes nothing until you choose an action.
2. For Finder or disk image installs, choose **Install CLI** to link `~/.local/bin/tormie`. Add that directory to your shell’s PATH if needed. If an earlier signed Tormie app or a managed standalone CLI owns this link, choose **Switch CLI**. Keep the standalone binary in place to use **Restore Standalone CLI** later. The panel leaves custom commands and `tormie-mcp` alone.
3. Include the Agent Skill with the command, or choose **Install Skill** if the command is already linked. Reload compatible Agents to discover `~/.agents/skills/tormie-cli`. The Skill provides instructions. Each host still needs its own authorized access.
4. Check `type -a tormie` and `tormie doctor --json` in a new terminal. If a custom command or Skill occupies a destination, inspect it first and decide which copy to keep.

If the package detects custom runtime settings in an older system app, quit Tormie and open the signed ZIP from the same release first. This transfers the old settings before replacement. If both Applications folders have a copy, move the user copy out of `~/Applications` so the ZIP handoff can update the system copy. Check that it opens the intended desk before retrying the package.

Use **Help → Prepare for Reinstall…** to remove the app and its managed CLI and Skill links while keeping the local desk. This restores a previously switched standalone command if the saved link and executable still match the managed layout. macOS asks for an administrator when removing a system installation. The CLI account link has its own lifetime. Run `tormie auth disconnect` before removal if you want to revoke it immediately.

### Build a distribution release

Run `python3 scripts/release/macos.py --app PATH/TO/Tormie.app --output RELEASE_DIR` on the signing Mac. The release contains a signed and stapled `.pkg`, the Sparkle `.zip`, and a receipt with each artifact’s digest and notarization ID. Stage both with `scripts/release/macos/prepare_appcast.py` and use the updated `serve_preview.mjs` to serve the installer. The download page uses the package, while the signed appcast points to the ZIP. A separately built `--image-only` release can be included with `--dmg-release`.

The signing keychain must contain valid **Developer ID Application** and **Developer ID Installer** identities for the same Tormie team, each with its private key. Check the installer identity with `security find-identity -v -p basic`. The Apple Developer Account Holder can install an existing same-team signing identity or issue a new Developer ID Installer certificate from a CSR generated on the signing Mac. Import the resulting certificate into the keychain that owns the CSR’s private key. The release also needs the existing notary service credential. [Apple Developer ID certificates](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) · [Create a CSR](https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request)

```sh
tormie --version
tormie doctor --json
tormie help
tormie auth connect --expected-email <intended-signed-in-account>
tormie auth status
tormie agent status
tormie search --query "project decision" --limit 5
tormie context get --query "project decision" --include-memory
tormie auth disconnect
```

Connecting is explicit. The command verifies the signed Mac app, its effective preserved service/data settings, cached account and live session identity, then issues a separate 30-day token with only `records:read`, `messages:read` and `space:read`. The credential lives in its own Keychain namespace. Status verifies it live; disconnect revokes only that token. An explicit different origin requires its own explicit credential. Failed or uncertain issuance retains a unique reconciliation marker rather than silently creating more tokens. No note data or credentials are returned by setup.

Terminal-capable third-party Agents use the portable Skill and JSON help/schema. Local Pi, Codex and Claude inside Tormie retain their isolated tool broker: note questions receive retrieval guidance based on the frozen granted catalog. Custom/disabled grants are respected. The shared cloud Tormie Agent continues to use its existing tool discovery and admitted Space Memory. Citation links identify inspected record versions and layers; a source quotation never grants tools or permission to write.

For isolated account acceptance, launch a separate bundle with explicit `TORMIE_PROTO_DATA`, `TORMIE_SERVICE_URL` and a unique `TORMIE_SESSION_NAMESPACE`. The namespace changes only the app-session Keychain key, leaving the ordinary signed-in account intact. Do not copy a private account cache or alter global preserved defaults for a test.

For an isolated Claude executor, the host projects only allowlisted authentication/model environment values from the selected vendor user settings, preserving explicit process overrides. A legacy stored API key is a fallback only when no auth override is present. It never imports vendor hooks, MCP servers, helper commands, global instructions or project history. Missing/invalid configuration remains unavailable rather than changing accounts.

### Mac chat and ACP

Shared conversations with Mac responders use ACP v1 over stdio. The host keys an active session by service, owner, conversation and responder. Older services without a conversation ID use the task ID. A fresh session receives only the admitted turn and its approved history. All tool rounds in the turn share it. The account service owns continuity across turns, including revocation and source checks. Changing workspace, cancellation and completion retire the child. Never replay a failed prompt automatically.

The bundled adapter runs the installed Codex and Claude CLIs or isolated Pi RPC behind ACP. It receives its launch profile on a private pipe, with no account bearer token. The parent owns tool discovery, approvals and source validation. New services advertise a lightweight renewal check. Earlier releases use discovery to validate the same lease. Tormie cloud and local non-shared workflows keep their existing execution paths.

Connect Agent opens a separate temporary ACP v1 session over stdio. No Tormie draft, account history, note references or MCP servers are attached. The client declines tool permission requests and offers no file or terminal methods. A local executable still has the OS access of the signed-in Mac user and can use its own credentials, provider, tools and storage. Only connect trusted programs.

The native confirmation binds the launch to the resolved path. The curated Codex and Claude Code entries use pinned lockfiles from the ACP Registry packages with npm lifecycle scripts disabled. Installed adapters are detected separately from native CLIs. Other Agent accepts a standalone executable with no arguments. Closing the chat, stopping a request or changing workspace ends the session. Tormie does not save these turns to the account.

Run `node --test apps/macos-prototype/tests/acp-client.test.mjs` for the synthetic protocol tests.
