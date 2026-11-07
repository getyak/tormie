# Decisions

## 2026-10-31 — Lazy chat tools and private MCP management

The owner requested real chat MCP execution through `search_tools`, user-configurable services, common presets and recommended MCP management on the Mac mini. Implementation initially exposes only discovery, then loads matching tool definitions. Exact-argument approval is the default; selected-tool automatic grants are explicit and revocable. Tool activity and external results stay separate from original records and human messages. API tokens, feedback, schedules and older clients without approval UI do not silently gain tool authority.

The agent selected an independent Docker MCP Gateway using the host's existing Docker/Colima environment. Its initial managed Time tools have no personal account credentials; other presets use per-user grants. Private staging, verified backup/restore and real-model acceptance preceded service activation. This selects neither a public hosting platform nor a native publication. See the [delivery record](chat-mcp-tools-2026-10-31.md).

## 2026-10-31 — Conversational onboarding and workspace entry

The owner selected Chat for first-use onboarding, with Tormie guiding the first original record and optional third-party/MCP connections. Completed/skipped ordinary new sessions start in Records. Short returns preserve the active page; explicit reply/conversation entry targets that conversation. Finishing the guide does not force a page change.

Local implementation adds account-owned progress and agent-owned remote HTTPS MCP connections. Initial compatibility is Streamable HTTP with no credentials, bearer or compatible dynamic-registration OAuth; reviewed tool calls are deliberate actions in Connections. Automatic model tool invocation, local MCP execution and push delivery remain separate capabilities. See the [delivery and acceptance record](onboarding-and-connections-2026-10-31.md).

## 2026-10-30 — Email password minimum

The owner requested lowering the Web-only ten-character restriction to six characters. The implementation accepts six or more characters, matching the existing shared server. Web registration, sign-in and password updates use that same threshold and matching copy. Existing identities and record ownership retain their current rules.

## 2026-10-30 — Web card workspace refinement

The owner supplied a flomo Web screenshot and explicitly requested a similar card-based aesthetic and experience while retaining Tormie's own artistic identity. This supersedes the earlier open-stream/bottom-capture Web working defaults.

Implementation choices: light workspace navigation, visible feed search, a top capture card, continuous white note cards, quiet timestamp and more-actions within each card, and a separate persistent conversation. Preserve paper/ink/sage materials and the folded-paper identity. The reference's private text/statistics are not reused, and unsupported features are not represented as available controls. This does not select a new stack, data model, provider, native layout or deployment.

## 2026-10-30 — Product name and domain

Confirmed by the owner:

- Product name: **Tormie**.
- Domain: **tormie.com**, purchased through Cloudflare.
- Repository owner: **getyak**; repository name: **tormie**.
- Primary product audience: English-speaking users.

Domain registration has been checked separately from deployment. No product deployment is claimed.

The names Mori, Moray, Jotvale and Midge record earlier exploration. They are not current alternatives to the approved Tormie name.

## 2026-10-30 — Project foundation

The initial repository is private. GitHub holds source and reviews, Linear tracks planned work, and Notion holds project knowledge and decision records. This initialization creates a working foundation; it does not choose an application stack or publish a site.

## Still open

- Final wordmark and production icon assets. The anime folded-paper character direction is selected; its prototype artwork and state library do not finalize production assets.
- Public/multi-node infrastructure, production encryption and release policy. The owner-selected private shared service has an explicit initial implementation ADR.
- Offline behavior, multi-device sync and recovery design.
- Privacy and encryption implementation, connected-agent permissions and verification.
- Release scope and real-device acceptance criteria.

## 2026-10-30 — Initialization and prototype migration

The owner requested project organization, brand and design guidance, suitable collaboration templates and migration of the existing code. This authorizes the local foundation work described in [migration.md](migration.md).

Agent-selected implementation defaults for this request:

- Keep the final Web v3 and native iOS v8 explorations in `apps/web/` and `apps/ios/`; use the Tormie name and separate local storage identities.
- Use the design-consultation document structure for `DESIGN.md`, grounded in the existing record workspace. Retain platform typography, white canvas, a date rail, gray support surfaces and subdued green for source/focus cues.
- Keep `AGENTS.md` as the shared instruction source and `CLAUDE.md` as a short tool entry point.
- Preserve the data/event contracts as explicit proposals. Their migration does not implement an API or select a database.

These defaults are reviewable starting points, not a record of separate owner approval of every visual detail. The later character-direction selection is recorded below. The production icon and wordmark still need a decision. No DNS, email, deployment, organization membership or account administration operation is included.

## 2026-10-30 — Folded-paper companion direction

The owner selected the second icon concept, the folded-paper companion, and requested a more anime-like, personified and distinctive character. The following request authorized batch imagery, dynamic effects and App/chat integration.

Implementation defaults for that request: seven transparent poses, the existing green icon exploration, finite action-triggered motion, and a local interactive character specimen. Web and SwiftUI surfaces use the same assets for identity, conversation and state feedback. This records the selected direction and delivered prototype work, not owner approval of each pose or a final production icon. See [the companion system](brand-companion.md) for files, boundaries and acceptance evidence.

## 2026-10-30 — Shared product and owner-selected host

The owner requested real email/Google/Apple account continuity, cross-platform records and messages, metadata, AI/voice, CLI/MCP, a bounded harness, flomo ingestion and measured interaction quality. They explicitly selected their Mac mini service for the backend and database. This supersedes the earlier scaffold-only infrastructure boundary for this work; it does not authorize unrelated DayPage changes or public DNS/email operations.

The existing Supabase environment belongs to an inactive DayPage project and is not reused. Tormie uses the independent shared-service implementation in ADR 0001 and a separate HTTPS port, preserving the host's existing root service. Canonical identity linking is explicit; an email match never merges a new provider identity. The owner subsequently authorized direct registration of Tormie’s Google/Apple clients. Both are configured on the private service; actual owner linking, repeat sign-in and remaining gates are recorded separately in the delivery record.

New interactive captures may request a brief AI expression after durable saving, with visible opt-out. Supplied flomo history is imported without model or ASR processing. Exact originals, explicit versions, derived transcripts and source-linked replies remain distinct. The current voice preference is Doubao, with trusted local conversion for unsupported recording containers and no silent provider fallback.

Actual service/import/provider measurements and unfinished gates are in `docs/delivery-2026-10-30.md`. No production-readiness score or all-platform physical-device acceptance is recorded.

## 2026-10-30 — Fluid reading and conversational companion

The owner requested smoother dock merging and card expansion, double-tap editing, a dark capsule-style Tormie header with transparent native glass side controls, readable assistant Markdown and no duplicated assistant source cards. They supplied the companion personality reference. The implementation preserves inspectable sources in a quiet reply menu and stores the personality as versioned server instructions. Later in the session the owner explicitly selected simulator acceptance instead of physical-device testing. See [the refinement record](reading-conversation-2026-10-30.md) for checks and unresolved performance-score gates. These are local changes; no service deployment or TestFlight upload is implied.

## 2026-10-31 — Conversation composer and multimedia

The owner requested continued deep refinement of message typography, voice and photos. Implementation reuses the existing original-record/version model: originals are kept in Records and sent as explicitly distinguished attachment sources, rather than introducing another media ownership schema. Draft selection stays local. Sending, ASR and image understanding are separate visible actions. The current DeepSeek Flash configuration supports bounded viewing-copy analysis without choosing another model. Raw images and audio are not interpreted automatically; photo consent applies only to current attachments and is reset across accounts and completed drafts. See [the composer refinement](conversation-composer-2026-10-31.md). This remains local work, not a service/TestFlight release.

## 2026-10-31 — Compact native capture and video diaries

The owner selected direction A from the native simulator comparison, requested equal-size side controls with Search on the right, and confirmed that the three capture shortcuts should be configurable. This supersedes the earlier dark identity capsule and three separately tinted capture surfaces. The menu and horizontal paging retain explicit access to both workspace pages.

The owner requested video diaries from Add, defaulting to the front camera, and fitting both portrait and landscape images. Implementation preserves locally recoverable account-bound original video, uses deliberate camera recording and explicit saving, and does not request AI/transcription for video. Photo-AI remains an explicit draft-level choice in photo preview, with its full multi-photo scope stated there. Actual evidence and remaining device gates are tracked in [the native capture delivery](native-capture-2026-10-31.md).

## 2026-10-31 — Tormie's space and the shared Agent module

The owner corrected the Tormie title action: it opens Tormie's own space, while app/account settings move into the left menu. They supplied a companion-profile reference with Soul and Memory, requested agent configuration, links, Skills, Prompt and scheduled tasks, then explicitly requested one module for all future agents.

Implementation uses a common owned-agent interface and isolated versioned spaces/conversations. Tormie remains the default; new agents reuse the same views, configuration and bounded run service. Native sections are Overview, Connections and Activity. Memory is curated with optional immutable sources; Skills are instruction-only. Schedules start paused and require explicit Enable. This is local implementation, not a service deployment, real-user task activation or release. See [the Agent module record](agent-module-2026-10-31.md) and [ADR 0002](adr/0002-shared-agent-module.md).

## 2026-11-01 — Clickable hierarchical record tags

The owner requested flomo-like clickable tags and a lightweight tag-filtered reading view, explicitly asking for design and implementation. The implementation retains inline `#parent/child` paths, scopes Records to exact paths plus slash descendants, supports text search within that scope and provides an explicit Clear action. Inline clicks remain separate from card expansion/editing.

Agent-selected implementation choices are a shared precise parser, a rebuildable account-owned tag index, a server scope echo to reject older services that silently ignore filters, and small Web/SwiftUI additions. Save/edit synchronizes inline tags while preserving source originals and old versions. This does not activate archive import, a private-service deployment or TestFlight distribution. See the [design](superpowers/specs/2026-11-01-clickable-record-tags-design.md) and [implementation plan](superpowers/plans/2026-11-01-clickable-record-tags.md).

## 2026-11-01 — Separate assistant test and owner-private identities

The owner explicitly corrected the account model: `test@cubxxw.com` is for assistant testing, while `3293172751nss@gmail.com` is the owner's private account. Different emails require independent account identities and data workspaces. Multiple login methods for one email do not authorize linking a different email to the test workspace.

Earlier shared-UUID observations and import acceptance describe an erroneous existing binding; they do not establish the approved privacy model. The supplied flomo archive is test data, not a general private-account access grant. The assistant recorded this correction and verified identity metadata only. No live identity, account ownership, credential, session or data reassignment has been performed under this correction. The mixed live workspace must not be used for further testing until isolation is verified.

## 2026-11-01 — Account isolation deployed

The owner explicitly authorized implementation and consistent online deployment after correcting the test/private boundary. The original UUID, all private data and Google/Apple subjects were preserved for the private email. A separate test UUID retains the testing password and receives only the supplied archive. Old mixed authority was revoked; provider and browser-context guards prevent recurrence. The private service/Web and internal native0.1.6/build1007 are verified within the scopes in the [delivery record](account-isolation-2026-11-01.md). Earlier shared-UUID results do not authorize treating the private identity as the assistant's workspace.
