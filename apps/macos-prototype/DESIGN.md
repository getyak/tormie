# Pi on Mac prototype

Status: owner-requested runnable local prototype. This is a separate acceptance surface, not a migration of the shared production service or an installable public release.

## Experience

The owner-requested November 9 refinement makes capture primary: neutral navigation, a centered top composer and white note cards, with the authored discussion opened only on request. This supersedes the earlier permanent three-column/fog-sage presentation. Use a full-size native macOS window, real traffic lights, a native folder/skill picker and a small shared HTML/CSS/ES-module frontend. Existing repository Web code uses native modules; the prototype follows that convention rather than adding a framework or database. A Node child manages Pi through its documented RPC interface. The Mac application owns only its own helper and Pi sessions.

The complete slice is discovery, Agent creation, Agent-scoped instructions/workspace/tools/skills, one-record invitation, real streamed execution, verified file result, exact-original inspection and follow-up in the same Pi session. Also support optional automatic reception for new captures, stop, failed/interrupted states and persistence across relaunch. Multiple named Pi contacts use independent settings and sessions. The November 11 continuation adds bounded Codex and Claude Code chat adapters. All contact entrances open a separate direct conversation; Agent details retains setup. Those two clients have conversation and selected instruction Skills, while Pi retains file and service tools. See [the implementation boundary](../../docs/macos-agent-connect-chat-2026-11-11.md).

The explicit example workspace starts with three synthetic records. A signed-in workspace uses its own verified account cache and shared originals. No existing Pi conversation is read. Synchronizing or restoring records never dispatches Pi or transcription. Native account authentication and session isolation follow the [account synchronization design](../../docs/superpowers/specs/2026-11-09-macos-account-sync-design.md). Pi retains its provider/model credentials. We reuse its selected model but explicitly choose this prototype's tools and resources; we do not claim to inherit every installed extension. External service management is left in Pi and is not represented by inert settings.

## Visual contract

In the signed-in account workspace, AppKit owns the compact toolbar, sidebar toggle and View menu command. WebKit hides its toolbar once the native window acknowledges the handoff. The chat surface uses a smaller inset and denser controls. The primary Send button and focused composer follow the macOS accent. Content stays on opaque surfaces and the side-chat picker respects Reduce Transparency.

Reference concepts are saved outside Git in the current chat's pi-macos-suite/concepts directory. The accepted earlier workspace supplies the three-column structure. The creation and result references supply the two added states. Current Mac tokens: paper #ffffff, field #fafafa, sidebar #f7f7f5, ink #292929, secondary #73736f and line #e9e9e7. Sage is reserved for focus and meaningful state; large navigation fills and vertical rails are removed. Main text 15px/1.65; UI 13px/1.45; metadata 12px; pane headings 23px semibold. Use the system font, thin consistent outline icons, 12px card/input radii and 8px button radii. No cards around ordinary form labels. Dividers separate genuine objects. Save/Send are disabled when empty. Reduced-motion removes spinner/transition motion.

## State and authority

Save the original before dispatch. A frozen version and Agent configuration accompany each admitted run; invitation retries reuse an idempotent receipt. Reopening a card never reruns it. Follow-ups are actual human messages in the same record/Agent thread. Replies and artifacts remain separate from the original. Edits preserve versions and require explicit processing of the new version.

Agent creation defaults to invitations only. Automatic routing applies only to later captures, not the synthetic seed or old records. A capture stores its chosen recipients. Disabling an Agent stops new reception and requests cancellation only for its prototype-owned work. Process exit/relaunch marks uncertain dispatched work interrupted; it never silently dispatches it again. A successful RPC prompt response is acceptance only; completion waits for agent_settled plus an actual non-error assistant result. Cancellation waits for acknowledgement.

Allow only selected built-in read/write/edit tools. A prototype-owned Pi extension enforces workspace paths and prevents modifying immutable input snapshots. Explicitly selected Skill files are readable. Shell and arbitrary global extensions are outside this first prototype. Only confirmed successful writes become artifact candidates; read each candidate back, copy an immutable bounded text preview and retain its hash. A readable local result is not described as synced to a phone or service.

The loopback server binds 127.0.0.1 only, validates Host and Origin, uses an HttpOnly SameSite cookie and returns no credential fields. No secrets appear in URLs, UI or logs. User-selected file paths stay local. The native bridge accepts only folder/skill pickers, owned-artifact reveal, same-service native authentication and native window actions. Workspace identity and generation are checked before and after asynchronous native actions.

## Acceptance

Create Pi through the UI. Invite it to the synthetic reading record. Its real local session reads the supplied synthetic preferences, creates a reading-plan.md file and returns a useful response. Open the verified artifact and send a follow-up in that same thread. Confirm original text/version and session identity remain unchanged. Exercise second Agent creation, automatic routing on a fresh capture, duplicate invitation, cancellation, error, rejected path, relaunch and narrow layout. Capture actual browser and macOS screenshots; compare layout, typography, palette, boundaries and control states with the references. Keep the runnable bundle and evidence outside Git.


## Account continuation

The iOS companion and wording anchor a quiet, paper-white sign-in surface. Provider availability comes from the shared service. Keep email beneath a disclosure, use 48px fields, and restore sessions before showing sign-in. The bottom account row opens real identity, count, sync state and sign-out. Never put the service URL or bearer credentials into the product flow.

A recent page opens immediately; earlier records fill the account cache without mounting the whole archive. Search and expanded history refresh on original-record revisions. Inviting or editing requires the version the person actually saw. Each media element is retained across ordinary renders. Upload conflicts are visible through the card and account menu; recovery preserves the failed original and frozen request, creates a fresh card explicitly, and does not invite an Agent. Pi replies and files remain local and are described that way in account details.


## Capture-first window refinement

See the [November 9 capture refinement](../../docs/superpowers/specs/2026-11-09-macos-capture-refinement-design.md). The normal window puts a lightweight composer above a centered note stream. Plain card clicks leave discussion closed; real Agent replies have a compact authored preview with an explicit discussion action. Original note line breaks and versions remain inspectable. Incomplete Markdown stays valid note content.

The native window can shrink to 380×280. Quick note (420×340) and Expand share the same editor, draft, receiving choice and selection. The previous normal frame is restored. Resizing reflows without remounting the draft editor. Pinning uses the real reversible native window level. Small-window account access remains available through the expandable sidebar outside quick capture. Native frame autosave and a real drag region are included. Keyboard shortcuts are Command-Shift-N for Quick note, Command-1 for Expand, Command-2 for Medium, Command-Shift-P for Keep on top, and Command-Return to save the focused capture.

Input composition is bound to its owning workspace and session generation. Normal sync updates wait for composition to finish; an account transition immediately clears the prior surface and rejects late events. Formatting and window controls preserve the capture's own selection independently of button focus. New macOS-specific transparent icon art is packaged as an ICNS with native sizes; iOS artwork is unchanged.

## Work beside its source

The [November 10 refinement](../../docs/superpowers/specs/2026-11-10-macos-record-work-ui.md) uses the current Mac capture surface. The normal view remains a note stream with discussion on request. Body writing keeps its shared 16px/1.75 scale; secondary controls use readable contrast rather than uniformly pale text. Empty Save remains disabled.

Each processed note shows the latest relevant run for each Agent, prioritizing the current source version and retaining any active earlier-version work. Run order determines recency across reused discussions. Show actual state and public activity only. Ordinary notes have no reserved Agent area.

Long replies open a separate reader with the frozen source version, original or transcript provenance when known, and an explicit Continue discussion action. Unknown legacy provenance is labeled Source text. A background edit of the current note does not replace an unchanged reader or reset its focus and scroll. Escape returns focus to its entrance. Opening a result or source never dispatches work.

The [capture scroll refinement](../../docs/superpowers/specs/2026-11-10-macos-capture-scroll-design.md) keeps search, writing and tools above a separately scrolling note region. Long live or source drafts scroll internally. Incoming notes preserve the visible note and offset; keyboard browsing keeps focus. Quick note retains the draft and reading position through native resize timing. A changed search starts at its first result. The column edges, tighter capture height and quiet boundary keep writing reachable without covering the records.

## Responsive workspace chrome

The [November 10 shell refinement](../../docs/superpowers/specs/2026-11-10-macos-shell-polish.md) uses system typography with clearer navigation weights and a reserved account/local-connection footer. The chrome uses white paper, field #f2f4ef and sidebar #f8f9f6, with 14px navigation, 13px controls and 12px metadata; reading retains its existing 16px scale. These chrome values supersede the earlier outlined-card baseline. Navigation and Agents scroll independently, retaining their reading position and keyboard focus on background updates. Explicit narrow-window navigation remains available even in the compact380×280 capture layout. Remove the decorative sidebar slogan. Separate capture, originals and Agent work through spacing, paper/field contrast and readable labels; outlines remain for deliberate focus/selection rather than every object. Ordinary cards keep a visible ellipsis, with other shortcuts revealed by hover, keyboard focus or touch availability.
