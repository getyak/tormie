# Quiet iOS record replies

Approved by the owner on November 11, 2026: implement the metadata-row conversation symbol from the reviewed interactive study. Do not add reply previews or explanatory copy to cards.

The existing 44 pt metadata row contains the timestamp, optional conversation symbol, and More action. One completed reply shows only the symbol; more than one adds a small count. An unread dot indicates a new completed reply and disappears after that reply is displayed. No completed replies means no entrance. Preserve card height, chronology, original text, capture time, and existing swipe/hold behavior.

Tapping opens a native sheet with actual saved replies, authorship, exact-version Source inspection, and Continue. Continue returns to the saved message in the existing conversation without sending, requesting AI, replacing a draft, or manufacturing a user message. The current live iOS workspace has one primary Tormie conversation; this change follows that existing boundary rather than adding Agent switching. Counts are replies in that conversation, not counts of Agents, curated Memory citations, or incomplete runs.

Historical replies must not depend on the latest chat page. Add bounded, owner-scoped read APIs for summaries on an explicitly requested record page and paginated replies for one original. Read both records and messages only with their corresponding scopes. Earlier services remain compatible: optional summary data is absent and locally cached explicit-source replies remain usable.

Keep read receipts inside the existing account/origin-bound cache. Guard asynchronous results and sheet callbacks against account, origin, record, and request changes. New replies update only the indicator; offline failures preserve cached results and allow deliberate retry inside the sheet.

Alternative considered: a footer symbol is recognizable but adds height. Inline reply previews were explicitly declined. No new framework, provider call, deployment, or TestFlight publication is part of this implementation.
