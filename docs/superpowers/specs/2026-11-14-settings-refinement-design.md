# Quiet desktop settings refinement

Status: agent-selected implementation under the owner's request to deeply refine settings, using flomo as a simplicity reference. This is not a claim of deployment or a new account/privacy policy.

## Intent and references

The supplied screenshot exposes a dense privacy form: long disclosure paragraphs, default checkboxes, an unstyled deletion input and weak hierarchy. Make settings feel like a calm part of the writing product. A person should identify an action before reading its detailed explanation.

The [official flomo settings guide](https://help.flomoapp.com/membership/settings.html) and its [published settings example](https://resource.flomoapp.com/101/setting.png!webp) inform concise rows, aligned controls and grouping by task. This is a published reference, not a verified current live-account walkthrough. Retain Tormie's system type, paper/ink palette and restrained sage accent. No third-party branding or proprietary assets are copied.

## Approaches

1. Restyle the current form only: quick, but leaves disclosure and destructive operations mixed with ordinary controls.
2. Refine the existing shared settings view and its guarded controller: chosen by the agent. It improves hierarchy and recovery in both hosts while retaining current APIs, identity authority and resource packaging.
3. Replace settings with a new frontend stack: unnecessary duplication and migration risk; rejected.

## Structure and presentation

- One shared dialog, one persistent Close entrance, a compact category rail and one scrolling content pane. Target a 920px-wide, 700px-high maximum surface with safe viewport insets; small windows reflow the categories into a horizontally scrollable strip. Support 380×280 and 200% text size.
- System body type at 14px equivalent, section headings at 24px equivalent, labels at 14px and secondary copy at 13px. Use a 4/8/12/16/24/32 spacing scale, quiet separators and consistent 8px control radii. Primary actions use sage; ordinary buttons remain neutral. No decorative gradients, cards around every row, or invented preferences.
- Account leads with verified identity. Sign-in management, Connections & Skills and guide recovery follow in grouped rows. Sign out stays deliberate. Delete account becomes an explicit secondary entrance on Account, separate from processing permissions.
- General remains Mac-scoped where it exists. Security retains progressively opened password fields and actual configured sign-in methods. Devices retains real current/stale/unknown state and existing guarded revocation. Advanced retains inspectable technical identity, session and recovery entrances.
- Privacy uses two aligned accessible switches with visible provider names and short scope descriptions. Full service-provided disclosure and retention terms remain available under a labelled disclosure. Saving stays explicit; changing a permission never sends existing records or launches processing.
- Privacy changes remain visible after a network/5xx failure and across same-owner view renders. A successful, owner-validated response acknowledges them. A changed disclosure version or `privacy_disclosure_changed` 409 retires the pending choices, refreshes the disclosure and requires review. Short scope copy still names messages, conversation context, chosen images and Mac Agents' separate provider. Account retirement clears choices and all dialogs synchronously.
- Delete opens a nested native dialog with the complete consequence/retention explanation, a labelled DELETE input, Cancel focused by default and a disabled destructive button until the exact confirmation is entered. Escape cancels this step. No deletion request precedes deliberate submission; failure stays visible inside the confirmation and requires another deliberate attempt.

## Behavior and authority

Use the existing request ports, expected user/origin/generation checks and password clearing. Never store credentials, DELETE input or privacy choices in durable drafts. A retired result cannot update a replacement account or sign it out. Preserve the original service disclosure strings, including provider retention limits; the design must not imply zero retention or end-to-end encryption.

Keep all current destinations and feature guards. Connections & Skills remains its existing separate destination; this iteration refines its entrance, not another task's connector lifecycle. No server contract, account binding, permission default or new dependency is selected.

## Verification and iteration

1. Composition: synthetic Account, Privacy, Security, Devices and Advanced screenshots at desktop and narrow widths. Check hierarchy, alignment, overflow, disclosure readability and controls.
2. Interaction: explicit save, dirty/failed-save recovery, disclosure version change, delete cancellation/confirmation/failure, keyboard focus, Escape, account retirement and existing password/device regressions.
3. Host consistency: actual Web + actual Mac helper, matching the common Privacy content and outer settings geometry/styles at 1440 and 820 widths in Chromium/WebKit; Mac-only General/Sync rows remain explicit host differences. Native packaging/static resource graph checks preserve the native system-button gutter.

Update the live server's permission-error navigation hint to Settings > Privacy. Historical native documentation retains its own unchanged Privacy & account label until native SwiftUI changes separately.

Use synthetic records only. Required host checks and independent review must pass before merging the task PR. Deployment and installed-app distribution remain separate evidence stages.
