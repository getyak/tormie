# Capture defaults in Settings

The owner requests removing the persistent After saving picker from the Mac writing surface. Installed Tormie shows Save only at rest; source initializes an empty recipient and resets it after saving. Selection is currently draft-local, not a persistent preference.

Move this choice to discoverable Settings → Capture. Persist the default for the signed-in account on this device through the existing identity-scoped draft store, separately from note drafts. Keep Save only as the unset default: this change must not silently enable AI. Preserve explicit recipient choices and pending submissions in existing drafts. New captures after save use the chosen default. Configuration failure is visible and cannot be described as saved.

Use the existing shared desktop application and Settings. Keep original saving, brief replies, Mac receiving rules, unavailable Agent checks and media-only dispatch boundaries intact. Existing authored @Agent selection may override a default; do not add a new persistent per-note control or change More Tools layout. The option list distinguishes same-name Agents and retains an unavailable saved selection explicitly.

Verify the actual Mac entry with synthetic data, persistence/reopen, switching account, legacy draft recovery, save/retry, keyboard navigation, unavailable recipients and media-only saves. Screenshots retain only blank or synthetic content. Do not replace the installed app, change production data, deploy, or merge. A scoped PR and independent review are authorized; the coordinating parent owns merge order, including PR #181.
