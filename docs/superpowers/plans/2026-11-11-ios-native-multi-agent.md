# Native iOS Agent selection

The owner rejected a separate mobile mockup and requested improvements to the existing iOS app, verified in Simulator. This supersedes the exploratory HTML navigation proposal.

## Constraints

Keep the existing Notes/Conversation pager, floating native header, record gestures, source inspection, expandable composer, held voice and original-media delivery. Add Agent choice to the existing conversation header using a native sheet; do not add bottom tabs or replace the application shell. Use the existing account-owned Agent directory and exact Agent/conversation IDs. Configuration remains available in Agent Space for the selected Agent.

Computer-local Pi profiles are not registered with the shared service. Do not expose them as callable, invent connection status, add remote execution or enable new host access in this change. Shared-account Agent conversations are the supported routing scope. Routine live acceptance uses the verified test workspace and clearly synthetic new Agent profiles/content; no imported/private content is sent to a model or captured in evidence.

## Tasks and interfaces

### Task 1: Service and persistence

 add directory/owned-conversation resolution, optional Agent/conversation fields in message requests and queued messages, additive secondary conversation caches, and isolated per-Agent local drafts. Existing primary chat, cache and frozen outbox requests remain backward compatible. Own ServiceClient.swift, LiveCore.swift, ChatMedia.swift and the DTO/API portion of AgentSpaceCore.swift. Tests must prove route IDs, exact frozen retries and draft isolation.
### Task 2: Workspace controller

 expose conversationAgents, selectedConversationAgentID/name, conversationPresentationKey, directory loading/error state, refreshConversationAgents(), selectConversationAgent(_:), and canSwitchConversationAgent. Reuse the existing composer and delivery path; separate messages, pending rows, drafts, references and partial output by Agent. Account polling still drains the global cursor; Tormie's primary identity must never be replaced by another Agent's response. Reject stale selection/media callbacks, preserve in-flight send ownership, and retain per-Agent choice/drafts through reopen. Own WorkspaceStore.swift and focused native controller tests.
### Task 3: Native presentation

 preserve the existing shell and add a compact current-Agent title/chevron in the Conversation header, a native Agent picker with selected state, loading/retry/empty handling and clear configuration access, plus selected-Agent Space entry. Reset transient conversation presentation on the conversation scope key. Keep current composer/voice, touch sizes and Dynamic Type. Own LiveWorkspace.swift, AgentSpaceViews.swift and native UI presentation helpers only. Do not fork the chat/composer into a new implementation.
### Task 4: Integration and review

Integrate and review API/controller/UI contracts; run native checks and Simulator build, prepare the registered build without losing Keychain or account data, inspect the actual native header/picker/chat and demonstrate independent drafts/recipients using synthetic content. Review the combined change, record actual evidence and push the existing draft PR without merging or publishing.

Shared APIs: AgentIdentity(id,name); ServiceClient.agentsForConversation(), agentConversation(agentID:), messages(cursor:conversationID:), messageBody(...agentID:conversationID:), send(...agentID:conversationID:). QueuedMessage gains optional agentID/conversationID. CachedWorkspace gains optional agentChats keyed by Agent ID, and selectedConversationAgentID. ChatDraftSnapshot gains optional agentID; ChatMediaStore.load(owner:agentID:) defaults to the legacy Tormie draft. Existing callers retain their defaults.

## Acceptance

Account/Agent switches cannot change a retained send's recipient, clear another Agent's writing, show another conversation's pending/partial reply, or inherit image/transcription consent. Missing directory or conversation resolution preserves the current usable conversation. The Simulator must retain the current page structure, restore the verified test account and show the actual native implementation, rather than an HTML preview. Real model execution and computer-local dispatch are separate acceptance stages and are not implied by a picker.
