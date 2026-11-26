# Command-W in Tormie for Mac

This interaction design was approved on November 26, 2026.

Command-W should dismiss the surface the user is working in. From an active AI discussion, it returns to Notes. From the main workspace, it minimizes Tormie to the Dock so the user can pick up where they left off.

## Shortcut behavior

| Where the user is working | Command-W |
| --- | --- |
| In the visible right-hand AI discussion | Close the discussion using the same action as its close button. Return focus to the control that opened it, or to Notes if that control is gone. |
| In Notes or elsewhere in the main workspace | Minimize the main window to the Dock, including when the AI discussion is visible and focus is outside it. |
| In a separate original-note window | Close that window through AppKit and leave the main workspace available. |

Use keyboard focus and deliberate clicks to identify the active region, including clicks on AI reply text. A held key counts as one press. While the close action is saving a draft, the discussion owns the shortcut. If saving fails, keep the discussion visible and show the existing error.

Restoring Tormie from the Dock brings back the same window, including its page, reading position, and unsent text. The shortcut leaves accepted AI work running. Reopening a discussion returns to the same conversation and its draft. Command-Q is the app's explicit Quit command.

## Implementation direction

Register Command-W in the native Window menu. AppKit handles window selection and ordinary window closure. For the main window, ask the embedded workspace to handle the command when its visible AI discussion owns focus. Reuse the discussion's existing close action so draft handling and focus restoration follow the same path as the close button. Otherwise use native window minimization while the main window is still the active target.

The main window already supports minimization. Actually closing the last window invokes Tormie's quit policy and can stop its local helper. Using AppKit's app-wide Hide command would leave Tormie running and take every Tormie window off screen. Native minimization keeps this action scoped to one restorable window. [Mac shell](../../../apps/macos-prototype/TormieMac.swift), [Discussion layout](../../../apps/web/desktop-discussion.mjs), [AppKit window controls](https://developer.apple.com/documentation/appkit/nswindow).

## Acceptance

- Focus the AI composer, type a synthetic draft, then press Command-W. Only the pane closes, focus returns to Notes, and reopening the conversation restores the draft.
- Click reply text to select the AI pane and verify it closes. With the pane visible but focus in Notes, verify that the first press minimizes the main window.
- Hold Command-W with the AI pane active. Verify the pane closes and Notes stays visible until a separate press minimizes the window.
- Restore from the Dock with a draft, a scrolled note feed, and AI work in progress. Verify the same window and workspace state, and check that the AI work progresses or completes while minimized.
- Focus a separate original-note window and press Command-W. Verify only that window closes. Verify Command-Q quits the app.
