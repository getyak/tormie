# Library evidence and collections

November 30, 2026. The People admission and read rules are implemented in this branch. The Library structure below is a product proposal.

## What the test workspace showed

The verified production test workspace had 5,049 active original records and two visible People cards. Both were derived from a fragment after a comma. Each had one source note, no identity qualifier and no direct interaction anchored to the extracted subject. One fragment matched a hedge and the other matched a form of “said.” On read-only replay neither met the revised admission rule. The underlying originals remain useful for search. The test workspace provided the evidence for this review. Account data and examples from it are omitted here.

The existing capture path organizes explicitly admitted new text. Imports, other saves and unrequested history remain outside the organizer. In two disjoint samples of 229 text notes, the old parser yielded 118 person observations and the revised parser yielded two. Human labels are needed to determine precision and recall. Samples used the most recent notes within selected months, so the counts describe the inspected notes. The classifier counts below overlap. A plan-related phrase can occur inside a reflection, a quote or a completed decision.

| Signal in sampled notes | Count | First useful view |
| --- | ---: | --- |
| Reflection or principle | 128 | Revisit how my thinking changed |
| Work or project | 89 | Pick up a project with its decisions and open questions |
| Plan or next-step language | 53 | Recover intent alongside its current status |
| Everyday activity | 29 | Find a specific experience or place |
| Reading or outside reference | 20 | Open the reference with my own notes beside it |
| Direct interaction language | 12 | Find an encounter and verify who was involved |
| Film or book language | 4 | Search viewed and read works when sources support the experience |

These notes suggest a Library organized around projects and recurring questions. People provide a way into some of those records. The old parser’s apparent People coverage was largely created by treating everyday sentence shapes as identity evidence.

## Implemented People rules

- Create an observation from a named first-hand report such as “Lin told me…,” a named first-person observation of a preference, a relationship-qualified report, or a reference to the person in the immediately preceding grounded clause. An explicit shared viewing or reading can also supply a named participant. These rules recognize limited wording and err towards leaving the original searchable.
- Reject common role labels, pronouns without a nearby person, standalone unattributed reports, and marked examples and quotations. Preserve the distinction between a person’s reported words and what the writer observed. Keep the exact original span, including a comma between a reporting phrase and its statement.
- A name match from another note opens a review, including when there is a single candidate. A qualifier can narrow the choices. A quotation supported by the original can be useful while its identity association remains pending.
- Apply the same visibility rule to legacy People results and to generic participants on old viewing and reading entries. Revalidate observations against the current original and honor explicit owner relinks. A summary edit keeps its text and does not confirm an identity. Keep unsupported rows reversible and keep their originals accessible under the existing note permissions. Old valid-looking associations can still contain same-name merges and require owner review to split.

## What to borrow from Muse

Muse describes three different surfaces. Conversation carries context across sessions, Identity exposes editable Memory, and Library holds artifacts and files. Its product design asks whether a background result merits an interruption. Meta’s research describes Active Memory as retrieving earlier context when it becomes relevant to the current task. The published material speaks to the product behavior. Tormie’s identity admission and provenance rules here follow from its own notes and test evidence. [Muse product design](https://muse.ai/blog/how-we-designed-muse) · [Muse data and Memory controls](https://www.meta.com/en-gb/help/superintelligence/2225571704857152/) · [Active Memory](https://research.meta.ai/blog/muse-wonder#active-memory)

Tormie can make those ideas concrete with a source-backed answer, a visible correction, and a small on-demand retrieval. Its versioned Agent Markdown Workspace is an appropriate place for an Agent’s own instructions and journals. Library is account evidence that Agents retrieve with the user’s granted access.

## Proposed information architecture

### Library home

Lead with search and **Continue**. Continue holds a few explicitly pinned or recently resumed projects and themes. Each row shows the latest useful change, its date, and the next open question when one is recorded. With sparse history, the page can lead with search and recently saved references. The user can pin a collection from Notes or from an answer with cited sources.

Offer **Projects**, **Themes**, **People**, and **References** as browsing lenses over the same originals. Show collections with supporting evidence. Viewing and reading records belong under References or an experience timeline. The same note can support several lanes, such as a project decision and a reading reference.

### Project and theme pages

A Project shows its **Last decision**, **Open questions**, **What happened**, and **Sources**, hiding empty sections. A decision records the exact claim, date and source. An outcome can close a decision or replace its current state while preserving the timeline. A next step stays a suggestion until the user has expressed an intention or created a task. Ask in context keeps the project and its source references in the current conversation.

For a synthetic project about offline capture, one note can record the decision to save locally first. A later note can report that retries duplicated an attachment, and a third can record the chosen fix. Continue should lead with the fix and any explicitly recorded verification still due. The timeline preserves the original decision, the observed problem and the later change as three evidence links.

A Theme shows a short chronological path through recurring questions and reflections. Group independently written occurrences. Repeated copies of the same quotation are one underlying reference. Let the user pin a useful phrasing or explicitly remember a durable principle. Revisiting a theme shows what changed and offers the originals.

### People pages

A People page shows dated **Shared experiences** and **What they told me**. Surface the evidence label and latest date next to each claim. Context and corrections live alongside an exact source link. Keep conflicting or time-bound facts visible when they can both be true. A personal contact can be confirmed by the user, then carry owner-confirmed aliases or a linked identifier when an authorized connector supplies one. Split and correction actions target the specific association so a person can be fixed without excluding an entire note.

Name review appears near the applicable source or at the moment the association matters. Recurring uncertainty stays out of the main browsing surface. An Agent can answer from direct records and show that a reference may mean more than one person. It asks for disambiguation before attributing a private detail or undertaking an action that depends on that identity.

### References and exact history

A reference knows the work or URL and the user’s relationship to it, including saved, read or watched, quoted, and recommended by someone. Store the user’s reaction separately from the borrowed passage. A suggestion to read a work remains a dated suggestion. An actual viewing or reading remains a dated event. Both are searchable.

## Data and recall

Keep the original record and immutable version as the authority for a source. A derived observation stores the exact version, text span, date with precision, author role, and evidence kind. A collection gathers observations and source references. A durable Memory item is a concise interpretation or explicit instruction with supporting and superseding sources. A user correction binds to the affected claim or association, and is reapplied when compatible evidence is regenerated.

Choose retrieval by the question. “Where did we leave this?” should retrieve the last project decision, its outcome and the open question. “What changed in my thinking?” should retrieve contrasting dated observations in their own wording. “What might I bring when we meet?” should prefer recent first-hand evidence about the confirmed person and keep its original context. The exact note fallback can help even when no collection or verified identity exists. Each authorized Agent reads the same current evidence under its own grants.

Keep a bounded review path for history. Offer **Organize this topic** after a search or explicit collection request. Show the scope, proposed links, uncertain associations and available originals before publishing material changes. Prioritize independently cited decisions over frequently repeated words. Preserve user corrections, note exclusions, permissions and revision visibility across repeated runs.

## Acceptance for the next increment

Start with three source-backed paths in the real test workspace using read-only evidence or synthetic equivalents. Resume a project after an intervening decision, follow a theme across dated notes, and find the right person when two records use the same name. Judge person precision and direct-interaction recall separately on a labeled bilingual sample that includes pasted quotations, general subjects, distinct people with the same name, observed preferences and first-hand reports. Approve a smaller, precise People view before increasing automatic coverage.

Build the next UI increment around **Continue** and the Project page. Reuse exact-source previews and saved collections. Follow with a review interaction for ambiguous People links and a separate, user-scoped historical organization path. The parser change in this branch is the admission fix and the visibility check for existing entries.
