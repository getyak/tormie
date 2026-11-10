# Mac in-place editing and pinned capture

The owner requests double-click editing within the original note card, stable visual context, no separate edit page, removal of redundant headings/status above capture, and an always-reachable top capture while browsing. This supersedes the previous whole-pane capture scrolling behavior; full text and window-responsive width remain.

## Selected approach

Keep each card's timestamp, position, width, media and exact-version Agent work. Double-click ordinary note text or choose Edit to embed a native textarea matching the card typography. Single-click remains text selection; links, media and controls retain their own action. Provide visible Cancel/Save and native selection, undo, composition and Command-Return. Editing never invites an Agent. Existing immutable versions and expected-version APIs remain authoritative.

A retained per-card editor survives ordinary render, resize, search/navigation and background updates without losing undo/selection. Signed-in unsent edits reuse the existing canonical account-record-edit draft storage and value shape. Explicit cancel removes that draft; save clears only the submitted snapshot, retaining anything authored during submission. Switching accounts/generations redacts live editors and retires responses. Conflicts keep the user's text, show the current original locally and require an explicit new-version action; no automatic overwrite or rebase. Pending/local acknowledgements are described truthfully.

The capture dock stays above an independently scrolling saved-note list. Remove All notes/Saved notes/loaded-count headings. Search remains visible as a compact trailing control inside the dock. Ordinary drafts grow intrinsically; the capture viewport is bounded by available window height while its document stays natural-height. Use at most 60% of normal note-pane height while leaving at least 96px for reading; very short/Quick note windows prioritize reachable writing tools. No keystroke height animation. Retain sidebar resizing, footer and reading anchors.

## Alternatives

A separate edit modal loses the requested spatial context. An unrestricted sticky long draft can cover the entire note list and make editing unreachable. The chosen native card editor and independent capture viewport preserve context and original text without a new framework.

## Boundaries and proof

No auth, account binding, provider permission, automatic model request, shared service deployment or iOS distribution change. Synthetic-only fixtures. Verify both browser engines: double click/menu, ignore links/controls, native undo/IME, same-node preservation, cancel/save/double-save, failed/conflicting/late saves, durable edit restoration and owner retirement, scroll pinning, long capture, search, Quick note and 380×280. Inspect real synthetic screenshots and native window when tools allow. Preserve runtime, secure helper, data and canonical login when updating the local app.
