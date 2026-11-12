# Tormie card discussions design review

A standalone, interactive proposal for the macOS workspace. The source application is not replaced. All notes, Memory, local-Agent examples and replies are synthetic. No login, microphone, filesystem picker, model or application API is accessed.

Read the [complete design](../../docs/superpowers/specs/2026-11-11-card-sessions-and-navigation-design.md) for ownership, navigation relocation, lazy conversation creation, context eligibility, migration and recovery rules.

## Open

From the repository root:

```sh
python3 -m http.server 45821 --bind 127.0.0.1
```

Open `http://127.0.0.1:45821/design/session-workspace/`. The preview imports the repository's existing desktop icon module. It requires no new packages or build step. State is stored only under its own `tormie-card-discussions-design-v1` browser-storage key; Reset clears that synthetic state.

## Explore

- Save an ordinary note or select Brief reply. Neither creates a conversation-list item.
- Discuss a card, leave an unsent draft, switch cards and return. The drafts stay independent.
- Send an explicit message to promote the card discussion into Conversations.
- Inspect Context, add/remove selected notes, inspect the original, open a full result reader and save its output as a separate note.
- Select two notes and Discuss together. Existing per-card discussions remain intact.
- Open Conversations for daily chat, archive/restore a discussion, or review failed feedback in Needs attention.
- Open Tormie for assistant configuration and the bottom Settings entrance for account/application settings. Tags are under Notes → Filter; the former Library and Agent roster are under assistant settings.
- Use the review environment's state picker for a failed reply, an edited source or a local discussion. It is outside the proposed product UI.

## Evidence boundary

Browser interaction checks exercise the synthetic design on Chromium and WebKit. They do not establish shared-service migration, real-provider quality, native AppKit/WKWebView behavior, account/device synchronization or distribution readiness. The implementation acceptance gates and the separation of those evidence types are in the design document.

UI differences from the existing prototype are deliberate: two persistent destinations, no global contact roster, no ordinary host-status row, source-bound discussions opened on demand, and low-frequency configuration moved out of the reading flow. Voice, media, account administration and tool installation retain their actual product behavior; this review does not simulate successful execution of those operations.
