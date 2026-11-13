# Native fluid navigation and capture

Status: implementation plan for GET-372, authorized by the owner's November 3 request. Existing SwiftUI/UIKit and shared service remain the stack.

1. Keep both pages mounted in a native horizontal paging container. UIKit owns drag frames and symmetric 340 ms button settlement; avoid SwiftUI tree updates per frame. Warm conversation layout before the first switch, retain both scroll positions and composers, and respect Reduce Motion.
2. Add small floating return controls after one effective viewport away from the latest content. Records return to the top; chronological chat returns to the bottom. Threshold observation updates only the control. Explicit return resumes chat following; browsing history does not.
3. Add a durable, account-bound local-media outbox checkpoint with a five-second not-before deadline. Finished audio/video saves locally immediately and sends after the undo window. Undo removes the unsent item transactionally and opens an editable caption/transcript draft. Preserve originals, retry identity and timestamps across failure/restart. No provider call occurs inside the window.
4. Show partial device-only speech recognition while recording, with visible enable/disable and honest unavailability. Preserve audio when speech permission or recognition fails. Retain the existing explicit shared-provider transcription route. No API credential is needed for local captions.
5. Replace the chat + menu with a restrained expandable tray. Include Photos, Files and Text, plus bounded recent thumbnails only after explicit Photos permission. System picker remains available without broad library access. Selection stages originals locally; Send remains explicit.
6. Run targeted deadline/undo/account/recovery and scroll-policy regressions, full native host tests, Simulator build, synthetic interaction checks, independent review, applicable CI and matched-head merge. Record real-device and provider limits separately.

Review focus: rapid reversal, keyboard/rotation while offscreen, undo racing delivery, restart/offline ownership, permission denial/cancellation, long multilingual input, limited photo access, and failures retaining drafts. All demo data is synthetic. No private-account writes, deployment or TestFlight release is included.
