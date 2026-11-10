# Quiet, unified settings

The November 10 owner iteration replaces the shared Account form with a dedicated Settings surface. The actual Web and Mac clients reuse the same Account, Security and Advanced implementation; Mac supplies its existing device preferences through an owner-pinned adapter.

## Design references

[Linear preferences](https://linear.app/docs/account-preferences) and [profile](https://linear.app/docs/profile) inform separation between preferences, identity and security. [Raycast Settings](https://manual.raycast.com/settings) informs a consistent entrypoint and category navigation. [Things' coordinated text/control scaling](https://culturedcode.com/things/blog/2023/09/things-big-and-small/) informs responsive typography and control sizing. These are references for specific decisions, not copied product layouts or endorsements.

The chosen Tormie presentation uses the existing system font and paper/ink/sage palette. A compact category rail and one content pane replace the top workspace navigation plus nested bordered Account card. The shared dialog owns one close action; a standalone account module still provides its own close action. Default Account shows identity, actual sync status where available, sign-in summary, guide recovery and deliberate sign-out. It does not lead with service addresses, account UUIDs or a full password form.

## Behavior and boundaries

Mac's account footer opens Account; Command-Comma opens General in the same surface. General retains the existing Mac-scoped reply-language preference, clearly labels that scope and shows the current English interface value. Language save failure restores the last acknowledged value. Local sync/review operations use the existing APIs and owner/epoch headers; background sync updates only status/review nodes, preserving form focus and unrelated writing.

Security progressively opens the password form and shows only configured sign-in methods. The current same-verified-email linking policy is preserved. Password values remain solely in the submitted DOM/request and are explicitly cleared before their nodes are replaced, on close and on owner retirement. Neither settings state nor draft storage receives credentials. Pending close/sign-out and late Mac logout acknowledgements cannot target or restore a replacement workspace.

Advanced owns the exact service/account/session details and guide diagnostics. Session duration remains service-owned; no permanent-login or verification state is invented. Web's existing device outbox, uploaded-original recovery, instruction import, connections, diagnostics, feedback and character gallery remain accessible through Advanced → Data and recovery. That route opens a focused data/support surface after closing Settings, without another account/password form. Existing older-service account entrypoints remain supported.

Category navigation and progressive forms work in 380×280 windows and at increased text size. Closing returns focus to the current matching opener, including after same-owner background reconstruction; a replacement owner cannot receive an old opener's delayed focus.

## Verification

The combined shared account/host and actual Mac entrypoint run passed 42/42. An independent existing-account/host WebKit repeat passed 23/23. The complete Mac suite passed 342/342 before final review. Actual-entrypoint temporary-service integration covers canonical UUIDs, exact note versions/original media, conversations, Agent setup/tasks, shared image cards, aged session renewal, helper restart and distinct-account redaction. Its updated Settings journey inspects technical identity in Advanced and closes the dedicated surface before choosing another workspace module.

Synthetic screenshots cover Account, General, Security, the explicit empty password form, 390×700 and 380×280. Real AppKit/WKWebView acceptance verified Command-Comma, General/Account/Security navigation, deliberate empty password expansion and Escape back to the unchanged source workspace. No real password or provider method was changed. The temporary native service and its isolated Keychain session were cleaned up.

This iteration changes client presentation and guarded routing. It does not deploy a service, change session policy, alter paid CI or publish an iOS/App Store release. Shared Web source and installed local Mac delivery are distinct evidence stages.
