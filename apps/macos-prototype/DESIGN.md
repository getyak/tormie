# Pi on Mac prototype

Status: owner-requested runnable local prototype. This is a separate acceptance surface, not a migration of the shared production service or an installable public release.

## Experience

Keep the approved three-column Tormie workspace: fog-sage navigation, paper-white record cards and an authored discussion inspector. Use a full-size native macOS window, real traffic lights, a native folder/skill picker and a small shared HTML/CSS/ES-module frontend. Existing repository Web code uses native modules; the prototype follows that convention rather than adding a framework or database. A Node child manages Pi through its documented RPC interface. The Mac application owns only its own helper and Pi sessions.

The complete slice is discovery, Agent creation, Agent-scoped instructions/workspace/tools/skills, one-record invitation, real streamed execution, verified file result, exact-original inspection and follow-up in the same Pi session. Also support optional automatic reception for new captures, stop, failed/interrupted states and persistence across relaunch. Multiple named Pi contacts use independent settings and sessions. No other harness is advertised as executable in this slice.

The dedicated local dataset starts with three synthetic records. No production account, archive, private workspace, login credentials or existing Pi conversation is read. Pi retains its provider/model credentials. We reuse its selected model but explicitly choose this prototype's tools and resources; we do not claim to inherit every installed extension. External service management is left in Pi and is not represented by inert settings.

## Visual contract

Reference concepts are saved outside Git in the current chat's pi-macos-suite/concepts directory. The accepted earlier workspace supplies the three-column structure. The creation and result references supply the two added states. Approximate CSS tokens: paper #ffffff, field #f8f9f7, sidebar #e9efea, ink #202b25, secondary #657169, hairline #dde3dd, accent #46664f. Main text 16px/1.55; UI 13px/1.45; metadata 12px; pane headings 23px semibold. Use the system font, thin consistent outline icons, 12px card/input radii and 8px button radii. No cards around ordinary form labels. Dividers separate genuine objects. Save/Send are disabled when empty. Reduced-motion removes spinner/transition motion.

## State and authority

Save the original before dispatch. A frozen version and Agent configuration accompany each admitted run; invitation retries reuse an idempotent receipt. Reopening a card never reruns it. Follow-ups are actual human messages in the same record/Agent thread. Replies and artifacts remain separate from the original. Edits preserve versions and require explicit processing of the new version.

Agent creation defaults to invitations only. Automatic routing applies only to later captures, not the synthetic seed or old records. A capture stores its chosen recipients. Disabling an Agent stops new reception and requests cancellation only for its prototype-owned work. Process exit/relaunch marks uncertain dispatched work interrupted; it never silently dispatches it again. A successful RPC prompt response is acceptance only; completion waits for agent_settled plus an actual non-error assistant result. Cancellation waits for acknowledgement.

Allow only selected built-in read/write/edit tools. A prototype-owned Pi extension enforces workspace paths and prevents modifying immutable input snapshots. Explicitly selected Skill files are readable. Shell and arbitrary global extensions are outside this first prototype. Only confirmed successful writes become artifact candidates; read each candidate back, copy an immutable bounded text preview and retain its hash. A readable local result is not described as synced to a phone or service.

The loopback server binds 127.0.0.1 only, validates Host and Origin, uses an HttpOnly SameSite cookie and returns no credential fields. No secrets appear in URLs, UI or logs. User-selected file paths stay local. The native bridge accepts only folder/skill pickers, owned-artifact reveal and native window actions.

## Acceptance

Create Pi through the UI. Invite it to the synthetic reading record. Its real local session reads the supplied synthetic preferences, creates a reading-plan.md file and returns a useful response. Open the verified artifact and send a follow-up in that same thread. Confirm original text/version and session identity remain unchanged. Exercise second Agent creation, automatic routing on a fresh capture, duplicate invitation, cancellation, error, rejected path, relaunch and narrow layout. Capture actual browser and macOS screenshots; compare layout, typography, palette, boundaries and control states with the references. Keep the runnable bundle and evidence outside Git.
