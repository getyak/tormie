# Assistant-ui conversation

Status: implementation direction selected by the agent under the owner's request to use assistant-ui and choose the best design. Local Web work; service deployment and native delivery are separate.

The conversation should make reading a reply easy and acting on a request deliberate. Use assistant-ui's external-store runtime inside the existing Web workspace. Retain the shared service, account-bound outbox, reference snapshots and imperative capture composer. React is scoped to the conversation, not a rewrite of Records or the public website.

## Approaches

1. Restyle the current string renderer: smallest change, but does not use the requested assistant-ui primitives.
2. Embed a React conversation with ExternalStoreRuntime: selected. Existing messages, partial replies and durable tool requests remain authoritative; local components are editable and shadcn-like without replacing Tormie's visual vocabulary.
3. Replace the whole Web application or adopt a new hosted backend: unnecessary migration and wider account/data risk.

## Experience

Use the existing system font, white paper, ink #252a28, sage #375a4b, muted #66736b and line #e3e8e3. Under the owner's November 11 follow-up, assistant replies have a pale paper surface, a light sage-gray border, rounded corners and inset content; human messages have quiet contained bubbles. The assistant's frame groups its identity, reply, sources and actions, while standalone tool events keep their existing cards. A narrow reading column and grouped action row establish hierarchy. Sources open exact original versions. Copy, Reply and Share remain deliberate local actions.

Tool cards show the connected service, exact tool name, state and human-readable argument values. Exact JSON remains inspectable. Pending requests show Allow once and Decline. Running, completed, declined, failed and uncertain outcomes use text as well as icons. A failed decision preserves its first choice and idempotency key for retry. An uncertain tool outcome never offers an automatic rerun. Tool events never create human messages.

Display partial_text under a stable run identity and reconcile it with the saved reply. Expose only provider-supplied reasoning when the service actually includes it; never synthesize thinking text. Preserve scroll position while reading earlier content, and offer a Latest button. Respect reduced motion, keyboard focus and narrow layouts.

The composer keeps attachment access and a stationary Send control; Send is disabled until there are meaningful words or attachments. This supersedes only the older Web idle-hidden Send treatment.

Attachments preserve the original file and preview in an unsent draft. Send journals attachment records before the referring message through the existing outbox. Removing an unsent attachment does not send or process it. No implicit transcription or model dispatch occurs on selection.

## Acceptance

Synthetic browser checks cover Markdown safety, partial/final reconciliation, sources and draft preservation, exact decision bodies and idempotent retry, attachments, scroll behavior, mobile overflow and reduced motion. Run npm run check and npm test. Report actual evidence without implying private-service, native or physical-device acceptance.
