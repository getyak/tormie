# Everyday chat and smooth return

Status: implementation design selected by the agent under the owner's instruction to investigate, design and implement autonomously. GET-389. Baseline: 380a4e2. Runtime acceptance is pending.

## Intent
Open a populated workspace promptly, read without repeated identity chrome, and make everyday text, photos and reactions easy to use. Preserve original records, exact source inspection, account isolation and unsent drafts.

## Approaches
1. Extend the existing SwiftUI List, system sheets, Photos picker and shared service (selected). Reuses native scrolling and accessibility, avoids another chat framework and migration.
2. Adopt a full chat SDK. More ready-made features, but replaces established identity, source, outbox and provider behavior; rejected for scope and risk.
3. Add only visual polish. Cheaper, but leaves startup ordering, attachment routes and reaction persistence unresolved; rejected.

## Interaction decisions
- Records publish before hidden-chat Markdown preparation. Keep preparation bounded and owner/generation checked. Flatten prepared feed rows, never flatten large collections in body. Earlier-page requests require actual user travel near the loaded end, one request per cursor with explicit retry.
- Chat bubbles use 16-point scaled system text (callout), left assistant/right user. No repeated avatar, name, time or ellipsis. Authorship remains in accessibility. A quiet centered time appears for the first message, a day change or a gap of at least five minutes, in the viewer's calendar/time zone.
- Leftward horizontal drag reveals the exact message time with resistance and spring return. Horizontal intent must win before consuming vertical scrolling or the workspace pager. Reduced Motion disables spring. Provide Show time in accessible actions.
- Long press opens a system context menu: Reply, Copy, Share, Select, React and original/Memory source inspection. Selection is transient and owner-bound; a bottom shelf shares/copies selected text in conversation order and cancels without changing records.
- Reactions are one editable Unicode emoji per actor per message. Use a curated grid plus custom single-emoji input; support removal. Store actor, emoji, timestamp and a typed set/remove action separately from original message text. Reactions sync across clients. An explicit reaction may request an AI response; never infer tools or external actions from it. Otherwise current reaction state is available in the next intentionally requested run.
- A new request may explicitly enable the App model’s react_to_current_message tool; it accepts only emoji/null, has no target identifier, and commits one assistant reaction atomically with the final reply after one tool-disabled continuation. No tool schema is supplied to older requests.
- Expose a narrowly scoped MCP reaction tool for authorized Agents. It writes only an assistant reaction, requires messages:read/messages:write/agent:run and does not dispatch a model or external tool. User and assistant reactions remain distinct.
- Both plus entries open native bottom sheets. Show system Photos, Files and a bounded optional Recent Photos strip. Never request library read access automatically. Select into the unsent draft; preserve originals and separate AI-image consent. Record attachments route into the existing capture draft before saving.
- Make writing directly reachable from the Records dock; keep the chat text field and explicit Send visible. Keyboard and voice entry remain separate visible choices.

## Boundaries
No new framework, provider or licensed emoji artwork. Reviewed MCEmojiPicker and Elegant Emoji Picker (MIT); chosen dependency-free Unicode rendering avoids bundling a second emoji database. No private archive content in evidence. No service deployment, TestFlight release or physical-device claim follows from source work.

## Verification and score
Host: focused reaction persistence/scope/context tests, timeline grouping and paging rules, npm check/test. Native: host tests plus simulator build and synthetic populated UI checks through dev-ios-session when allowed. Independently review UX across five areas, scoring evidence separately from acceptance. A score above 95 requires observed interactions; do not manufacture one from code review. Check large text, Reduce Motion, vertical drag, pager reversal, long Markdown, failed network, account switch, library denial/limited access and draft retention.

## References
- https://developer.apple.com/documentation/swiftui/view/presentationdetents(_:)
- https://developer.apple.com/documentation/swiftui/view/contextmenu(forselectiontype:menu:primaryaction:)
- https://github.com/izyumkin/MCEmojiPicker
- https://github.com/Finalet/Elegant-Emoji-Picker
