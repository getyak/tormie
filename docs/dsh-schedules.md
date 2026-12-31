# Main schedules

The account service owns the clock. Mac, Web and native iPhone present the same tasks. The service and clients can be upgraded separately.

## What an owner can do

Ask Tormie in an interactive DSH Main chat, “Every Friday at 9 in Shanghai, ask me which idea I want to finish this week.” Select **Review and enable** below the reply or open **Tormie → Scheduled tasks → Needs review**. The draft shows the question, the rule’s time zone, the next candidate time on this device, the delivery destination and tool access. Edit the question or the time and choose **Enable task**. The first automatic answer goes to Main. The account service must be running at the scheduled time. The desktop client may be closed.

The Overview shortcut shows the count, nearest run and paused count. The Tasks tab also supports **New task → Once or repeating from a date**. The editor supports once, hourly, daily, weekly and monthly. It preserves a more specific DSH rule, such as every other Friday, until the owner changes the repeat option. For monthly dates, the recurrence follows DSH calendar semantics. Existing Space updates keep their own month-end behavior.

| Question | Where to look |
| --- | --- |
| What will happen next? | Upcoming is ordered by the next actual occurrence. Times use the viewing device. The editor uses the rule's original wall time and zone. |
| Which tasks are waiting for me? | Needs review collects new drafts. Paused holds tasks that were previously enabled and older drafts without a review flag. Inspect or edit the saved prompt before enabling. An expired one-time draft needs a new time. |
| What happened last time? | Expand the task for the latest outcome. Run history shows earlier attempts and offers cancellation for active work. Run now makes a separate attempt and leaves the automatic clock unchanged. |
| How can I stop it? | Pause one task, remove it after confirmation, or switch off Proactive Mode for the account. A skipped one-time occurrence ends the schedule. Removing a task keeps existing chat messages and run receipts. |
| What if the service is offline? | A failed list refresh keeps the last visible rows, labels them as stale and offers Retry tasks. The server checks revisions again on save. |

## From chat to task

The assistant reply can reference several tasks. On Web and Mac each card shows its state, title, localized repeat and next local time. **Instructions** loads the saved prompt on first open. **Enable** or **Pause** saves directly from the card, and **Edit task** changes the title, prompt, starts, time zone or repeat inline before **Save task**. **View tasks** opens the full task inspector for history, manual runs and confirmed removal. A stale save returns 409: the card keeps the local draft, shows the latest title and version, and offers **Use latest task** or **Keep my task draft** before saving again. A background message refresh preserves an open editor or conflict choice. The next model turn receives the latest saved state of recent schedule cards, while complete instructions stay available through the task tools. iPhone presents the existing native card and opens the task sheet, leaving the underlying conversation in place; use the Agent overview shortcut for the full list. Custom recurrence rules survive a prompt edit.

Only service references become buttons. A sentence in a reply cannot create a control, and the model cannot choose the account, task version or permission. The card shows the latest status returned by the service, which can age while another client changes the task. Opening the editor or enabling loads the current task; save and manual run check the version. A disabled account clock can hold an individually enabled task. An enabled card alone does not establish delivery.

## Why these choices

For the same Friday question, [Muse](https://www.meta.com/en-gb/help/superintelligence/1484325780075655/) exposes both conversational scheduling and an assistant-level upcoming list. The supplied reference also shows a list during refresh failure. Both patterns carry over. For example, a simple five-minute rule shows 288 scheduled times per 24 hours. A high-token label would need measured usage and an explanation of the estimate.

[OpenClaw](https://docs.openclaw.ai/automation/cron-jobs/payloads) separates a job's execution context from where the result appears. Tormie delivers to Main while keeping prior conversation history outside the scheduled invocation. [Hermes](https://github.com/NousResearch/hermes-agent/blob/main/cron/executions.py) records attempts independently of the schedule. This lets an owner distinguish “the rule ended” from “the last answer arrived.”

[Grok Bot](https://docs.grok.com/grok-bot/initiative) illustrates a separate decision about whether to offer help after checking for changes. Tormie already has [quiet note reviews](proactive-mode.md). A time the owner specifically requests belongs in Tasks. An uncertain follow-up about a note belongs in the proactive agenda, with its source and an option to stay quiet. Neither a note nor an imported record creates a Main schedule.

## What proactive follow-up should look like

**Proposal.** Keep a distinction between a time the owner picked and a time the Agent wants to check again. “Ask me at 9 on Friday” is a commitment. “Follow this draft until the editor responds” needs an authorized source, a completion condition and a decision about the next check. A change event can wake the second task. If the source has no events, the Agent could propose the next check after seeing the result. [OpenClaw's next_check](https://docs.openclaw.ai/automation/cron-jobs/schedules) applies a proposal to the current job after successful completion. That avoids advancing a plan on a failed check.

In the follow-up view, show why the Agent is waiting, what it last verified and when it will check again. An unchanged result updates history quietly. A response that satisfies the goal stops future checks and links the single message to evidence. A lost permission puts the task on hold with an explanation. The owner can inspect or cancel it at any time. This proposal would require a separate source grant and a saved progress record. The current Main plugin never polls an external inbox.

## Integration

The [official plugin](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/schedule/tool-schedule/README.md) exposes host-wide tools over a service named `ctx.schedule`. The [stock scheduler](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/schedule/schedule/README.md) owns its clock, session targets and delivery receipts. A Tormie DSH process ends after an attempt. Keeping that clock inside a worker would lose continuity and introduce a second authority for account data.

The [profile](../server/dsh-profile.mjs) mounts `@deepseek-ai/dsh-tool-schedule` from the pinned DSH 0.3.0-rc.1 runtime. The [worker bridge](../server/dsh-bridge.mjs) supplies the service through the authenticated loopback channel. The server installs the matching `@deepseek-ai/dsh-util-time` parser. The [account adapter](../server/dsh-schedule.mjs) derives identity from the live run and keeps the provider schema aligned with its allowed actions.

| Tool | Tormie behavior |
| --- | --- |
| `schedule_create` | Accept a title, standalone instruction, two-line DTSTART and RRULE, and `this_session`. Save a paused draft. Replaying the same create within a run uses the saved receipt. |
| `schedule_list` | Page through only this account’s Main rules. Active entries are ordered by time. The desktop UI also shows older task types separately. |
| `schedule_view` | Return one rule, its status, prompt, timing and revision timestamp. An unknown or unowned id looks absent. |
| `schedule_edit` | Update a paused draft read in this attempt. Reject stale versions and changes to live tasks. Activation, pausing and removal are owner actions in Tasks. |

Every occurrence uses the existing scheduled reply path with the saved instruction and authorized Agent context. There are no interactive tools, external sends, new sessions, attached note watches or device alarms. A schedule cannot authorize another schedule. Requests requiring live web research or third-party data need separate future support. The model should make these limits clear before offering a draft.

## Persistence and recovery

1. The [task service](../server/agent-tasks.mjs) saves the rule, zone, scheduled instant and exhaustion state in the SQLite `agent_tasks.body` JSON. The indexed `enabled` and `next_run_at` columns drive the shared timer. A paused rule has no armed next run. The service rechecks the database on startup.
2. At wake-up a transaction checks the owner, version, enabled flag and due time. The key `(task_id, slot)` in `agent_task_occurrences` associates one UTC occurrence with a run. A manual attempt has its own request key. The same transaction advances the clock or marks it ended.
3. Proactive Mode off, a previous active run or a delay over five minutes causes a skip receipt. A long outage advances to the next future time in one pass. Missed intervals do not produce a burst of messages. Pausing an individual task disarms its clock. Resuming calculates the next future occurrence.
4. [Run completion](../server/runs.mjs) checks the revision and permissions before posting. The last admitted occurrence can finish after its clock ends. A later edit or removal invalidates that permission. Run history is the evidence of completion.

See the [HTTP contract](api-v1.md#main-schedules) for compatibility with clients that only understand weekday schedules.

## Verification and follow-up

The [real plugin test](../tests/server/dsh-runtime.test.mjs) scripts model responses and calls all four native tools. The [service test](../tests/server/dsh-insights.test.mjs) uses synthetic data, a signed-in Main thread, owner activation, restart and duplicate ticks. The [broker tests](../tests/server/schedule-broker.test.mjs) exercise isolation, stale edits, daylight saving time and missed slots. [Browser coverage](../tests/web/agent-workspace.test.cjs) checks review, rescheduling, creation, stale list recovery and narrow layouts.

Future work could add measured run cost. For a real monitoring task, the owner would review the exact data source and read permissions, choose when to notify and be able to revoke access independently. A useful acceptance test would change one synthetic source twice, check that an unchanged result stays quiet, and confirm that revocation prevents further reads.
