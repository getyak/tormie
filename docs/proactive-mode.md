# Proactive Mode

## Behavior

The first welcome screen shows Proactive Mode on. The guide stores the device time zone with the account preference. Returning workspaces with existing notes or messages and previously finished guides are not enrolled automatically. Reopening the guide preserves an explicit choice. The same switch lives at the top of the built-in Tormie Agent’s Overview on Web, Mac and iPhone. It applies to the whole account. Other Agents do not show this switch.

Free time starts blank. The interface hides the timing and reflection controls. Changing the switch preserves existing times, time zone and reflection consent. Tormie considers the preference, the local clock, previous contact and open plans. The Agent chooses when to contact the owner, when to review a matter again and when to stay quiet. There is no fixed daily review, contact quota or required silence rate.

A review runs without a Chat session. A quiet result leaves both Main and the note’s discussion untouched. When Tormie has a reply, the service opens or reuses the triggering note’s discussion. The message keeps its exact source versions and text layers. A citation can point elsewhere. Even then the reply belongs to the triggering note. The service binds the run and saves the sourced assistant message in one transaction, without inserting a human message.

On desktop, open the reply under the note to continue the conversation. On iPhone, open Replies and choose Note discussion. Main and note discussions share the interactive tool and approval paths. Each discussion loads its own history and selected context. An automatic review starts from the capture and can discover tools on demand, including authorized reads of older notes, Memory, conversations and Library. Reading an older note does not enroll it for review. Writes and external requests that require an interactive session stay in Chat. See [tool discovery and recall](agent-tool-discovery.md).

Select Tormie’s avatar and choose **Edit AGENTS.md**. The **Proactive Mode** section sets the owner’s preferences for speaking up, staying quiet and checking again. Tormie seeds the [starter text](../server/templates/proactive.md) once when configuring the mode or upgrading a configured account, preserving existing instructions. If the file is full, it leaves the file untouched. Keep the heading on its own line as `## Proactive Mode`. The section ends at the next level-one or level-two heading. Removing the section removes its defaults. The next review uses a snapshot of the saved file as owner input. Ordinary Chat omits the section from its instructions.

Desktop Notes can signal new replies in the app. Apple and browser push delivery are outside the current implementation. With the separate reflection permission, Tormie may also write a sourced note quietly or alongside a message. It can schedule a follow-up on that reflection. A generated card is marked as Tormie's interpretation.

## Deep Reflection on desktop

Click **✧** on a saved note to invite Tormie into its own discussion. If the discussion is empty, this click requests a reply even when Proactive Mode is off or a previous review stayed quiet. It uses the displayed text layer, the same account permissions as Chat, and on-demand image tools where available. Reopening an edited note returns to its existing discussion. Pending local saves and sources without usable text or supported images retain the discussion entry. Use **More → Discuss** on the card to compose your own first question.

An existing reply or active run opens in place. Closing the pane leaves the run alone. **Stop reply** cancels it. Choose **More → Explore further** inside the discussion for another pass without sending the composer draft. The service suppresses a competing save-time message for that version and keeps independent follow-up plans.

The [Deep Reflection starter](../server/templates/deep-reflection.md) lives in the owner's **AGENTS.md**. Open Tormie’s avatar, choose **Edit AGENTS.md**, then **Deep Reflection**. Keep the heading on its own line. Its section ends at the next level-one or level-two heading. It is seeded once at mode setup, during upgrade of a configured account, or on the first invitation. The next invitation uses the then-current section as user input, even in an older discussion. Removing it leaves the short visible invitation. Neither the automatic review nor ordinary chat instructions include that section.

Tormie starts from the selected note. It can search earlier periods, follow an alternative wording, inspect matching passages or recall Library evidence when useful. The usual tool grants and approvals apply. The live disclosure lists real tool results and opens their sources. It folds when the answer arrives, unless the owner is inspecting a step. Counts describe returned records, not the whole workspace.

The design borrows per-call states from [AI SDK tool parts](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-tool-usage) and tool-specific presentation from [assistant-ui Tool UI](https://www.assistant-ui.com/docs/tools/tool-ui). Grouping reads keeps the narrow pane legible. Approvals and errors remain separate. Saved service receipts let the same view reopen across clients.

## Scope

- AI processing and the built-in Agent's library read grant remain separate. Eligible text excerpts go to the configured provider. No historical backfill runs.
- Creating a text note or a Notes recording with an eligible transcript can start a decision. A delayed first transcription releases the original capture once. Written captions and spoken words retain separate source coordinates. The Agent sees a short recognition caveat alongside the transcript. There is no mandatory cleanup step or raw audio transfer to the Agent. When the capture already requests a separate response or routing, the review may schedule a later check but cannot post a second immediate reply. Explicit omissions, Chat attachments, partial captions, uploaded files, imported history and API-token submissions stay outside this review.
- Switching off pauses proactive plans, automatic task scheduling, rule matching and automatic organization. The service rejects late results and does not collect new notes while off. When resumed, an overdue plan requests fresh reasoning. Revoking AI consent clears the agenda. Deleted and excluded sources are unavailable.
- An edit cancels an unstarted creation review and preserves eligible calendar checks. The next scheduled check reads the latest version. Edits and deletions never start a review. Old in-flight results cannot be published against changed evidence. The Agent can keep, replace or cancel its plans.
- These decisions do not authorize external actions or replace original notes.

## Scheduling protocol

Each eligible event or due plan starts a decision. The service serializes decisions for an owner. It supplies source dates, authorship, scheduled times, preferred availability, the previous contact time and the triggering note’s eligible text layers. A verified historical read or a full search hit marked `exact_text: true` gets a one-based `citation_number` after those layers. Partial previews never get a citation number. The first source is the event that prompted the turn. Times for that source through the current instant are consumed when the durable run is created.

Either a quiet or a send decision can include a schedule. Each source key refers to a layer of the original trigger in the initial evidence. Retrieved notes may support the answer without receiving a follow-up plan. Use an array of future ISO timestamps with explicit UTC offsets. Replacing the array reschedules the plan, an empty array cancels it, and omission leaves the remaining dates intact. The optional card key addresses the reflection created in this same transaction. For example, a synthetic quiet decision might be

```json
{"decision":"quiet","schedule":{"1":["2030-05-08T17:20:00+08:00"]}}
```

The scheduler stores instants in UTC. Due times trigger reconsideration even after downtime. Changes to the plan, optional reflection, Chat message and decision receipt commit together. Malformed output rolls back the actions. A quiet result can complete useful background work without a Chat message.

The one-shot model in [OpenClaw](https://docs.openclaw.ai/automation/cron-jobs) suits a personal follow-up. A recurring heartbeat can check for work, but clock ticks alone have no evidence that a message would help. Existing explicit user schedules remain separate.

## Schedule

A quiet decision may also propose an event for the triggering note. In this synthetic example the appointment starts at 15:00. The 16:15 check is a private opportunity to reconsider the note and carries no promise to send a message.

```json
{"decision":"quiet","event":{"title":"Try Tormie with Lin","start":"2030-05-08T15:00:00+08:00"},"schedule":{"1":["2030-05-08T16:15:00+08:00"]}}
```

Open Schedule from the note, notes calendar, or Tormie’s Tasks on desktop and Activity on iPhone. The owner can edit an enrolled plan, remove the event, or adjust follow-ups independently. Saving protects the plan from model edits for this source version. A new version hides the previous event and lets the Agent reconsider pending times.

Adding to Calendar is a separate action. Only title and times go into the copy. If no end is known, the editor suggests an editable hour. The iPhone uses the [system event editor](https://developer.apple.com/documentation/technotes/tn3152-migrating-to-the-latest-calendar-access-levels) to let the owner choose the destination and confirm. The Mac opens an iCalendar file in Calendar. The Web downloads it. This portable option, also used by [Add to Calendar Button](https://github.com/add2cal/add-to-calendar-button), keeps private titles out of provider URLs. Neither path reads a calendar. Later changes do not update existing copies.

## Verification

Use synthetic users and notes. Check deliveries outside preferred hours, multiple contacts, quiet reflection creation, follow-ups on generated cards, quiet edits followed by a scheduled check, pause and resume, deletion and revocation during processing. Measure actual quiet outcomes separately from failures.

See [service checks](../tests/server/proactive.test.mjs), [desktop checks](../tests/web/account-onboarding-integration.test.cjs) and [native HTTP checks](../apps/ios/Tests/OnboardingServiceTests.swift).
