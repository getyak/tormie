# Direct Agent chat on Mac and Web

The current shortcut opens Agent Space before the conversation. Opening settings starts the space and roster reads and waits for tasks before presenting the profile. In Muse for Mac 14.1, the main chat is an everyday destination and Settings is reachable separately. Muse's designers also describe the avatar as a way to inspect activity and permissions, with one continuous main chat and side chats for distinct work. [How We Designed Muse](https://muse.ai/blog/how-we-designed-muse)

## Interaction

- Select Tormie or another account shortcut to open the main conversation with that responder. If the main conversation is already open, change its responder in place. Selecting a shortcut does not send a message.
- Select a local Agent on Mac to open its existing local conversation. Its header keeps Agent details one click away.
- Open the conversation avatar or More → Agents to manage a profile. Agent Space uses single-line roster items and puts its actions above the selected settings. The reader can close it and return to the mounted conversation; the explicit Continue action is still available when inspecting another Agent.
- Show the selected profile as soon as it arrives. The roster can follow independently. Request scheduled tasks only when opening Tasks. Failures stay actionable within the affected section.
- The shared conversation keeps its ID, unsent text, attachments, citations, and historical author names. A local conversation keeps its own thread and draft. A pending send retains the recipient it already captured. Existing previous conversations remain readable.

The design covers the desktop surfaces in the report, using the same Web interface shipped inside the Mac app. The conversation and account settings remain accessible at narrow widths. The iPhone has a separate native flow.

## Implementation and checks

1. Route desktop shortcuts through the existing conversation controllers. Keep the in-place responder change limited to the main conversation. Use the existing local thread route for Mac-local Agents.
2. Compact the Agent Space header. Separate profile, directory and task reads and keep their retry and account-change behavior local to the affected view.
3. Verify direct entry, in-place draft retention, previous conversation access, and slow or failed auxiliary requests in the browser. Check the shared WebKit surface used by Mac.
