# Proactive Mode

## Behavior

The first welcome screen shows Proactive Mode on. The guide stores the device time zone with the account preference. Returning workspaces with existing notes or messages and previously finished guides are not enrolled automatically. Reopening the guide preserves an explicit choice. The same switch lives at the top of the built-in Tormie Agent’s Overview on Web, Mac and iPhone. It applies to the whole account. Other Agents do not show this switch.

Free time starts blank. The interface hides the timing and reflection controls. Changing the switch preserves existing times, time zone and reflection consent. Tormie considers the preference, the local clock, previous contact and open plans. The Agent chooses when to contact the owner, when to review a matter again and when to stay quiet. There is no fixed daily review, contact quota or required silence rate.

Chat shows a sourced reply and can signal an update in the app. Apple and browser push delivery are outside the current implementation. With the separate reflection permission, Tormie may also write a sourced note quietly or alongside a message. It can schedule a follow-up on that reflection. A generated card is marked as Tormie's interpretation.

## Scope

- AI processing and the built-in Agent's library read grant remain separate. Eligible text excerpts go to the configured provider. No historical backfill runs.
- Interactive text saves and edits of enrolled notes can start a decision. Separate feedback or routing is disclosed to the Agent so it can avoid unnecessary repetition. Explicit omissions, files, derived transcripts, imported history and API-token submissions stay outside this review.
- Switching off pauses proactive plans, automatic task scheduling, rule matching and automatic organization. The service rejects late results and does not collect new notes while off. When resumed, an overdue plan requests fresh reasoning. Revoking AI consent clears the agenda. Deleted and excluded sources are unavailable.
- A normal edit preserves the agenda on the logical note and supplies the new version to the Agent. Old in-flight results cannot be published against changed evidence. The Agent can keep, replace or cancel its plans.
- These decisions do not authorize external actions or replace original notes.

## Scheduling protocol

Each eligible event or due plan starts a decision. The service serializes decisions for an owner. It supplies source dates, authorship, scheduled times, preferred availability, the previous contact time and selected related notes within the existing evidence budget. The first source is the event that prompted the turn. Times for that source through the current instant are consumed when the durable run is created.

Either a quiet or a send decision can include a schedule. Each source key refers to its one-based position in the supplied evidence. Use an array of future ISO timestamps with explicit UTC offsets. Replacing the array reschedules the plan, an empty array cancels it, and omission leaves the remaining dates intact. The optional card key addresses the reflection created in this same transaction. For example, a synthetic quiet decision might be

```json
{"decision":"quiet","schedule":{"1":["2030-05-08T17:20:00+08:00"],"2":[]}}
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

Use synthetic users and notes. Check deliveries outside preferred hours, multiple contacts, quiet reflection creation, follow-ups on generated cards, rescheduling after an edit, pause and resume, deletion and revocation during processing. Measure actual quiet outcomes separately from failures.

See [service checks](../tests/server/proactive.test.mjs), [desktop checks](../tests/web/account-onboarding-integration.test.cjs) and [native HTTP checks](../apps/ios/Tests/OnboardingServiceTests.swift).
