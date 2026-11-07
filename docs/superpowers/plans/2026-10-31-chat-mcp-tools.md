# Chat MCP Tools Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans and dispatch independent modules with superpowers:dispatching-parallel-agents. Preserve previous uncommitted work.

**Goal:** Run configurable MCP tools in real chat through lazy `search_tools` discovery and explicit user grants.
**Architecture:** Extend existing ConnectionRoutes with a service API; durable tool events extend RunService's bounded provider loop. Native/Web consume approval/run events and common presets. Docker MCP Gateway runs separately on the Mac mini.
**Tech Stack:** Existing Node/SQLite/MCP SDK/SwiftUI/Web; official Docker MCP Gateway.
**Spec:** `docs/superpowers/specs/2026-10-31-chat-mcp-tools-design.md`.

## Global constraints and review focus

Originals and ordinary messages stay intact. No credentials in model/tool events/logs. Default ask; only explicit selected-tool grants allow automatic calls. Interactive chat only. Account/agent/source ownership, schema/result/context budgets, service/session revocation, approval replay and provider/service restart must not duplicate actions. Operator-managed loopback access cannot weaken user endpoint SSRF restrictions.

## Shared interfaces

Connection service exports `.searchTools(user,agent,query,limit=5)` → metadata `{connection_id,name,function_name,description,inputSchema,auto_approved}`; `.invokeTool({user,agent,connection_id,name,arguments,key,session_hash,origin,signal})` → sanitized MCP result; `.toolPolicy(user,agent,connection_id,name)` → `{enabled,auto_approved}`. Existing `.handle/.close` remain. `GET /agents/:agent/connection-presets` → `{presets}`. `PUT /agents/:agent/connections/:id/policy` accepts `{enabled,auto_approved_tools}`. Connection metadata adds `enabled` and `auto_approved_tools`.

Run events exposed in `GET /runs/:id` as `tool_requests:[{id,connection_id,service,tool,arguments,status,result?,error?}]`, with `awaiting_approval` run state. Approval endpoint `POST /runs/:id/tools/:request/decision` accepts `{approved:boolean}` plus Idempotency-Key, interactive session only. `RunService.decideTool(user,runID,requestID,approved,key,sessionHash)` resumes a suspended run. Denial returns a truthful tool result to the model; no invented user message. Chat insertion receives server-derived `tools_authorized`, `tool_session_hash` and `tool_origin`; token/feedback/scheduled invocations remain disabled.

## Tasks

1. [x] Connection discovery/policy/presets: test failures first; implement service API and exact operator-managed gateway route; verify isolation, disabled tools, malformed schemas and grants.
2. [x] Chat runtime: test provider tool calls first; implement bounded lazy discovery, durable approval and exactly-once dispatch identity, service restart/revocation/denial/uncertainty; preserve ordinary streaming behavior.
3. [x] Native/Web: test wire/model/browser flow first; add Chat consent/results and service/preset/grant configuration; no automatic grant from metadata; verify account/draft boundaries and builds.
4. [x] Mac mini gateway and integration: install a pinned official gateway in a dedicated service, minimal useful servers and no unrelated mounts; integrate HTTP hooks, run full checks and independent review, stage required service changes with backup, verify only synthetic end-to-end requests.

Ruling: User explicitly authorized implementation and Mac mini MCP management; proceed with necessary reversible setup and private service changes. No additional confirmation for routine choices. No commits of unrelated dirty work.
