# Quiet Mac navigation

The owner requested a small set of useful controls while recording, a properly contained collapsed account entrance, and lighter window chrome. Conversation and Account Agent no longer occupy the main navigation list. Notes and Tags stay primary; More opens Conversation, Account Agent, Agents, Library, Activity, Trash, local host details and Settings through their existing actions.

The 60px rail shows up to three Agent shortcuts. Expanded navigation and the Agents destination retain all contacts. The rail footer shows one centered account avatar with a Settings tooltip. Account text and the local host row return when navigation expands. Higher-specificity shared styles previously overrode the collapsed text-hiding rule; the new Mac rules explicitly contain the complete footer.

More stays beside the collapsed rail without opening its hover preview. Keyboard arrows, Home/End and Escape operate the menu, and outside interaction dismisses it. Viewport bounds constrain its position and scrolling. Workspace changes retire the menu; navigation retains the mounted writing draft. The palette uses lighter neutral/sage surfaces while preserving visible focus and selected controls. Native titlebar controls align to the native traffic-light row; browser controls keep their existing centered row.

Synthetic visual and regression checks exercise expanded, collapsed, short and narrow windows, long account names, overflow, menu navigation, settings/host discoverability and retained writing. Evidence is kept outside Git under `~/.codex/outputs/tormie-quiet-rail-20261112/`. Provider actions, private-account data, service deployment and iOS distribution are outside this change.

## Executed verification and local delivery

`npm run check` passed. The focused Mac run passed 56 of 57 cases; the remaining WebKit hover/Escape case passed in the subsequent 18-case sidebar and More run. The four More cases, including window resizing, also passed separately in Chromium and WebKit. Existing assertions were updated for the three-shortcut rail, lighter focus color and unambiguous footer targets. Synthetic fixtures now allow 30 seconds for initial navigation while retaining their shorter interaction waits.

The real-service, synthetic-account Web/Mac acceptance was updated to enter secondary destinations through More. Its final isolated run passed all 11 checks, including exact originals, common conversations, account Agent settings/tasks, restart recovery, retained unsent text/files and account separation. No provider or private-service request occurred in that acceptance.

The broader `npm test` run finished with 960 passes, 16 failures and one skip. This included the old navigation-path expectations plus login/startup, waveform timeout, OAuth and recovery failures. The final isolated acceptance cleared the navigation-path failures; the full suite is not claimed green, and the remaining broader failures are not resolved by this presentation change.

The three affected assets were patched into the installed local Mac bundle with backups, preserving unrelated installed changes. Its application signature was renewed and verified. The running window was not restarted; the updated chrome appears on reopening. Rendered evidence is from the real client in browser/WebKit fixtures; AppKit traffic-light alignment was not separately captured in the running native window.
