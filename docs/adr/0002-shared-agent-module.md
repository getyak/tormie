# ADR 0002: One shared Agent module

Date: October 31, 2026. Integration update: November 3, 2026.

## Decision and provenance

The owner selected Tormie's own space as the top-title destination, with Soul, curated Memory, Prompt, instruction Skills, links and tasks. The owner subsequently requested one module for future agents. This decision and its local implementation preceded the November 3 source integration; they were not part of the original 0.1.7 main baseline.

Use `server/agents.mjs` as the common owned identity, configuration and conversation interface. Chat, capture feedback and scheduled runs resolve an owned Agent before entering the existing bounded RunService. Tormie remains the default. New agents share the runtime and views while retaining independent configuration, curated Memory, tasks and conversations.

Original records remain the account's shared immutable source pool. A saved space does not grant tools, shell execution, external messaging, arbitrary network access or automatic historical-media interpretation. Skills are instructions. Links open deliberately. Schedules are created paused; enabling and running them are distinct actions.

## Ownership and provenance

Space versions and draft caches are scoped to service origin, account and Agent. Administration requires an interactive session. API-token context use requires `space:read`; original source access additionally requires `records:read`, and task outputs require `messages:read`, including unsaved space version zero.

User-selected originals remain `sources`. Curated Memory references admitted to a run's context are returned separately as `memory_sources`, with exact immutable versions and scoped redaction. Native reply menus and task Activity can inspect those originals. Editing Memory or Soul never rewrites an original.

Tormie's default conversation remains its primary conversation. Explicit secondary conversations cannot replace it. Account-wide sync still carries events for all owned agents; the native default chat persists its primary-conversation identity and filters other Agent messages while advancing the shared cursor. Older services without that metadata are reconciled through their authoritative primary message page.

## Alternatives and consequences

Hard-coding the space to Tormie would duplicate ownership, context and task rules for each later Agent. Separate runtimes would duplicate leasing, queue limits and provider safeguards. One owned interface shares those mechanisms without sharing conversations or configuration.

SQLite additions are additive. Existing `/agent-space` aliases resolve to Tormie; `/agents/:id/space` and `/agents/:id/tasks` generalize the same interface. A richer native multi-agent chat, executable Skills, new external-tool policy and provider-per-Agent routing are separate work.

The November 3 integration includes native configuration and the shared service source. It does not itself deploy a private service, publish TestFlight or change DNS/email. See [the integration and verification record](../native-fluidity-2026-11-03.md).
