# Quiet, unified settings

Owner-requested continuation begun November 10, 2026; implemented, locally verified and installed November 11. See docs/quiet-settings-2026-11-10.md for evidence and limits. Implement within the current shared Web/Mac modules and the existing named worktree; preserve original data, account boundaries and native authentication.

## Direction and references

Use the existing system font, paper/ink/sage palette, compact rows and restrained whitespace. Linear's official preference/profile/security grouping informs information ownership; Raycast's official Settings documentation informs one entrypoint and keyboard access; Things' official scaling article informs coordinated text/control layout. These are design references, not endorsements or a feature-copying requirement.

The selected direction is a dedicated Settings surface with a category rail and one content pane. Retaining the current top workspace navigation plus a nested account card keeps the duplication the owner rejected. A permanently expanded preferences dashboard creates unnecessary density. The agent selects the category structure under the owner's ongoing delegated iteration.

## Structure

Shared sections: Account, Security, Advanced. Mac also supplies General through a concrete optional device-settings adapter. Account presents the verified identity, truthful sync summary when supplied by Mac, linked-method summary, compact getting-started recovery and a deliberate Sign out row. Security presents sign-in methods and an explicitly expanded password form; Advanced owns exact account ID, service origin, session expiry and guide diagnostics. Show only configured providers and retain same-verified-email linking boundaries. Do not invent a verified badge, unlimited session guarantee or new provider capabilities.

The host dialog displays Settings and one close button, suppressing unrelated workspace navigation only while Settings is open. A standalone account module still owns one close control. The Mac account footer opens Account; Command-Comma opens General in the same surface. General retains the existing Mac-scoped Agent reply-language preference and truthful English interface value. Synchronization and review actions use the existing owner-pinned APIs. No theme, server, database or authentication-policy change is introduced.

## Interaction and safety

Category navigation, progressive disclosure, focus return, keyboard dismissal and narrow layout must remain usable at 380×280 and at increased text size. Passwords live only in the submitted DOM/request, never UI state, drafts or logs, and clear on section switch/close/owner change. Identity/account responses remain verified and stale completions cannot repaint another workspace. Provider linking, explicit onboarding restart/skip, local unsent work and uncertain actions retain their existing authority and recovery behavior. Default settings view must not trigger writes or permission prompts.

## Delivery

Use synthetic content and temporary services for screenshots and native inspection. Do not change the real account password or sign-in methods. Run affected Chromium/WebKit cases, repository checks/tests and the complete Mac suite. Obtain one final fresh-context review, apply confirmed important findings in one regression-driven pass, then update the existing local Mac App while preserving runtime, secure helper and data. Update draft PR 57; do not merge, deploy or change paid CI.
