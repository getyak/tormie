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

Records and the ongoing companion conversation are connected parts of one workspace. Selecting a note brings its original text into the conversation as a reference. It does not fabricate a message that looks as though the user sent it. Reopening the same record version should return to its existing reference context.

AI replies remain visually and semantically separate from the user's original words. Replies should show their basis when interpreting past records. Tools, connected accounts and actions need explicit, understandable scope.

## Capture and reading

A successful capture normally needs a short save state. Do not automatically respond with a long interpretation. Errors and offline states must describe what has actually been saved and where.

The reading surface should remain calm and dense enough to browse real records: white backgrounds, restrained gray cards, dark text, subtle times and a shared date hierarchy. Avoid category badges and rainbow tags competing with the content.

Desktop work should support wide screens, a keyboard, multimedia and cross-device continuation. It should not mechanically enlarge a phone layout. The phone conversation direction uses individual chat bubbles; record management remains compact and deliberate.

A character may appear in the companion profile and first-use guidance. The final animal or object is undecided. Character behavior should not add hunger meters, streak pressure or guilt about returning.

## Architecture questions to resolve

Before implementation, decide how originals, media, versions, provenance and Memory are represented; how offline capture and sync conflicts are recovered; which operations stay local; what leaves the device; how tool permissions work; and how a user exports or migrates their data.

No storage, encryption, sync or deployment technology is selected by this document.

## Current implementation boundary

This repository has project documents and collaboration templates only. Earlier local concept work is reference material, not evidence of a deployed Tormie application. No real user records, credentials or account administration details have been imported.
