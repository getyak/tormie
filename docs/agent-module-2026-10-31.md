# Shared Agent module and Tormie's space

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](decisions.md) and current implementation take precedence.

Status: local implementation on October 31, 2026. No shared-service deployment, real-account task activation or TestFlight publication is included.

## Owner decisions

The owner changed the meaning of the top Tormie identity: it opens Tormie's own space, not account settings. The supplied reference informs the companion portrait, editable identity and Soul/Memory objects. App settings move into the left menu. The owner subsequently requested one Agent module for all future agents.

## Shared runtime

`server/agents.mjs` owns agent identity, ownership, per-agent space revisions and conversation routing. Tormie is the default agent. Additional agents have independent configuration, curated Memory, instruction Skills, links, tasks and conversations. Original records remain the account's shared source pool and enter an agent through deliberate source selection. Chat, capture feedback and scheduled work all resolve an owned agent through this module before using the existing bounded RunService.

```mermaid
flowchart LR
  Chat[Chat] --> Module[Agent module]
  Capture[Capture feedback] --> Module
  Tasks[Owner-enabled tasks] --> Module
  Module --> Identity[Owned agent and conversation]
  Identity --> Space[Versioned Soul / Prompt / Memory / Skills]
  Space --> Runs[Bounded run service]
  Runs --> Provider[Configured provider adapter]
```

The module does not grant tools, shell, external messaging or arbitrary network integrations. Current Skills are instruction text, explicitly labeled as such. The existing provider configuration remains server owned; native runtime information excludes credentials. Links are opened only by an explicit tap and reject userinfo, known credential query parameters and OAuth fragments.

## Native experience

Clicking the top Tormie title opens an Agent space with a companion portrait and three labeled sections: Overview, Connections and Activity. Overview has Soul and Memory cards plus Agent, Prompt, Skills and version history. Connections shows actual configured runtime information and owner-entered links. Activity manages real schedules and run history. A switcher can create and select additional agents using the same views and runtime. Account/password/sign-in, capture shortcuts and sync remain in App settings in the left menu.

Soul, Prompt and instruction Skills apply to future authorized runs, with the selected space revision fixed across retries. Memory is manually curated, labeled and correctable, with optional owned immutable original references. Space edits never rewrite source records or automatically call a model/ASR. Earlier space revisions remain inspectable. Writes use expected versions and stable request identities; conflicts preserve the local draft and expose a deliberate compare/rebase path. Cache files are isolated by service origin, account and agent, protected on iOS, and never contain session credentials.

## Task behavior

Tasks are created paused. Enable is a separate user action. Daily/weekday/weekend/weekly schedules use an explicit IANA time zone; nonexistent DST occurrences are skipped and repeated local slots cannot execute twice. Downtime older than five minutes is skipped rather than replayed as a backlog. Per-task active-run checks and existing per-user/global run limits bound execution. Pause prevents future dispatch; running jobs can be cancelled explicitly. Manual Run now has its own replay identity. Task results are assistant results, visibly prefixed as scheduled work, never fabricated human messages.

The task input is its saved prompt and enabled agent preferences. No automatic archive scanning, media analysis, external action or hidden notification is performed. This is service-side execution, not a Codex automation or an iOS notification promise. Service availability/provider configuration still determine actual completion.

## Scope and provenance

Existing API tokens do not gain space context. `space:read` is an explicit opt-in. Linked source material still requires `records:read`; task outputs additionally require `messages:read`. Task configuration readers receive redacted output metadata. Direct reads of runs that used space context enforce the corresponding space/message/source permissions. Space administration, agent creation and task changes require interactive sessions.

Memory source dependencies propagate through completed answers, history and cached summaries. Deleting a source removes both direct Memory and dependent historical answers from later model context. Summary format v3 invalidates earlier caches that did not track these dependencies. API reads of stored curated notes remain separate from context eligibility and original-record deletion.

## Verification

The final complete runs passed 249 Node tests, 293 native checks and three fixture-server helper tests. The native total includes 11 space persistence/link/wire checks and 14 model/real-loopback checks. Simulator builds passed for arm64 iOS 26.0 using the iOS 26.4 SDK. A final task display refinement preserves custom API weekday labels and formats Next run in the task’s own time zone; it is build-checked. Custom-weekday/foreign-time-zone display scenarios have not been separately exercised in the UI.

Actual simulator interaction used a separate localhost service, synthetic accounts/content and a simulated provider. It verified top-title routing into space, all three sections, Memory/source entrances, typed Soul editing and version increment, switching to an independent agent, creating an additional agent, task Run now with a complete recorded result, explicit Enable and Pause. No real account task was enabled and no personal media/history was sent to a real provider. Native model tests additionally verify delayed former-account loads, per-agent caches, non-default-agent task round trips, version conflicts and commit cancellation across a delayed disk boundary.

Independent read-only review found four material issues: missing Memory provenance in historical context, overbroad task-result reads, non-default task identity decoding and an insufficient weekly DST horizon. Regressions were observed failing, then passed after fixes. The review's extra delayed-commit concern was also reproduced through an injected persistence adapter and corrected. No findings were deferred.

During the first UI pass the Mac locked and computer-use actions stopped. After the owner manually unlocked it, the remaining navigation check passed: the left menu opened App settings with Account, Password and Capture shortcuts; Done returned to Records; tapping the top Tormie identity opened Agent space with Soul, Memory, Agent, Prompt and Skills. Fresh screenshots were captured for both destinations. Physical-device behavior, VoiceOver speech, hardware keyboard/IME and real-provider response quality are not certified by these local checks.

Review material and the actual overview screenshot are under ignored `outputs/tormie-space-2026-10-31/`.
