# Tormie's space

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

Status: implementation requested by the owner, October 31, 2026. The owner explicitly corrected the navigation meaning: the Tormie title opens its agent space; application/account settings belong in the left menu. Preserve the already selected compact native chrome and original-media behavior.

## Experience

Use the reference's companion portrait, personal identity and distinct Soul/Memory objects with Tormie's existing folded-paper artwork. Prefer restrained warm/slate cards over copied saturated textures. Three labeled sections (Overview, Connections, Activity) keep navigation discoverable. Overview includes the editable agent profile, Soul, curated Memory, Prompt and instruction Skills. Connections holds safe user-added links and actual configured provider/model information. Activity holds explicit scheduled tasks and real run status. Account, password, capture-shortcut, sign-in and sync settings stay in App settings in the left menu.

## Runtime and ownership

Implement account-scoped, versioned shared-service configuration and corresponding native client/editor. Soul and Prompt are owner-authored preferences subordinate to product boundaries. Skills are bounded text instructions, never executable packages or arbitrary tools. Memory is explicitly curated and labeled; optional immutable source references are owned and validated, and corrections preserve earlier space revisions. Existing originals never change. Links are not fetched automatically. No fake Connected state, generated memory, seeded personal history or invented activity.

Interactive chat can use saved enabled preferences/memories/skills with bounded context. API tokens additionally need explicit space:read before this new context can enter a model request. Configuration edits and merely opening space do not call models or ASR. A space version used by a run is inspectable and remains fixed across retries; deleted record sources invalidate affected memory rather than leaking old content.

Scheduled tasks are created paused. Only an explicit Enable permits service execution, with a visible task prompt, local time/time zone and recurrence. Execution is a bounded Tormie text run, not external messaging, shell, tools or automatic history/media scanning. Tasks/results remain distinct from human-authored messages. Pause prevents future dispatch; a running turn can be cancelled. No missed-time backlog after downtime, no duplicate daylight-saving occurrence, and no unbounded simultaneous task runs.

No live service deployment, TestFlight release or activation of actual user tasks is authorized by implementation alone. Synthetic/local service evidence only; show service-unavailable/update-required states honestly.

## Owner continuation — shared Agent module

The owner explicitly requested one Agent module for all future agents. Tormie is the default agent, not a separate hard-coded runtime. All chat, capture-feedback and scheduled invocations resolve an owned agent through the same module. Each additional agent has its own versioned space, instructions, memory, skills, links, tasks and conversation. Original records remain the account's shared source pool and require explicit source selection. Existing `/agent-space` routes alias the default agent; `/agents/:id/space` and `/agents/:id/tasks` use the same implementation. New agents can be created and configured without duplicating UI or run engines.
