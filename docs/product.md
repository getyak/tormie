# Product baseline

Status: agreed design intent, not an implemented feature list.

## Purpose

Tormie gives people a low-effort place to leave something and a continuous conversation in which to return to it. Voice is the default capture direction. Text, photos, video and files also belong to the intended model.

The initial audience is English-speaking users. The name is a short, callable companion name; it does not need to encode the product's technical functions.

## Records and Memory

A record preserves the original input and the relevant source metadata. A transcript is derived from an audio or video source. Memory is a later, compiled interpretation with links back to the records it relies on.

These layers must remain distinguishable. A correction to an interpretation must not silently alter the original. Human edits are explicit saves with previous versions retained. Memory can be corrected and rebuilt from its sources.

Saving something does not mean the user agrees with it, endorses it or wants an agent to act on it. Missing or uncertain information must stay visible as uncertain.

## The long-term conversation

Records and the ongoing companion conversation are connected parts of one workspace. Selecting a note brings its original text into the conversation as a reference. It does not fabricate a message that looks as though the user sent it. Reopening a note resumes its discussion across edits. Each turn keeps the version and text layer it used. Edits and deletions never trigger automatic replies or new-note tasks.

AI replies remain visually and semantically separate from the user's original words. Replies should show their basis when interpreting past records. Tools, connected accounts and actions need explicit, understandable scope.

## Capture and reading

A successful capture normally needs a short save state. Under the owner's October 30 continuation, a new interactive note may also request a brief AI response through a visible preference. Save the original first and keep that response separate; do not turn capture into an automatic long interpretation. Imports never trigger historical responses. Errors and offline states must describe what has actually been saved and where.

The reading surface should remain calm and dense enough to browse real records: white backgrounds, restrained gray surfaces, dark text, subtle times and a shared date hierarchy. Gray surfaces can group attachments, references and inputs; original text can also run openly along the date hierarchy. Avoid category badges and rainbow tags competing with the content. This is the initial visual interpretation documented in `DESIGN.md`, rather than a new storage or behavior decision.

Desktop work should support wide screens, a keyboard, multimedia and cross-device continuation. It should not mechanically enlarge a phone layout. The phone conversation direction uses individual chat bubbles; record management remains compact and deliberate.

A character may appear in the companion profile and first-use guidance. The owner selected an anime-like folded-paper companion with large eyes. The character also supports conversation identity and brief state feedback in the prototypes; it stays outside the original-record reading flow. Character behavior should not add hunger meters, streak pressure or guilt about returning. Final production artwork remains open.

## Architecture questions to resolve

Before implementation, decide how originals, media, versions, provenance and Memory are represented; how offline capture and sync conflicts are recovered; which operations stay local; what leaves the device; how tool permissions work; and how a user exports or migrates their data.

The owner subsequently selected their Mac mini for a shared backend and database. The initial implementation deliberately uses Node, SQLite WAL and private original-file storage, recorded in `docs/adr/0001-shared-service-and-client-boundaries.md`. Public/multi-node infrastructure and an end-to-end encryption design remain separate decisions.

## Current implementation boundary

The default Web and SwiftUI entry points now use the real shared API. Email/password sessions, records, messages, originals, versions, scoped tokens, AI runs and transcription have actual implementations and named checks. The provided private flomo archive was imported into the owner-authorized test workspace, outside Git and without historical model dispatch. The application entry points no longer include the early synthetic workspaces. Existing originals and historical example labels remain intact. Actual Google/Apple linking and signed-out Web sign-in now preserve the same workspace. Physical native OAuth/device behavior, separate Apple private-relay acceptance and broader production recovery remain open gates. See `docs/delivery-2026-10-30.md`; `docs/migration.md` and `docs/verification.md` retain the earlier migration evidence.

Connections & Skills is the shared account destination for the tools, methods and reference links available to Agents. On Mac, Plugins in the sidebar opens that setup in the main window. An Agent’s Plugins shortcut opens the same page with that Agent selected. Workspace defaults apply only to Agents explicitly using them; Custom and conversation-only settings stay independent. Skills have inspectable immutable versions, instructions and text resources. Selecting a method does not grant a tool or its data. Mac-local abilities show their device and require that Mac's independently reviewed access. The owner can inspect actual calls, sources, approvals and outcomes instead of relying on an Agent's claim that setup was delivered. See [the implementation record](unified-capabilities-2026-11-13.md) for the current supported paths and verification boundaries.
