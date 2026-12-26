# Library Collections verification

The [feature guide](../library-collections.md) describes matching rules, templates and permissions. These checks used synthetic notes.

## Release evidence

- The service and Web release used the verified running package plus the Collections changes, without other local feature work. All 443 packaged files verified. The SHA-256 of the runtime manifest was `fbf3785fe7c9290564e0ae116e2d8ae74228b5772176b78b1b8d1008267cf195`. A verified database snapshot preceded activation. Public configuration advertised Collections, Words and Pages. The public Collections module, desktop asset list and service worker matched the candidate byte for byte.
- The installed Mac was 0.2.32 build 110 with CLI 0.3.2. The build used local working tree `f3f2ec81de07006b69c2baa4878910330cacb0ab` based on `0f808870c5f5bbaa5010bd745b3933cb01c94023`. Developer ID verification, 115 desktop asset checks and packaged resource checks passed. Accessibility inspection confirmed the new controls in the installed app.
- In a verified production test workspace, saving a synthetic note produced a father observation, an event and a planned film with the correct source. Editing that same note to mention only the completed film removed the old observation from results and replaced the film status. Trashing the test note removed the film from results. A standalone entry was also created, revised, read and removed.
- In an isolated Mac helper with a synthetic vault, both Chromium and WebKit saved through the Notes editor, loaded the three Library screens, restarted the helper and reloaded with Library service calls blocked. Both runs served all three first screens from disk while seven requests per run were blocked.
- With revalidation held, four warm transitions in the Web release candidate had content synchronously in the DOM. The first animation frame saw the expected items in 5, 6, 14 and 17 ms on Chromium and 7, 17, 21 and 21 ms on WebKit. These are samples from a small synthetic workspace, not end-to-end rendering or cold-start guarantees.

## Coverage and limitations

The focused Mac, Web and service run passed 93 tests. Eleven candidate tests passed. MCP operations ran over an in-memory transport with real service requests. Agent checks used a controlled runtime to exercise tool availability, mutation, access reduction and revocation. No external model was needed for these checks. No mobile, public CLI package or App Store release was performed.

`npm run check` passed. The full `npm test` run during implementation reported 2,477 passes, 51 skips and 12 failure records, including a failed parent and its child. The 21 client parity checks passed on rerun after the Library compatibility fix. The Spaces test now exercises the new path and the existing source browser and passed on both engines. The 4,515-event foreground sync check passed on rerun. Eight individual tests still failed on a separate run, covering HEIC previews (2), Chat search and citation controls (3), WebKit review (1) and inline edit drafts (2). The complete suite was not green.

## Category editor refinement

Mac 0.2.32 build 111 with CLI 0.3.2 supersedes build 110. It used working tree `50e6512f837f4dbb03a2017f7212fa02d2cfb7a1` based on `a26fb56f53a196eff028c7efb6cc1c26712b99ee`. The app signature and 115 desktop resources verified. The installed window showed the category name, three layout choices and optional settings. No test category was saved in the installed workspace.

The new Web manifest SHA-256 is `2ea168fac4fc661e91f76790d63dc9d5d96e2921eff278b1f9f71896c2fafdec`. Only the Collections module, Library stylesheet and service worker changed. All three public responses matched the package. The candidate passed 12 focused tests. Two WebKit checks covered the editor and source navigation. A test cleanup change releases the Words browser connection before waiting for the server to close. The full suite was not rerun for this design change.
