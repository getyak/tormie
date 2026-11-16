# Connect Apps and setup in conversation

The owner selected visual directions 1 and 3 on November 16: a quiet app directory combined with a setup proposal inside the existing conversation. This authorizes implementation of that combination. Generated images are concept references, not runtime evidence.

## Experience

Connect Apps uses a white list surface, compact category pills, a connected count in the header, a short For You section, and bottom search. Rows show an app mark, name, one useful sentence, and a truthful Connect/Manage state. Common Tormie use cases guide initial recommendations; without a stated goal they are curated suggestions, not inferred personal habits. Only authenticated catalog entries can be connected. Unavailable entries never appear connectable. Built-in notes use a separate Use action and do not increase the external connection count. Skills and Mac abilities remain accessible without pretending they are provider connections.

Let Tormie help you choose opens setup mode in the existing conversation. The ordinary unsent message, references and media are retained. A small setup composer accepts a goal; a distinct user request and Suggested setup card appear in the conversation. This is a temporary configuration conversation, explicitly separate from saved messages. Closing setup restores the normal composer. Account/session or selected Agent changes retire the temporary proposal and fence late responses.

AI receives only the explicitly submitted goal and bounded owned app/tool/Skill metadata. No original records, history, credentials, connection URLs, local paths, Skill instruction bodies or arbitrary external browsing are included. Existing AI consent, interactive-session ownership and provider configuration apply. Failure is an honest retry/manual-setup state, never simulated AI success.

The proposal names exact available connection/tools and immutable Skill versions, plus supported presets needing connection. Model output is untrusted and validated against the current catalog. Host-local access, library-wide reading, automatic external calls, collection saving and shared-default changes are not inferred by AI. Notes default to selected sources. The user can adjust exact tools and scope using existing settings. Review preserves existing selections, names the affected Agent, and saves through the existing immutable review, schema and revision checks. Connecting a provider remains distinct from enabling it for an Agent. Authentication stays in the existing secure form/browser.

## Implementation choices

Reuse SwiftUI, ServiceClient, AgentConnectionsModel and CapabilitySetupModel. Add POST /setup-suggestions returning a validated draft without any permission write. This avoids teaching arbitrary chat text to execute configuration or giving normal model runs administration authority. A purely cosmetic directory would omit conversational setup; a separate setup application would fragment the existing conversation. The combined direction is the owner's selection.

## Verification and delivery

Test recommendation filtering and honest connection states; server consent, ownership, bounded provider I/O and malicious/stale proposal rejection; native proposal application, existing-grant preservation and identity retirement. Run appropriate server/Web checks, native host tests and simulator build serially. Inspect the dedicated QA app with synthetic data after server and app identity checks. CI, local service, simulator, TestFlight and physical-device evidence remain separate. No release or production readiness is implied by a code merge.
