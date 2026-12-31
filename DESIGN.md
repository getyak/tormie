# Tormie design baseline

In Web and Mac discussions, show a compact excerpt of a proposed note change in the reply. Show insertions and removals with their full counts. Apply changes saves the complete proposal in one click. Full diff opens the optional detail view. Use a single column with line numbers, plus and minus signs, muted green additions and muted red removals. Highlight the changed text within paired lines. Fold long unchanged passages and keep the original and revised Markdown available in the same frame. Keep Cancel and Save note version in reach while scrolling. A stale proposal cannot be saved. Reopening a saved change shows its original comparison and version receipt.

On Web and Mac, a settings row already frames its value. Align the value and a small inset chevron at the trailing edge. Show a soft fill on hover and a visible focus ring for keyboard users. Keep a subtle outline on standalone form fields. Keep the native select as the form control with the shared chevron and text clearance in desktop-surface.css. Keep the system arrow and system menu in forced colors.

Use one raised surface for choices and quick actions. The checkmark identifies the saved value. A separate sage highlight follows the pointer or keyboard. Opening, browsing and cancelling never change the saved value. Anchor to the trailing edge, flip above the field when needed and scroll long lists. Reserve 44 points for touch. On iOS use inline pickers inside native menus with stable ordering. Windows keeps WinUI menu behavior and theme resources.

On iPhone, each synced note has a quiet quote bubble before More. Tap to open its discussion in the Chat page. Keep a two-line source preview above the conversation and a reachable Insight action beside the composer. The history button opens other saved replies. Leave the capture and Main Chat drafts untouched. Swipe right in left-to-right layouts to reveal a sage Insight action with a white sparkle. A full swipe runs it in place. Show progress on the original card and clear its unread dot when the latest reply comes into view. This supersedes the November 8 Reference swipe and November 11 Replies sheet as the primary entry.

The Notes calendar helps people return to a day without interrupting reading. Borrow the small activity marks from [Obsidian Calendar](https://github.com/liamcain/obsidian-calendar-plugin) and the separate day selection treatment from [HorizonCalendar](https://github.com/airbnb/HorizonCalendar). On Mac and Web, use one 4-point dot below an active date. Its tint deepens at 2, 3 and 6 saved notes. Today has a light neutral background. Only the selected date gets a solid sage fill. Speak exact daily counts and show them on hover or keyboard focus on desktop.

On Mac and Web, the chevron beside the month folds the grid into one row. Keep that choice with the workspace sidebar preferences. On iPhone, the menu shows the week containing the selected date or today. Each mark opens that local day in Notes. Expand the native sheet or tap the month for the full calendar. Keep the focused week visible as other weeks appear, following the [FSCalendar transition](https://github.com/WenchaoD/FSCalendar/blob/master/FSCalendar/FSCalendarTransitionCoordinator.m). Let [native sheet resizing](https://developer.apple.com/documentation/swiftui/view/presentationcontentinteraction(_:)) own the drag. Use the same four density levels on the day surfaces, a fine outline for today and a stronger outline for selection. In Notes, the date and tag intersect. Tap either filter or its original target again to remove just that condition. Clear removes the day, tag and media type together while keeping the selected reading order. Monthly totals cover all saved notes in the account. Filtering uses local capture dates, and unavailable counts never imply an empty month.

On Mac and Web, Calendar is a full workspace page next to Notes and Chat. The sidebar month title opens the displayed month. Keep the date grid, fold arrow and drag gesture independent of that click. In Month and Year, the page owns date navigation. Select a month in Year by its heading. The sidebar date picker filters Notes or jumps between days in the day reader. Keep it off other pages and restore the previous Notes filters and reading position on return.

More lists available destinations absent from the sidebar. Customize sidebar opens a separate checklist in the same popover. Each row toggles visibility without navigating. Keep the date picker separate from the Calendar destination and identify where it appears. Preserve existing pin, order and fold preferences. The separation follows [VS Code's layout controls](https://code.visualstudio.com/docs/configure/custom-layout). Keep customization visible to keyboard and touch users.

As in [FullCalendar's multi-month grid](https://fullcalendar.io/docs/multimonth-grid), adapt column count to the calendar pane. Prefer four columns at the standard Mac window width. Year uses stable density bands starting at 1, 3, 6, 12 and 24 notes per day. This keeps busy days distinct when comparing years. Keep exact counts in date labels and tooltips. Month and the date picker retain their existing dot scale.

Show a small preview of the earliest saved note in each active day, with its daily count. Keep empty days quiet and distinguish unavailable data from zero. When seven previews no longer fit across the window, keep the calendar compact and move previews into a list below it. The year view only needs daily counts. Read a day in capture order, oldest first, with a link from each time to its original. Voice durations come from saved metadata and transcripts are labelled. Ask Tormie starts with a blank, date-specific draft. Only Send starts a Notes investigation, with that local day's bounds.

On iPhone, tap the selected Notes title to choose a media type or change the capture order. From Chat the first tap still switches pages. Text shows notes without attachments. A mixed note belongs to each media type it contains. Show only active filters and nondefault order below the title, wrapping at narrow widths. Search starts with the same day, tag, type and reading order. Changes in Search stay local to that search. An unconfirmed order or incomplete media scan must never claim a complete result set.

In the expanded Mac Notes writer, Float this draft moves the mounted editor to a small window near the top right of the current display. The pin controls its window level. Expand workspace returns to the prior frame and reading position. The global Quick Note shortcut keeps an independent draft and its own pin. This combines the temporary writing surface in [Plume](https://github.com/jorben/plume) with the per-window control in [Tack](https://github.com/boyanangelov/tack). A second editable copy would risk conflicting changes to unsaved text and attachments.

On Web and Mac, give overflow actions an icon and a text label. When the toolbar has room, open recording choices directly. Otherwise show Recording options as a second page inside More tools. Use the keyboard return behavior of [Radix submenus](https://www.radix-ui.com/primitives/docs/components/dropdown-menu) within the same popup so the choices fit a small writing window. Each choice starts recording. Keep the local preview and the disclosure that audio goes to Doubao beside their respective actions.

On iPhone, Notes search opens a separate Notes research conversation for explicit questions and follow-ups. The last session can resume from the same keyword. Replies link to exact saved source versions. In Chat, each reply has its own collapsed Notes research details. Reviews that need a decision remain visible with their turn.

Mac account Notes can sync from the top of the feed with a trackpad pull, View → Sync Notes, or ⌘R. The pull indicator follows the gesture and arms at a distance threshold. Reversing below the threshold or cancelling returns it to rest. Releasing while armed syncs eligible saved notes and refreshes the active feed. The pull hint ends at release. A single button beside the Notes title shows sync state on Mac and Web. Keep it still during routine feed checks. A clock indicates pending saves. A red outlined exclamation mark signals a problem until recovery. Hover or focus for context and press to retry. Respect Reduce Motion and keep the feed and drafts available during sync.

In the Notes title menu, Show Agent replies controls card previews across reading, search and filters. Start with previews hidden and remember the choice on this device per workspace. Keep pending approvals reachable without showing reply text. This display preference leaves discussion history, automatic replies and the original note unchanged.

[Mac Mail and Safari](https://www.apple.com/os/macos/) establish the desktop top-edge gesture. [Material 3](https://developer.android.com/reference/kotlin/androidx/compose/material3/pulltorefresh/pullToRefresh.modifier) provides the release threshold model, and [Gmail](https://support.google.com/mail/answer/6383854?co=GENIE.Platform%3DiOS&hl=en) uses short-lived inline feedback. Tormie keeps AppKit and WebKit scrolling in control and uses a lightweight indicator with [optional motion](https://developer.apple.com/design/human-interface-guidelines/motion).

Chat drafts keep attachments in one horizontally scrolling row above the message. On Mac and Web, new Notes, annotations and inline edits use the same row below the writing area for new photos and files. Photos use square thumbnails. Files show a name and size, with a type icon when available. A separate corner button removes one item without touching the caption. Opening a tile reveals the full preview or file details and original-file actions. Recording controls stay available for playback and deliberate transcription. Routine draft saves stay quiet. Keep failures and processing choices visible.

Desktop Chat keeps Chat history and Sources beside each other in the header. Only one panel opens at a time, leaving messages and the composer in place. Use the [assistant-ui thread list](https://www.assistant-ui.com/elements/thread-list) as a reference for switching and starting conversations. Follow the [Radix popover](https://www.radix-ui.com/primitives/docs/components/popover) pattern for dismissal and keyboard focus. Keep search above the scrolling list and mark the active conversation with a check. Sources separates notes selected for this chat from earlier notes in the last reply’s context. Load those previews only when visible.

Each side chat retains its own draft. Jump to latest returns to the newest messages without replacing the draft. Sends appear immediately and retain their order within the conversation. An unfinished upload or acknowledgement affects only that conversation. On services that support continuous chat, another message can be sent while the Agent is replying.

Web and Mac account Notes open with the same compact writer above the chronological feed. The expanded writer exposes formatting, attachments, recording and location controls. Web also offers Markdown source editing. The repository field appears only after choosing Find references from More. Opening Notes leaves keyboard focus available for navigation. The compact writer is the single in-page entry for a new note or a retained draft. The native New Note command focuses it. File selection errors appear once in the attachment area and clear when corrected. Delivery failures remain with the pending note. An embedded annotation uses one dialog title and close action, with the same microphone for click and hold. The writer uses a quiet focus ring and puts media tools and Save together below the input. Saved notes sit in individually outlined paper cards with rounded corners and consistent spacing in both appearances. Only Web shows the New note button in the Notes header. Mac keeps the compact writer and the New Note keyboard shortcut. Native window controls expose New Note and Search when the host supports them. Photo order and the position of the caption follow the shared Notes layout below. Opening a photo shows the original in the existing viewer. Pending delivery and recovery remain available in the reading view.

On Web and Mac, keep every available approval choice and Decline in the first view. Show the exact outgoing search terms or URL with the provider. Keep technical details folded when the preview covers the entire request. If the preview cannot represent a field, show the complete request before the decision. Settings → Saved permissions and the conversation inspector share one list of persistent approvals. Name the Agent and show whether a repeat decision covers new search terms, pages on one origin or only the exact request. Saved web scopes offer Always allow, Allow for 1 hour, Ask every time and Never allow. Show the local expiry beside a temporary rule. Each exact rule can return to Ask every time independently. One-time and task decisions stay with their requests.

On Mac and Web, note discussions use a compact messenger layout. A single bar shows the responder, original-note access, and an action menu. Mac conversations use compact, content-sized bubbles with a warm neutral fill for replies and a sage fill for the user's messages. Tool activity, approvals and source links sit outside the reply bubble. Reply states and tool activity stay with the turn. On Mac, the Chat page, the Notes companion, draft chat and note discussions share one responder header. The main conversation shows only the portrait and name on one line. Both open the current Agent, also available through More → Agent settings. Reserve a second line for the current draft, a named conversation or the cited note. Keep the companion close control at the trailing edge, including on detail screens. The Notes toggle contracts to its chat icon while open. During startup reserve search for the native toolbar until the host confirms availability. Keep keyboard search working and restore the inline field if the host declines. The composer chooses who answers next. The source line opens the cited version, where the reader can add it to a main chat draft or write a follow-up. Start every chat menu with Sources and Activity. Add exploration and archive only where applicable. Keep chat history on the full page. Load activity on demand and offer manual refresh there. The Notes search action remains available while the Mac inspector is open and Escape in search returns to the retained discussion draft. Routine draft and AI availability feedback stays out of the visual composer, with failures and blocked sends visible. New notes and inline edits keep Save at the end of a single tool row. Reserve space for the action buttons and character count first. Keep the microphone and file picker within easy reach. Move trailing tools into More as the writing column narrows and restore them at full size when it widens. The conversation composer offers attachments, emoji and Send. Send addresses the selected Agent and puts the original into the timeline immediately. Typing can resume as soon as the original is saved on the device. A reply in progress uses one activity indicator while new messages can continue to arrive. Source and Agent screens each offer a direct return to the mounted discussion and draft. The companion sits beside Notes in a wide workspace. On Mac, a narrow floating window can grow into free space on its right and return to its previous frame on close. Manual window resizing takes precedence. Otherwise a trailing drawer preserves the reading width, including in narrow browser windows. The divider supports dragging and arrow keys. Both panes keep their editors available as the window reflows.

Desktop conversations share the same quiet frame, left and right bubbles, and composer. The selected responder sits beside Send. A message carries its author for accessibility and message actions. Ask Tormie opens Main chat beside the desktop Notes writer. The sidebar and pane share account history, responder and chat draft. The writer stays available. When the user sends a text question from this pane, the selected Agent receives nonempty writing as separate quoted context. The composer has no draft switch. On older services without Main draft support, send only the question to keep unsaved writing out of chat history. Saving or replacing the note closes the pane and leaves Main intact.

## iPhone Memo reading and capture

An outgoing message keeps its text width and padding while it waits. Place its delivery indicator in the existing leading margin, following the [separate accessory layout in MessageKit](https://github.com/MessageKit/MessageKit/blob/main/Sources/Views/Cells/MessageContentCell.swift). Brief sends skip the progress animation. Show offline and failure states immediately. Keep retry and stop actions at least 44 points wide and tall. A live assistant reply owns its own progress.

The iPhone App Switcher shows the current screen by default. In Settings → Privacy & data, “Hide App Switcher preview” replaces it with the resting paper companion against an opaque landscape in light or dark colors. Save the choice on this device, independently of processing consent. The cover includes presented editors and media. Returning to an active, unlocked scene reveals the existing editor and draft. Device lock protection remains independent of this choice.

Use the system subheadline style in Notes feed cards and the system body style in focused readers and conversations. Both match Chinese and English glyphs and scale with Dynamic Type. Set readable line and paragraph spacing, with tighter spacing within lists and table rows. Give authored Markdown headings a clear hierarchy. Use the system serif for top-level Latin headings and the default system design for Chinese and mixed-language headings. Keep prose in high-contrast ink and use softer tones for dates, authors and other metadata. Use one card frame for saved notes, filtered results in the feed and pending captures. White cards sit on a warm neutral canvas (#F5F4F0) in Light Mode. Dark Mode uses a secondary system surface on black. Use continuous 16 pt corners, a 0.5 pt inset outline (6% black in light, 12% white in dark), 14 pt outer gutters and 6 pt gaps. Increase the outline contrast when requested. Keep the list row transparent and hide system separators. Show More and Collapse stay inline after the text.

The compact iPhone header uses the workspace canvas and marks the selected page with weight and sage ink. In Notes the header is translucent, moves away as someone reads older records, and returns on a short reversal or at the top of the list. The list stays mounted at the same size and retains its reading position. VoiceOver keeps the navigation visible, and Reduce Transparency gives it an opaque surface. The switch and horizontal paging use the same mounted pages. Notes puts search beside the switch. Chat puts the current Agent there and keeps Search notes in the menu. A source opened from Chat offers Back to chat and returns to the mounted conversation and draft.

The iPhone menu opens as a short, resizable sheet. Below the week or month, the first navigation row leads to the other page (Chat or Notes), Library and Places when available. At accessibility text sizes these destinations stack. New note opens a second level for capture choices. Settings stays last. Show recovery and sync shortcuts only when something is waiting or needs attention. Routine sync lives in Settings → Devices & sync.

Menu destinations share the Notes canvas, inline titles and a leading close control. Pushed views keep their native back button. Library keeps the active category visible and separates interpretations from source versions. Places expands notes under the selected location and frames a single approximate location at city scale. Trash keeps each recovery deadline beside its restore action, stacking the two at accessibility sizes. Agent Space keeps the profile and conversation action available across sections. Settings shows current choices on the first page and explains permissions where people change them.

Each Notes card shows its local capture date and time inside the card. VoiceOver reads the full date and time. Cards entering from the bottom lift slightly into place and fade to full opacity in step with the scroll position. Reduce Motion shows cards directly. The signed-in workspace follows the system appearance.

The Notes capture dock floats over the feed as a translucent paper capsule with three configurable icons and touch targets of at least 44 pt. Cards can scroll behind and below the dock to the system safe area. The scrollable content has a bottom inset so the last note clears the dock. Reduce Transparency makes the capsule opaque. Use sage for Voice. Keep the initiating touch target in place as recording opens above the dock. In Chat, the glass composer sits on the conversation surface.

During recording, keep the state, elapsed time and original-audio destination visible. Reserve a bounded scrolling region for live captions so incoming words do not move the finish action. Put optional transcription in a disclosure and explain when audio is streamed for live text. When recording stops, keep a single playback row above the editable preview. Give the words the rest of the page. Reveal the Notes writing tools only when editing. Keep draft and discard actions in More. The top checkmark finishes the note or attaches the audio to a chat draft. Chat labels its direct action Send and explains that the audio is saved on the device before delivery.

Short assistant replies fit their text. Long or structured replies use a wider reading column with a maximum measure. Keep inline citation links beside the claims they support. Tool cards show their current status on one line and put arguments and output under Details. When a tool needs permission, show its request and decision controls immediately.

In the signed-in Mac workspace, New Note focuses the Notes editor. The global Quick Note and Voice Note shortcuts use compact capture windows with their own recoverable drafts. A ready Notes workspace offers a dismissible Getting Started guide for capture, formatting and search. The Help menu can reopen it. The effective bindings are available under Keyboard Shortcuts in Settings. The default Command-K and Command-F shortcuts reveal and focus Notes search. Escape returns keyboard focus to the invoking editor or control when it is still present. The Notes column and companion pane reflow together as the window changes width. Save shows its shortcut after a brief hover or keyboard focus. Recording options identify the audio-only and live caption actions and the live provider. Routine save confirmations remain available to assistive technology.

The signed-in Mac sidebar offers Chat as a workspace destination. Ask Tormie returns to Main. Discuss opens the selected card’s own conversation. Reference in conversation attaches a source to a draft without sending it. Choose a responder from the composer. Switching responders keeps the draft, note references, and earlier replies. More → Agents opens account settings and the Mac configuration entry. Earlier device-only chats remain readable in local activity. Web and older Mac services can display Agent shortcuts for Tormie and up to two unambiguous, available Mac contacts. The Mac app takes those contacts from its local desk. Web uses the account's current Mac presence. More → Agents opens the complete account roster. Shortcuts open conversations directly. The main conversation keeps its draft and message history when its responder changes. The conversation avatar opens Agent Space, and local conversations expose Agent details. Agent Space shows the profile independently of the roster and loads scheduled tasks on demand. Web, Mac, and iPhone share Tormie and runtime artwork, with initials for account Agents that have no runtime portrait.

The November 21 conversation design separates Reference and Discuss in the account workspace. Reference adds an unsent note chip to the current composer. Discuss opens its exact version, with a choice to pin a newer version in an existing discussion or start a separate one on Send. Reply progress stays beside the original conversation, and completed note feedback can be quoted explicitly. See [continuous conversation and focused discussions](docs/superpowers/specs/2026-11-21-conversation-continuity.md).

The November 18 shared account workspace brings the Web Notes surface closer to the Mac app. Notes, Conversations and Tags use compact rows with sage selection. The account footer shows one line and collapses to the account avatar. More opens beside its trigger when space allows and fits inside a narrow drawer. The writing toolbar groups formatting and media, with a separate Save control. The Notes header aligns search and Ask Tormie at the trailing edge. More → Other drafts opens device draft recovery. The tag scope stays above saved notes. The writing toolbar uses the space left by the sidebar and companion pane, even when the window width stays the same. Use translucent material for the floating menu and opaque paper for the editor and saved originals.

Mac shows a quiet update button above the account row when Sparkle finds a newer signed release. The expanded row names the version, and the collapsed rail retains a labeled icon. Discovery preserves focus and the current workspace. The button opens the standard release and installation flow, with a separate install action if a downloaded update is waiting for the desk to be ready.

More → Local notes opens the Mac archive. Its header opens local search and focuses its query on click or ⌘K. Notes stay editable while search is open. A new search shows the query and any available recent history, then grows to fit results. Matching words or transcript excerpts lead, with quiet capture dates and note types. Filters expands type, date and tag controls. Escape from search returns to the prior editor or search button. Recent notes and searches belong to the current account and workspace. An original opens within the panel so Back restores the results and filters.

Account Notes on Web and Mac filter the existing card feed below the mounted capture editor. Keywords, tag path and capture dates intersect. On Mac, the sidebar Notes and Tags return to the account feed from local Agents or the archive. While a query is active, Notes hides the writing assistant and offers Ask Agent on services that support question search. Keep the action and its shortcut inside the trailing edge of the translucent search field. Return filters the feed. Command-Return or Control-Enter runs the visible primary action with a committed, nonempty query. Shrink the shortcut hint and then the label as the field narrows, preserving the query and both search scopes. Ask Agent sends the exact query in a dedicated Tormie topic. The Agent can change terms within the selected tag, dates and granted Notes. The adjacent menu retains the matching-results review, also used on earlier services. Each mode has its own thread and draft. A click during research returns to the active turn. A deliberate click after completion starts a fresh investigation in the same thread. Opening history alone sends nothing. A compact disclosure shows completed searches, distinct candidates and originals read. Expand it to trace the queries and tool receipts. Answers link to verified originals. On iPhone, Ask AI opens a dedicated research conversation with the current keyword, tag, date and note type. Follow-ups retain that search scope and the latest exchange. See the [Notes and AI search design](docs/superpowers/specs/2026-11-27-notes-and-ai-search.md).

The November 16 native Agent Space refinement shows one identity header for a single Agent and compact horizontal entries when multiple Agents are available. The roster sits in the page layout; long content scrolls above Continue. See [implementation and verification](docs/agent-space-layout-2026-11-16.md).

The November 15 iPhone Connect Apps direction uses native search, quiet horizontal category controls and concise service rows with a reachable Connect action. Verified account connections have their own manager; exact Agent permissions remain an explicit next step. Initial loading, failed reads and successful empty lists are visually distinct. The scope is third-party services and custom MCP over the existing broker; see [the design](docs/superpowers/specs/2026-11-15-ios-connect-apps-design.md) for lifecycle and verification boundaries.

The November 14 local Mac conversation refinement places AI replies inside quiet 14px-radius paper/sage cards. Keep Agent name, time and one actual pending state; execution details stay collapsed and source/approval controls remain reachable. Continue writing during work, and show locally queued replies explicitly. See [behavior and verification](docs/mac-conversation-responsiveness-2026-11-14.md).

Account Notes on Web and Mac group capture-date and tag scope controls in the Tormie title popover. Keep From/Through dates and their clear action inside it, with All notes and the existing newest-first, pinned-first order. Show active filters beside the title, with full values available in the popover. Inactive filters consume no row below capture. Preserve the current search entrances, the mounted capture editor and independent date/tag clearing. The selected absolute range also constrains the existing Mac search panel and survives query clearing or cancellation.

Mac windows at 600px wide or less use a compact composer: two lines of initial writing space, tools and Save on one row, search in the header, and tighter note padding. Recipient chips retain their own row when selected. Resizing preserves the writing document and its reading size; Quick note still hides search and the note stream.

The November 14 Mac account footer follows the owner’s single-row reference: identity, a compact account name, muted synchronization status and a trailing chevron, separated from navigation by a fine divider. Device details remain in More; collapsed navigation keeps its contained account entrance. See [the footer refinement](docs/macos-account-footer-2026-11-14.md).

Insight replies can place compact exact-version card links next to their claims. Hover or keyboard focus reveals one readable card preview; clicking opens its cited original or transcript. Keep the floating surface quiet, source dates/versions inspectable and many references demand-loaded. Read the preview as one paper card lifted from a stack: warm paper surface, the excerpt leading beside a single sage rule with a soft scroll fade, and a quiet monospace layer/version label above it. Keep the date hidden until hover or focus and the open action a low-contrast text button. Scope and collection-save review remain separate from reading. See [inline card citations](docs/card-citation-previews-2026-11-12.md) for implementation and verification boundaries.

The November 12 phone Agent selector pages one contact at a time, with an adjacent preview. A settled swipe changes the recipient; tapping and the full picker remain available. Offline Mac contacts use gray marks plus a text status, preserve readable history and explain disabled sending. Message reply gestures and Notes paging retain their existing boundaries. See [the approved direction](docs/superpowers/specs/2026-11-12-mobile-local-agents-design.md) and [delivery evidence](docs/mobile-local-agents-2026-11-12.md).

The November 12 Mac navigation refinement keeps Notes, Tags and up to three Agent shortcuts in the collapsed rail. Conversation, Account Agent, Agents management, Library, Activity and Trash move to More. The collapsed footer is a single contained account avatar; local host details remain reachable through More and the expanded footer. More and the account entrance operate without expanding the rail. The window chrome uses quieter neutral/sage colors and aligns its native controls separately from browser chrome. See [the refinement record](docs/macos-quiet-navigation-2026-11-12.md).

In chat, a person's voice message and an Agent's voice reply share one compact audio capsule in the style of a chat message: a round play control on the bubble, a static waveform with blue played progress, a proportional duration and an ellipsis control that opens a playback-speed menu (1×, 1.5×, 2×). The capsule is the message bubble itself; an Agent's written reply keeps its own bubble above the capsule. A person's transcript sits below the capsule as a quiet caption, the message waits for that transcript before sending, and the original audio is kept when recognition fails; the model receives the transcript only as a derived source layer. An Agent's playable speech, including audio returned by an authorized MCP tool, appears in the same capsule, loaded only when someone presses play. The bubbles stay text-first, with the message menu and citations outside the player.

Latest shared voice direction: text leads on Web, iOS and macOS, with a compact static amplitude waveform and directly reachable original playback below it. The waveform spans the full recording in the available width, regardless of duration. Hover previews time. Clicking or releasing a horizontal drag plays from the proportional position. Vertical scrolling and cancelled gestures do not seek. Quiet regions preserve their duration and are not speech labels. Processing/retry/review states are shared service facts, while local play/pause remains local. This owner-approved direction supersedes oversized browser audio controls and per-client saved-transcription status. See [the shared voice design](docs/superpowers/specs/2026-11-11-shared-voice-waveform-design.md) and [implementation and verification](docs/shared-voice-waveform-2026-11-11.md).

On Mac and Web, each saved recording has one custom player. Keep the original media element hidden, including during waveform preparation and failure. When peaks are unavailable, use a position track with the same hit area and keyboard controls. Reading, hovering and changing playback speed do not fetch the original. Retain one audio element while waveform data arrives, and offer waveform retry independently of playback.

On Mac and Web, a chevron beside Tags shows whether the sidebar directory is open. Keep a narrow drawer open until the reader chooses a tag. Selection filters the existing Notes feed. Each active tag, date range or nondefault sort order appears as a removable button beside the Notes title. Hover or keyboard focus replaces its icon with an ×. Touch screens show the × alongside the label. Clicking anywhere on a button clears just that condition and preserves the query and writing draft. Removing Oldest first restores Newest first. In narrow columns, the buttons wrap below the title and tools. See [the Tags design](docs/superpowers/specs/2026-11-11-quiet-tags-design.md).

In iPhone Notes search, show the active tag, capture period and note type below the search actions. Keep the × visible, give each button a minimum 44-point touch target and wrap whole buttons onto the next line. Tapping a button clears that condition while keeping the search text and other conditions.

The November 12 tag refinement hides directory counts until row hover or keyboard focus. Parent hashes reveal disclosure arrows on interaction; nested names use 18px steps and subtle vertical guides. Search retains full paths. See [the refinement record](docs/quiet-tag-hierarchy-2026-11-12.md).

## November 10 Web records and visible work

The owner requested design and implementation following the quiet-records discussion. Keep the established single record column, original cards and separate conversation. Use readable secondary tools, a pale sage navigation selection and a clear Save primary. Only records with actual source-linked AI work show attribution and state below the original. Short results expand in place; longer results use an independent reader with exact-version sources. Review records prepares an unsent, bounded selection in the existing conversation and preserves drafts. See [the implementation design](docs/superpowers/specs/2026-11-10-record-work-ui-design.md); this changes Web presentation and supporting activity reads, not the native layout or deployment state.
The owner approved a quiet iOS record-reply entrance on November 11: an outlined conversation symbol in the existing timestamp row, before More. One reply shows only the symbol; multiple replies add a small count, and a small dot indicates a newly completed reply. Do not add preview text, Agent avatars, labels or another footer row. Saved replies, authorship, exact sources and Continue live in the native sheet. Continue reopens the existing primary conversation and preserves drafts. See the [approved design](docs/superpowers/specs/2026-11-11-record-replies-design.md); this is source implementation, not a release claim.

The owner's latest November 11 correction places **Tormie** in the main feed heading as a clickable scope filter. The standalone sidebar wordmark and signed-in titlebar wordmark are removed. This supersedes the placement in the earlier wordmark paragraph below; see [the feed filter record](docs/macos-feed-filter-2026-11-11.md).

The Mac navigation now uses a single rounded Tormie wordmark in the sidebar, with a compact titlebar fallback when navigation is absent. Notes is a deliberate navigation control; All notes is a quieter contextual heading. This is a local working treatment following the owner's November 11 visual correction, not a final global brand asset. See [the wordmark and navigation record](docs/macos-wordmark-navigation-2026-11-11.md).

The November 11 Mac refinement groups existing Agent work into collapsed Sources, Activity and Results, with adjacent executor identity and actual run state. Raised surfaces indicate selection or a pending decision; original notes keep their existing reading treatment. Exact-version sources, selected delegation excerpts and verified outputs remain distinguishable. See [the implementation and acceptance record](docs/macos-agent-work-refinement-2026-11-11.md).

Native Notes uses a semantic leading Reference action: in LTR, a rightward card swipe reveals it and a full native swipe selects an unsent exact-version source. A leftward drag on a closed card pages interactively to the conversation; card-free space and explicit navigation remain available. A revealed row closes before a separate page gesture. The action mirrors with layout direction and keeps its menu/VoiceOver alternatives. See [the November 8 design](docs/superpowers/specs/2026-11-08-reference-paging-direction-design.md) and [verification boundaries](docs/reference-paging-direction-2026-11-08.md). This supersedes the November 6 trailing direction and the earlier leading, tap-only behavior below.

The November 14 Web/Mac refinement uses bundled Cursive Latin and the existing Chinese handwriting face on Letter and Field notes. Copy text stays available independently of image preparation; image export requires the latest encoded preview, with an explicit retry after font or PNG failure. See [the scoped design](docs/superpowers/specs/2026-11-14-cursive-sharing-design.md). Native iPhone typography and distribution are separate.

Sharing offers eight purpose-built templates: Paper, Book, Marker, Night, Letter, Field notes, Margin and Typewriter. The November 14 cross-platform refinement supersedes illustrated signatures and QR footers: use an icon-free, typographic composition with a small text colophon. Independent font/alignment controls and optional source date, source time and selection count belong to the studio. Count refers only to the shared records/messages, never an inferred account total. Letter and Field notes share bundled Latin cursive and Chinese handwriting faces on Web, Mac and iOS. Long cards retain complete text/photos and reading-width previews; the 12,000px bitmap budget starts another page. See [the current design](docs/superpowers/specs/2026-11-14-typographic-sharing-design.md). Source, installation and distribution evidence are separate.

Web and Mac compose share images from the reader’s Markdown tokens. Give a note’s standalone bold opening line a title scale when more text follows. Keep inline emphasis at body size. Measure the visible words in their actual fonts, including when choosing the automatic size. Show link labels and image descriptions without resolving their destinations. The editor and Copy text retain the exact Markdown. Theme samples use the same visible words. Fit card changes only the preview scale and Reading width returns to the same place.

Web and Mac share a [card and text review](docs/sharing-layout.md). Keep the preview visible while changing format, photo arrangement, typography and information. Give a long illustrated note a reading face and full-width figures by default. Use the album treatment for shorter captions, with an option for individual photo pages. Preserve the selected words and make the scope of each export clear.

Desktop photo cards use the note’s length to place the caption and photos. Pending and failed attachments keep their place in the preview. Each unavailable photo can be retried or removed from the card before export. Note and day totals are opt-in under Information.

Native capture uses three configurable actions, with text inside the dock rather than an extra keyboard control. Settings previews their arrangement; text opens a quiet, flexible editor and explicit voice entry starts recording directly. Existing-session inspection stays passive. See [the capture design](docs/superpowers/specs/2026-11-05-capture-buttons-design.md) and [verification limits](docs/capture-buttons-2026-11-05.md).

Latest native voice direction: [focused voice and card actions](docs/superpowers/specs/2026-11-04-voice-focus-design.md) supersedes the Transcript disclosure and long-press expansion. Show recognized text above compact original audio, keep live Doubao text visible during capture, and lift a held card into a full scrolling preview with separate actions. Glass belongs to the floating capture controls; records remain readable content surfaces. Provenance stays in inspection. See [implementation and verification](docs/native-voice-focus-2026-11-04.md) for actual delivery status.

Status: agent-selected working defaults, October 30, 2026. These rules guide the migrated prototypes and future design work. They are not a separate owner approval, a finished brand identity or evidence of a released product.

Read [the product baseline](docs/product.md) and [decisions](docs/decisions.md) alongside this document. Shared CSS values live in [design/tokens.css](design/tokens.css).

## Live voice input

On Mac, clicking the microphone gives the tool row to the waveform. Keep the same space while preparing the microphone and show a quiet dotted line until recording starts. Draw recent input from right to left below the live text. Silence stays quiet. The caption area follows the newest words until someone scrolls back. Revisions replace the current phrase. Keep existing typed text and attachments visible. Holding the microphone keeps the original pointer target and release gesture.

Place Cancel on the left and Pause and Stop together on the right. Pause freezes the clock and waveform, stops recording new audio and lets the recognizer finish the last phrase. Resume continues the same original. On Web and Mac, finishing a new voice-only note saves it directly from either state. Show Save on the Web control and “Finish and save” on Mac hover or focus. Escape during recording keeps a reviewable draft. Before the microphone opens it cancels the pending request. Keep review for mixed drafts, local dictation, held recordings and inline edits. Chat always requires a separate Send.

Give the live text two lines to start, then grow the writer with the words up to a share of the window. Let the text scroll inside that space and keep the controls visible. Follow new words and window reflow until the reader scrolls back. Skip the height animation with Reduce Motion. [react-textarea-autosize](https://github.com/Andarist/react-textarea-autosize/blob/main/src/index.tsx) measures wrapped content and [use-stick-to-bottom](https://github.com/stackblitz-labs/use-stick-to-bottom) follows resizes until the reader takes over. Here the existing text node supplies its own height, so we can animate just the line changes without a second editor or continuous scrolling animation.

Show the text of a saved voice-only note once, with the original player below. Keep the source in version details and citations. Edit opens on the visible words and keeps playback available. An untouched preview can follow the first completed transcript. If the person has already typed, keep their draft and offer a comparison. Use a separate transcript heading only when it distinguishes speech from a written caption.

Mac Notes, Voice Note and Chat share the same recording controls. Show which recognizer is active. The cloud preview follows the account's transcription permission. On supported Macs, users can choose installed dictation and continue locally if cloud text fails. The local option never requests cloud transcription on save. “Use text” explicitly inserts a copy for editing. Retain the original audio separately.

On iPhone, tapping the microphone opens a full-height reading surface. The header keeps time and status together. The live text menu names the selected recognizer. Keep the meter, destination and transport below the text. When Doubao is selected, show the five-second audio hold and wait for its words. Installed dictation can guess the wrong language, so it remains a separate choice. Pausing closes the connection and keeps the words already displayed. The compact hold gesture has a separate local preview option. On Watch, the recording status and Finish stay visible if live text pauses. A retry resumes the preview from that point, keeping the earlier words.

## Photo notes and recording drafts

The iPhone writing surface keeps the Markdown editor above a short horizontal attachment rail. New notes, edits from the feed and edits from the original reader put the same attachment tools below it. Existing images can be removed and new originals can be staged before saving an acknowledged note. The save checks the original version and commits text and attachment references together. Prior versions retain their original files. A note waiting for its first sync can still edit text and remove images. Adding attachments to that note becomes available after its acknowledgement.

Short copy uses up to 160 approximate half-width columns and three source lines. Medium copy uses up to 480 columns and eight lines. CJK characters count as two columns. Longer copy uses the reading width. These bands control order and spacing. The editor always retains the authored words.

| Originals | iPhone | macOS and Web | Shared image |
| --- | --- | --- | --- |
| One | Show a bounded, uncropped preview. The image leads a short caption. Medium and long prose lead the image. | A wide card may place a single portrait beside short copy. All other layouts stack the image and copy. The image retains its proportions. | Lead with the photo when a short caption fits on the same page. Keep longer prose at reading width, followed by the photo. |
| Two | Show two equal thumbnails. Both open individually, and the group can expand to the uncropped photos. | Two equal columns, with keyboard and touch access to the originals. | Pair neighboring shapes when both stay legible. Mixed proportions can use separate rows. |
| Three | Show a row of three thumbnails and allow the whole group to expand. | Show a row of three with the same viewer. | Use a pair and a single or three separate rows, in selection order. |
| Four or more | Show the first three and a control to open all photos. | Use a two- or three-column grid of up to six with a count on the last tile that opens the viewer. | Continue the same row rules and paginate between rows. Every included photo retains its full frame. |

For any group, short copy can follow the first photo or photo row. Medium and long copy precede the gallery and use a single text column. Shared images put the short caption immediately after the opening row and can continue to additional pages. The canvas reserves space for the selected colophon and keeps source text and photo order intact across page breaks.

On iPhone, foreground Notes recordings become local drafts when the user stops. Playback and a selectable transcript are in the review. The user can request on-device transcription, edit the derived text, save the audio, or discard the draft. The hold-to-record surface can also show the existing live caption preview. Its cloud transcription setting is visible before committing. The lock-screen Finish & Save action remains an explicit save. Audio and derived text retain their distinct storage and provenance.

## Product context

Tormie gives people a low-effort place to leave something and an ongoing conversation in which to return to it. Voice is the default capture direction; text, photos, video and files belong to the same record model. The initial audience is English-speaking.

The primary design object is a person's saved record. The companion can help interpret it later, with inspectable sources and a correction path. Capturing a record and sending a message are separate actions.

## Brand character and voice

Tormie should feel attentive, plainspoken and unhurried. Express care through accurate save states, readable originals and a short path back to context. Leave room for the person's own meaning.

Use concrete English and short labels. Describe what happened, where a record is saved, and what an action will do. Acknowledge uncertainty in interpretations. Use the name **Tormie** in current product copy; the final wordmark and character remain open.

| Situation | Copy direction |
| --- | --- |
| Capture succeeded locally | “Saved on this device.” Only use this when local saving has succeeded. |
| A later upload failed | “Saved here. Upload didn’t finish.” Show a retry action and the actual saved scope. |
| Record is a conversation reference | “Referenced from Oct 30 · version 1.” Keep it separate from sent messages. |
| Interpreting a record | “You mentioned wanting an evening without plans. Is that still true?” |
| Correcting an interpretation | “Edit this interpretation.” Explain that the original is retained. |

Capture normally ends with a brief save state. Longer commentary follows an intentional conversation action. Avoid streaks, guilt about returning, diagnostic labels and claims of knowing what the person feels. Prototype simulations need explicit nearby labels.

## Aesthetic direction

Selected Web direction: **a place to write, then a collection of original cards**. The owner supplied a flomo reference and explicitly selected its top-capture, continuous-card reading structure. Use a warm neutral workspace, light left navigation, a visible search field, a defined white capture card and white note cards with quiet timestamps and more-actions in their top row. The persistent conversation remains separate and can appear beside the records.

Containment gives each original its own readable object. Preserve Tormie's paper/ink/sage language, selected folded-paper identity and finite meaningful feedback. Card bodies stay content-led; ordinary text is selectable, long-note and attachment inspection are real actions, and referencing remains explicit. Earlier open-stream and bottom-capture studies remain historical evidence, not the current Web default.

The strongest visual signature is the relation between an original, its time, its versions and later understanding. Keep that relation visible as the content changes. Do not introduce a decorative hero, a dashboard full of category badges or a permanent mascot in the reading flow as a foundation default.

The historical Web v3 and native v8 sources inform these defaults. Their names, Chinese examples and former brand marks do not become approved Tormie assets. The native conversation's separate bubbles remain a useful phone-specific direction. References are influences and evidence of earlier work, not a claim that other products or designers endorse Tormie.

## Distinguishable content layers

| Layer | Required treatment |
| --- | --- |
| Original record | Preserve the input and source metadata. Make original text, media and explicit versions inspectable. |
| Transcript | Label it as derived from audio or video. Keep the original media reachable. |
| Interpretation / Memory | Identify Tormie's interpretation, link to the exact source versions, and offer a correction path. |
| Proposed change | Show the proposed wording, its source and the action needed to apply it. |
| Saved human edit | Make the explicit save and previous versions inspectable. |
| Tool action and outcome | Explain the scope before action and show what actually happened afterward. |

Distinguish these layers through labels, position, spacing and source links. Color can reinforce the distinction. It must not carry it alone. Quoting a record creates reference context; it does not fabricate a sent user message or authorize a tool. Reopening the same record version should reuse its reference context.

## Typography

Use the platform system sans stack for both reading and controls. This is an intentional continuity choice across the existing browser and SwiftUI prototypes. It keeps text familiar, supports platform accessibility settings and avoids remote font requests. Do not require a display face to make the workspace feel branded. Share-card Book and Letter templates are a scoped exception, using bundled open fonts only inside the composed image; workspace reading and controls keep this system-font baseline.

| Role | Initial Web baseline |
| --- | --- |
| English record body | 15px / 1.65, regular |
| Conversation body | 15px / 1.65, regular |
| Secondary controls | 14px / 1.5 |
| Time, source and version metadata | 12px / 1.5 |
| Section title | 18px / 1.4, semibold |
| Card date and time | 12px / 1.5, regular |
| Wordmark placeholder | 20px / 1.2, semibold, normal capitalization |

Desktop record, conversation and writing text share the 15px reading baseline. Native iOS records use a 16pt base with Dynamic Type scaling; authored line breaks and visible paragraph boundaries are retained.

Use tabular numerals for timestamps and dates. In the current Web design, timestamps belong inside each card's quiet top row, alongside one more-actions entrance. Keep the full timestamp inspectable without turning it into a separate time rail. Use readable card widths and test real lengths; do not stretch the cards across an entire large monitor. Preserve original line breaks where meaningful. Long file names, source identifiers and quotes must wrap. Input leading scales with its actual text size.

The November 11 reading refinement uses the same system sans family for Chinese and English. iOS record text scales its 16pt base with Dynamic Type, and overflow measurement uses the matching scaled font and line spacing. This does not establish accessibility acceptance for every native screen or every language.

## Color

The light baseline is white with neutral gray surfaces, near-black text and a subdued green reserved for actions, source anchors and focus. The green comes from the latest Web prototype. Keep content visually stronger than identity.

| Token role | Value | Use |
| --- | --- | --- |
| Paper | `#ffffff` | Note/capture cards, dialogs and login surfaces |
| Card workspace | `#f5f4ef` | Warm-neutral field behind the white capture and note cards |
| Navigation field | `#f0f1eb` | Quiet desktop sidebar |
| Surface | `#f5f7f5` | Inputs, attachments and compact contained objects |
| Text | `#252a28` | Originals and primary interface text |
| Muted text | `#66736b` | Small metadata and secondary copy |
| Action / source | `#375a4b` | Primary controls and inspectable source links |
| Identity / focus | `#4e6d5b` | Restrained identity detail and keyboard focus |
| Action surface | `#eef3ef` | Hover and selected backgrounds, with a non-color cue |
| Line | `#e3e8e3` | Necessary local boundaries |
| Error | `#8c413b` | Actual errors, paired with text and recovery |
| Warning | `#7b592d` | Unresolved states that need attention, paired with text |

Calculated contrast on white is approximately 14.58:1 for primary text, 4.97:1 for muted text and 7.70:1 for action text. These checks cover those pairs only. Verify the actual foreground, background, size and state when components change. The older prototype's lighter metadata colors are not the new small-text default.

The local specimen includes an **exploratory dark palette** to inspect hierarchy. It does not establish application dark-mode support. Shipping dark mode needs its own complete state, media, contrast and device checks.

## Spacing, shape and layout

Use a 4px base with 8, 12, 16, 24, 32 and 48px steps. Compact record spacing should support browsing an ordinary day of entries. Let dates and alignment provide structure before adding lines or cards.

Live Web note and capture cards use about 14px radii; compact controls use 6–8px and menus 10–12px. Dialogs may use 16px. White card separation and faint warm lines do most of the work; shadows remain small or reserved for floating layers. Use platform-native shapes where native conventions are clearer.

The Web workspace offers Records, Split and Chat views. Start with Records; explicit reference intent opens Split when width permits, or Chat in a narrow window. Desktop navigation is roughly 220px, the primary feed about 760–880px, and the capture card stays above the saved-card scroller. Collapse navigation to an explicit drawer before compromising usable pane widths. Chat can occupy the workspace while keeping its text column readable. Preserve both mounted composers, draft references and reading positions across view changes. Respect a manually closed conversation when the window grows. Provide a keyboard-operable resize handle and a non-drag width choice. Treat breakpoints and minimum pane widths as testable product parameters, not standards.

On phones, use a deliberate single-surface composition. Each record card shows its complete local capture timestamp as `YYYY-MM-DD HH:mm`, with a 24-hour clock, tabular numerals and quiet metadata styling. Do not repeat dates or times outside the cards as group headers or a time rail. Allow metadata to wrap at larger text sizes and keep derived-transcript labels separate from timestamps. Conversation uses individual message bubbles, clear authorship and a composer above the keyboard. Treat reference context as attached material rather than another sent message. Reflow the structure instead of shrinking desktop columns.

## Components and states

- **Capture:** one clear voice entry, a reachable text alternative and attachment action. Distinguish idle, active capture, draft, saving, saved and failed states. Only report successful storage after it happens.
- **Records:** let the content lead. Controls may recede visually but remain reachable by keyboard and touch. Selecting text must not trigger a send.
- **Conversation:** show authorship; preserve a separate unsent reference area. Keep the original record reachable before and after a reply.
- **Sources:** use a quiet count beside saved messages and an anchored preview for desktop pointer users. Clicking pins the preview and passes focus into it. On touch, tapping opens the preview, with a compact native sheet on iPhone that can grow for multiple sources or accessibility text. Use the same source hierarchy in Agent history, Memory and scheduled runs. Show a short excerpt, the cited layer and version, and any attachment names. Opening a source uses the exact cited version, including when newer edits exist.
- **Correction:** show the interpretation being edited, its source context and the resulting state. Keep the original unchanged and retain explicit human-edit history.
- **Errors and offline states:** place the message by the affected object. Describe actual saved scope and offer a usable recovery action. Never turn simulated progress into a real completion claim.
- **Empty and loading states:** explain the next action or actual pending work briefly. Preserve existing content while loading more whenever possible.

## Motion and accessibility

Motion explains a state change or preserves spatial continuity. Start with 130–200ms transitions for control feedback; longer transitions need a specific purpose. Avoid animated decoration in the record stream. Respect reduced motion and preserve a static way to understand recording or loading state.

Keep keyboard focus visible. Give icon controls accessible names, associate labels and errors with inputs, and expose save-state changes without interrupting reading. Use platform-appropriate hit areas, including larger invisible hit regions around compact native controls. Test expanded text and wrapping with the actual control labels.

## Specimen and verification boundary

The local brand specimen is a self-contained review artifact stored outside Git. It demonstrates palette, typography, a synthetic record workspace, source inspection, interpretation correction and control states. Its interactions change that page's preview state only. It does not record audio, save records, send messages or contact a model.

Run `npm run design` to rebuild it from [scripts/render-brand.mjs](scripts/render-brand.mjs). The generator reads the shared tokens for the light palette and recalculates its contrast labels. Its default output is the local Tormie design-review folder under `~/.gstack/`; the generated HTML is not repository source. The foundation development server exposes the specimen at `/brand/`.

For each relevant change, inspect fresh desktop and phone output with populated, empty, error and long-content states. Check keyboard use, text scaling, reduced motion, source-version reopening and the distinction between referencing and sending. Record tests actually run in the migration or change handoff. A visual specimen and calculated color pairs do not prove production accessibility or native-device behavior.

## Working decisions and open items

| Date | Working decision | Basis |
| --- | --- | --- |
| 2026-10-30 | Use the open original-text stream with a nearby conversation | Latest Web exploration; preserved reading density and source relationships |
| 2026-10-30 | Keep platform system typography | Existing Web and SwiftUI continuity; no remote font dependency |
| 2026-10-30 | Retain subdued green and deepen small metadata text | Latest Web palette, with calculated contrast for the proposed small-text pair |
| 2026-10-30 | Keep a character outside the record stream | Product boundary; final character remains undecided |

These are implementation defaults chosen for this foundation. The owner subsequently selected the anime folded-paper companion direction. Final production icon and wordmark, broader brand testing, application dark mode and real-device acceptance remain open. Storage, encryption, sync, hosting and connected-agent permissions remain product and architecture decisions; visual treatments do not resolve them.

## Folded-paper companion

The selected character has an ivory paper body, one sage folded forelock, large green eyes and a dark contour. Preserve these identifiers across expressions. Seven generated transparent poses and the opaque icon exploration live in [design/assets/tormie](design/assets/tormie/README.md); exact prompts and provenance accompany them.

Use the close portrait for the App icon and compact brand identity. Transparent poses support companion authorship, profiles, first-use/empty conversation states and short capture feedback. Do not attach a mascot to every original record. Show original attachments as original attachments; a character holding a synthetic photo is a brand illustration, not a record thumbnail.

Normal App idle is static. On meaningful state entry, a small nod or tilt can play once or twice, for less than two seconds. A saved pose requires successful storage confirmation. A listening pose uses actual microphone state, or an explicitly labeled simulation. The local specimen permits a user-controlled loop with Pause. Reduced motion disables movement while preserving the expression and neighboring text.

Desktop chat keeps both short and formatted replies in warm paper bubbles. The smaller lower corner faces the author. Give poems, lists and code more room inside the bubble while keeping sources and tool controls separate. Starting an empty draft can lift the header portrait once, locally. During an active Tormie reply, a small articulated companion and an orbit accompany the current status or active tool. Keep this one indicator mounted across polls. Waiting for the user, showing the answer and stopping all end the thinking motion. The orbit conveys activity only. Use service receipts for numerical progress. Reduced motion retains the label and a still portrait.

On Mac and Web, reveal only new prose while a reply arrives. Keep each line in its final position. Chinese characters settle in sequence, Latin words stay together and punctuation leaves a small pause. A tap reveals the whole received passage. History, corrections, code, controls and Reduce Motion use immediate rendering. [Streamdown](https://streamdown.ai/docs/animation) animates words after Markdown rendering. The [AI SDK](https://ai-sdk.dev/docs/reference/ai-sdk-core/smooth-stream) can pace data delivery. Keep pacing local to the visible text here so actions, sources, cancellation and saving remain immediate.

Shared Web component: `tormie-companion`, with `state`, `motion` and optional accessible `label`. Native component: `TormieCompanion(state:size:animated:)`. Both are presentation-only. See [the companion system](docs/brand-companion.md) for integration and verification boundaries.

## October 30 content-first refinement

Historical iteration, superseded for the live Web layout by the owner's card-workspace reference below. Its source/version and recovery boundaries still apply.

The owner requested that record content lead and time become secondary. The live Web refinement removes the separate time rail, reduces repeated default metadata, makes long originals and referenced versions reachable, and adds explicit view control. This updates the earlier working defaults; it does not rewrite historical prototype evidence or establish native/physical-device acceptance. See [the surface audit](docs/research/2026-10-30-workspace-surface-audit.md) for the full inventory and delivery boundaries.

## Quiet reading, second iteration

Historical presentation iteration. The current live Web uses the owner's later top-capture/card-feed direction; do not restore its bottom dock or hide the persistent search field.

The owner rejected the first refinement as still too noisy. Default tools now follow an intentional task rather than repeat at each layer: one toolbar, a deliberately opened search field, view/width/healthy-status controls in a native disclosure, and no visible Records/count heading above an already dated stream. Each original has one understated timestamp button for inspection; the explicit reference action belongs in that inspection layer. Ordinary text remains selectable and is not made into a large button. Keep long-note access explicit.

Idle capture is one line. Typing, recording or adding media expands the mounted form. Do not display constant capture headings, shortcut legends, mascots or redundant scope paragraphs in the reading flow. Keep accessible names and shortcuts, and show actual pending/failure/storage states when relevant. A typed note's AI-response choice and scope must remain visible with the save action, including short-height windows; hiding a default model request is not an acceptable reduction.

Keep the shared reading type and meaningful source/derived labels. The reduction comes from fewer default layers and fewer repeated actions, not from unreadably faint controls. Preserve the previous three workspace views and all original/source version boundaries. See [the second iteration](docs/research/2026-10-30-quiet-workspace-iteration.md) for the compared alternatives and evidence.

## Perceived quality and finite motion

Login presents one usable primary route and only configured alternatives. Recovery keeps the form and its words; pending requests have a bounded wait and a cancel path. Registration uncertainty is stated rather than pretending the server rolled back.

The sample workspace keeps a single persistent sample/simulated-AI identity. Active simulation remains explicit, but ordinary records do not carry repeated debug paragraphs, fake waveforms, fake default failures or fabricated progress. Only ephemeral fixture transfer state resets on reopening; originals, versions, drafts, Memory and user-created file state remain intact.

Use finite 240–340ms source-anchored transitions for deliberate surfaces and symmetric exits. Animate actual mounted nodes with translation/opacity rather than cloning or scaling original text. Rapid reversal, stale completion and reduced-motion changes must retain the latest interaction. Resize, pointer drag and initial rendering remain immediate. Layer depth belongs to menus, dialogs and editors, not every original.

The companion has a stable feedback slot so actual listening/saved states cannot move the pressed control. Idle remains visually quiet; app motion is finite. Only the separate character gallery may offer an explicit user-controlled loop.

Five independent, non-author reviews assessed login, sample entry, timeline, capture and Memory. The owner requested a 96-point internal threshold; the [review record](docs/research/2026-10-30-perceived-quality-review.md) preserves the initial failures, concrete corrections, final scoped scores and unverified external gates. Scores never replace functional evidence or the owner's aesthetic judgment.

## Native continuity with Mori iOS v8

The owner explicitly selected the Mori iOS v8 video as the native layout reference. Keep its unified companion header, date-grouped compact neutral cards, horizontally adjacent records/conversation pages, and floating voice-first capture dock. Use the system page transition rather than a persistent bottom tab bar. Tormie remains the product name and the shared service remains the data source.

The later header refinement removes the chevron and two page-indicator strokes. Use a single centered horizontal companion mark and semantic Tormie title, with no visible drag or paging ornament. The existing title/account action retains a 44 pt hit area and spoken page context; the menu, page switch button and system horizontal paging remain available.

The owner's later native card refinement supersedes tap-to-reference: short cards are passive, long cards expand in place, and a leading swipe reveals an explicit Reference action. A small top-right menu and long press share original/version, reference and copy actions. See `docs/ios-record-reading-2026-10-30.md`. Scroll-driven capture controls reuse the existing tested dock policy, restore on reverse movement or after reading stops, and respect Reduce Motion. Empty/loading/error views use the same compact or full template; initial loading must not flash an empty library.

Refine this composition with semantic system text, restrained brand green, native materials for floating controls, accessible actions and short press feedback. Existing attachments and authentic source-linked replies can inform presentation. Do not copy prototype-generated replies, pretend waveforms, automatic feedback on historical records, unimplemented pinning, Skills or Memory surfaces into the live client. Native companion motion is a single finite response; login has its own bounded stagger and no separate decorative animation.

## Native reading and conversation continuation

The October 30 owner continuation uses a floating dark companion capsule with clear native glass side controls. Reading chrome may hide without changing the List viewport. Capture controls keep stable glass identities while compacting. Original cards keep stable image slots, and expansion should avoid interpolating expensive text layout through every spring frame. Double-tap editing is deliberate and unavailable during reading momentum.

Assistant prose has an open reading surface; a user's selected source stays with their message. Assistant source inspection belongs in a quiet action menu rather than repeating a complete source card. Structured Markdown needs real block hierarchy and one aligned horizontal viewport for wide tables. See [the implementation and evidence](docs/reading-conversation-2026-10-30.md); the requested numerical score is not a substitute for the remaining performance checks.

## November 3 native continuity and Agent entry

Keep the current compact glass header and three configurable capture controls. The top Tormie identity opens its own Agent space, as selected in the owner's October 31 continuation; app/account settings remain in the left menu. Overview, Connections and Activity group versioned Soul, curated Memory, Prompt, instruction Skills, explicit links and tasks. Runtime claims must reflect the actual connected service, including tool availability. Space edits do not rewrite originals or implicitly enable external actions.

Floating chrome observes its own collapse state. Its changes must leave the List viewport and page container stable. Horizontal dragging follows native interactive paging and settling, with deliberate record-action opening/closing preserved. Native reply menus distinguish user references from curated Memory sources and open exact original versions. See [the November 3 implementation and evidence](docs/native-fluidity-2026-11-03.md).

## November 3 native recording module

The owner's latest request makes bottom-toolbar holds enter a distinct recording module, with stable touch tracking, actual input-level feedback and visible Finish/Cancel actions. Side-slot taps retain their configured shortcut. Upward drag locks hands-free capture; leftward drag arms reversible cancellation. Finishing opens original-audio review before any save or transcription. Large text uses stacked controls and a bounded scrolling surface. Card long press expands the original in place; record actions remain in the ellipsis menu. These defaults supersede the earlier whole-card context-menu and slide-up-to-cancel gestures. See the [implementation and evidence](docs/native-voice-module-2026-11-03.md).

## October 31 conversational first use

First-use onboarding lives in the actual Chat surface as brief, labeled Tormie guidance and deliberate action cards. Keep ordinary conversation available and first-record saving explicit. Optional remote-service connections use dedicated credential/authorization surfaces, then return to the same context. Only real capability discovery earns Connected. Preserve the current page when finishing; normal fresh sessions subsequently open Records. The guide can be skipped and deliberately reopened. See the [delivery boundaries](docs/onboarding-and-connections-2026-10-31.md).

## November 11 recoverable note deletion

Delete in a saved note's existing actions moves it directly into Trash without a confirmation dialog. After acknowledgment, show a restrained bottom notification with Undo for six seconds: “Deleted. Recover from Trash within 7 days.” Only the latest deletion owns that transient notification. Trash remains reachable through normal navigation and offers Restore for each retained note; earlier deletions do not require stacked notifications. Preserve the reading context and current draft through both operations. Show real pending, failure, expiry and conflict states; a failed request must not claim deletion or restoration. Use native semantic actions and the existing shared browser styling. See [the delivery record](docs/record-trash-2026-11-11.md).

Notes chronology is selected in the title menu: Newest first (default) or Oldest first. Pins retain their existing presentation priority; the selected chronology is applied by the complete data source before pagination. The compact title scope includes Oldest first when selected. Clearing dates, tag or search preserves the selected order and draft; choose Newest first to restore the default. Signed-in Web and Mac Notes use the same inline search field and preserve order and dates when clearing keywords. The separate On this Mac archive retains its own search panel and does not inherit the account Notes scope. Ask AI uses the current account Notes search, including the tag, dates and order.

## Desktop Films

The shared Web and Mac gallery uses a 2:3 cover with the title aligned near its lower edge. Reserve the row below for viewing status and the owner's rating or entry count. Show the full title in the diary, even when the poster truncates it. Keep the source and correction controls with each dated entry. On narrow screens the cover and title stay side by side above the full-width diary.

[TMDB](https://www.themoviedb.org/movie) informed the portrait grid and filters. [MUBI](https://mubi.com/en/films) informed the title treatment and [single-film hierarchy](https://mubi.com/en/sg/films/perfect-days). Tormie gives that space to the owner's words. [Yamtrack](https://github.com/FuzzyGrim/Yamtrack) separates viewing history from current progress. [MediaTracker](https://github.com/bonukai/MediaTracker) stores posters locally and supports external metadata. Tormie uses account-owned images or labeled original illustrations so opening a private shelf needs no external film lookup.

## Desktop scheduled tasks

The built-in Tormie overview puts a task count, nearest run and paused count beside Proactive Mode. Open that row or the Tasks tab to review upcoming work in time order. Keep note events, paused drafts and ended tasks in separate groups. A Main schedule expands in place to show its instruction, destination, access, recurrence and latest outcome. Keep raw recurrence syntax behind a disclosure. A failed task refresh retains the previous rows with a stale-data warning and a retry action.

[Muse](https://www.meta.com/en-gb/help/superintelligence/1484325780075655/) informed the assistant-level entry and upcoming list. Tormie uses its existing workspace so a person can check the account switch and a single task independently. See [Main schedules](docs/dsh-schedules.md).

Automations in Settings groups work by when it happens. Show the account-wide Proactive Mode and its pause effects, the device-specific reply preference, Library organization and work on new notes, then schedules. An Agent opens this same view filtered to its own work. Preserve independent access and provider approvals. Keep one-note overrides in the composer and voice transcription with recording preferences. Task creation saves a paused draft for review. A missing task list needs a retry action, never a false empty state.

## Progress updates in Chat

On Web and Mac, show each update from the companion in its own reply bubble. Keep the same order, alignment and spacing while the answer arrives and when someone returns to the chat. The answer follows the updates directly, without an Activity heading, count or disclosure. Copy and Reply act on the saved answer. Sources, approvals and tool details keep their own controls. See [progress decisions](docs/decisions.md).

## December 31 quiet paper light and dark appearance

The shared Web and Mac account workspace now follows the system appearance. Warm paper (`#fffefa`), a sage canvas (`#f2f4ef`), ink (`#232b25`), sage action (`#3e6650`) and quiet controls form the light surface. Dark appearance uses charcoal-green canvas (`#151a16`), paper (`#202821`), light ink (`#eef2ea`), secondary (`#aab6aa`) and a light sage accent (`#9cc9a8`). Dark tokens apply to the shared desktop root and the sign-in screen; legacy compatibility surfaces without the shared desktop keep their light layout. See [the audit and evidence](docs/research/2026-12-31-visual-language-audit.md).

Keep the system sans face for controls and the 15.5px / 1.65 note body in its 768px column. The display stack — `ui-serif, "New York", "Iowan Old Style", Palatino, Georgia` — gives the wordmark, page titles, calendar month, sign-in heading, settings section headings and quiet empty states one journal-like voice. Use one sage accent per surface; prefer space and subtle paper elevation over borders. Repeated icon controls use short 130ms color feedback and settle immediately under Reduce Motion.

On Notes, the title and tools share a single row without an outer toolbar box. Search is a soft field on desktop and collapses to a 44px target on touch or at 480px and below, then opens the full field on focus. Ask keeps a quiet sage wash. Cards keep their 14px radius, 1px line and grow with content; mobile keeps every touch action reachable at 44px. Chat uses the same warm palette as Notes, with an 88px companion and a serif welcome statement instead of a cold blue panel. Sign-in uses the serif title, token-driven fields and a dimmed paper scene in dark appearance.

The manual appearance override (Light / Dark / System), native iOS color audit, share-image canvas themes and a rebuilt Mac app remain open checks. System appearance support is an agent-selected working default, not a final brand certification.

Keep the first-run Getting started guide as a compact centered paper card, not a full-height form: companion pose, serif title, one filled primary action, a quiet Proactive Mode card and Skip for now as a text button. The dialog shrinks to its content on desktop and becomes a rounded card with stacked full-width actions on phones; the note-import preview remains on the full dialog. Approval previews show exact tool arguments as labeled fact chips with system sans labels and values rather than raw code. Share studio's Compose fields and edition reader follow the dark appearance while the exported card or text proof keeps its own paper theme. Keep all eight share themes visible in a four-column grid rather than a clipped horizontal strip. On phones 380px wide and below, keep the edition selector at least 112px so "Single sheet" reads in full, move Recipient view to a trailing second line, and let the footer wrap without splitting "More ways" or "Download image". On narrow Settings dialogs, make the horizontal tab strip snap and fade at the trailing edge so overflow reads as scrollable. In dark appearance, dim bright paper cover cards to keep Library calm without hiding their artwork. When Places has no saved locations, center the map-pin mark, serif title, guidance and Open Notes action with the existing unlocated-notes row; do not leave a lone row in a wide empty canvas.
