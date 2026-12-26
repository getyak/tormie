# Tormie interface languages, second proposal

13 December 2026 · Product and engineering review of [the original proposal](2026-12-13-interface-i18n-design.md) and [its rollout plan](../plans/2026-12-13-interface-i18n.md) at `c38f3092`. Proposed for review. No release, implementation, account migration or change to [confirmed decisions](../../decisions.md) is implied.

## The interaction to get right

A person using English menus has a Japanese note about meeting Aya in Kyoto. They start a Chinese draft, open Settings and choose 简体中文. They can read the sync status in Chinese, return to the same draft, undo their last edit and find the same note. A previous answer in English still opens the exact Japanese source. Their next English question gets an English response under Automatic. A Chinese answer requires a separate instruction or reply preference.

A useful test of the design is to switch back. Apart from the preference and presentation, no record, query, task, permission, conversation or reference should have changed. Switching languages is a local action that works offline and never requires a model.

## Review findings

Keep the four language tags, independent reply preference, offline catalogs, structured errors, human review and per-client evidence in the first proposal. Change the following before building.

| Priority | Evidence and consequence | Proposed change |
| --- | --- | --- |
| Blocking | [General is conditional on the device adapter](../../../apps/web/account-settings-view.mjs#L18). [Browser desktop](../../../apps/web/browser-desktop-entry.mjs#L19) lacks the [Mac adapter](../../../apps/macos-prototype/web/shared-workspace-host.mjs#L110). Editing the placeholder alone leaves Web without an entry. The [Mac endpoint](../../../apps/macos-prototype/server.mjs#L901) rejects fields other than replyLanguage. | Give both hosts an independent local interface preference. Show General when it is available. Gate the reply row separately. Update section selection, deep links and keyboard entry together. |
| Blocking | [Web Ask AI](../../../apps/web/account-conversation.mjs#L2361) and [iPhone research](../../../apps/ios/LiveCore.swift#L445) build questions from the script of the query. In a source-level Web probe, 東京 became a Simplified Chinese question and カフェ an English question. Web may send that text immediately. The apps also disagree on questions without a question mark. | Treat a search term, an authored question and an instruction to research as separate inputs. Keep generated display copy out of message history and language inference. |
| Blocking | The first proposal permits a missing key to render as text. In [an approval](../../../apps/web/account-conversation.mjs#L1585), an opaque label can hide the difference between one-time and ongoing access. [Saving](../../../apps/web/workspace.mjs#L1700) already distinguishes an account receipt from a local queue failure. A generic error can erase that distinction. | Preserve the evidence and available actions, localize the status. Ship a small independent recovery vocabulary. Fail closed on ambiguous permission or destructive actions. |
| High | [Settings replaces its root](../../../apps/web/account-settings.mjs#L159). [Capture protects composition](../../../apps/web/desktop-capture.mjs#L1). [iPhone uses owner identity to retire secure fields](../../../apps/ios/AppSettings.swift#L11). A blanket remount could lose work. | Update only presentation bindings on stable views. Preserve active input and the ownership epoch. Delay unsafe updates until composition finishes. |
| High | The old plan starts with large files and leaves errors, native surfaces and retrieval until later. The [inventory](../../i18n-inventory-2026-12-13.md) counts candidates, including words no one sees. | Start with complete tasks, including their failure paths. Track readiness by client, language and user journey. Keep search-index expansion independent. |
| Medium | [Shared cards](../../../apps/web/desktop-view.mjs#L64) and [share output](../../../apps/web/share-core.mjs#L300) mix display dates with calendar arithmetic. Replacing every fixed locale mechanically risks changing day counts. | Split display formatting from date keys, time zones, protocol formats and calculations. Test near midnight and daylight-saving boundaries. |

## What people see

**First open.** Use the system's ordered languages. No new onboarding question. Provide a globe with the current language in its own script on sign-in and in Settings. The globe has a localized accessible name. No flags. On a signed-out screen an explicit change lasts for that sign-in flow. A returning account's verified local choice wins. For a new account with no choice, offer to keep a sign-in selection for that account on this device. Never write it into another account by inference.

**Settings.** On Mac and Web use Settings → General → Language, above shortcuts. On iPhone use a single Language row in “Your Tormie” with the current value, opening a native choice list. Keep the globe and the current language name visible at the Settings entry even if someone has selected an unfamiliar script. On Watch use the system language and a short local picker when the watch client is ready. Do not require opening a phone to recover.

| Control | Example value | Behavior |
| --- | --- | --- |
| 界面语言 | 跟随系统 · 简体中文 | Choose system, English, 简体中文, 繁體中文 or 日本語. Show only shipped choices. Persist the choice, including system. |
| Agent 回复语言 | 自动 | Show only on routes that can honor this preference. Preserve the existing Mac choices, including languages without a translated UI. Scope the explanation to the supported routes. |

Use native pickers, a check on the active option, original-script names with language metadata and the platform text size. Align labels and values on wide screens. Stack them before either value clips. No flag tiles, onboarding wizard, confirmation sheet, permanent language badge in Notes or repeated success toast. The sample draft and side-by-side preview are for design review only.

**Recovery.** Apply a deliberate change in place. Keep focus on the control. Offer one small action in the previous language, e.g. “Switch back to English”, until the user leaves this section or changes the selection again. Restore the previous preference, including system mode. Invalidate stale undo on account or relevant system change. If the local write fails, keep the previous selection and explain the failure in the previous language. A globe plus the current autonym remains the permanent escape route.

**A small translation test.** A local receipt exists and upload is queued. Give the reader the location and the next state without implying a server receipt.

| English | 简体中文 | 繁體中文 | 日本語 |
| --- | --- | --- | --- |
| Saved on this Mac. Waiting to sync. | 已存到这台 Mac，等待同步。 | 已儲存到這台 Mac，等候同步。 | この Mac に保存済み。同期を待っています。 |
| View original | 查看原文 | 查看原文 | 原文を見る |
| Allow once | 仅允许这一次 | 僅允許這一次 | 今回のみ許可 |

Examples are draft copy. Review in context with native readers, including different Traditional Chinese audiences. Maintain a glossary for Notes, original, transcript, interpretation, source version, permission and recovery verbs. Use one generic zh-Hant catalog initially. Allow region-specific terms later without duplicating every message.

## Language boundaries

| Owner | Changes when the interface switches | Stays fixed |
| --- | --- | --- |
| Product | Navigation, accessible names, relative times, status, approval scope, source action, standard tool state | IDs, permissions, operation parameters, receipts, active timers |
| Person or source | Surrounding controls and metadata labels | Original, edits, draft, names, tags, filenames, code, exact quotes and cited versions |
| Agent | Product-owned activity and error labels around a response | Historical and streaming answer text, tool payloads, admitted reply language and existing tasks |
| Speech | Recorder controls and actionable states | Audio, transcript, speech model behavior, consent and transcription preference |
| Search | Filter labels, empty state and result count | Query, selected scope, index, ranking, session and highlight spans |
| Export | Localized decorations in a newly opened preview | Original content, attribution, date facts and already exported files |

An interface switch must never translate private content or trigger a prompt, upload, transcript, sync retry, grant, edit or new conversation. Preserve source text even if it includes another language. Mark known original languages on text spans and use natural direction for unknown content. Do not infer language from the interface for typography, speech or search. Keep shared desktop card metrics, use system fonts and verify regional glyphs in mixed-script content. Reuse the same source for reading, search, editing and share output. Freeze the preview's locale through export so the saved image matches the preview. Share-template font coverage is a separate visual check.

### Reply language and Ask AI

Keep [the Mac preference](../../../apps/macos-prototype/web/preferences.mjs#L24) and [the existing behavior](../../macos-analysis-language-2026-11-10.md). A direct instruction wins, followed by the explicit reply preference on supported routes. Automatic follows the person's question, or the original note for automatic analysis. Freeze at admission. Settings alone never creates a run. Leave [caption language](../../decisions.md#2026-11-04--model-owned-caption-language) to the speech model.

For keyword research, display a localized action label next to the exact query. In a Japanese UI this might read “ノートを調べる” with the separate value “東京”. Do not manufacture first-person prose. Use the existing research action and scoped query. For the future service contract, distinguish a keyword action from an authored question by the entry action, carry the verbatim text and structured scope, and let the research instruction live in application context. Preserve the existing authorization, confirmation, and read-only boundaries. A typed follow-up stays verbatim. For ambiguous keyword-only input under Automatic, prefer the language of the latest authored question in that research thread, then the language of the relevant source material. With neither, keep the provider's default. Never use the label or a Han character as the deciding signal.

Audit [the current request body](../../../apps/ios/ServiceClient.swift#L1203), shared and remote Agent routes, history replay, idempotency and search-session reuse before changing the wire behavior. Introduce a capability only if the existing contract cannot represent the distinction. Keep old histories immutable. Until compatible service support exists, show any generated legacy question as an editable draft requiring explicit send on affected new clients. This changes one-tap behavior and needs its own product decision. Keep the present implementation untouched during the catalog migration. Test the same synthetic queries on both clients, including 東京, カフェ, 京都へ行くのはいつ, an English question without punctuation and a mixed-script tag.

## Runtime and delivery contract

### Resolve once per active context

Persist a typed choice locally under the service origin, verified account UUID and workspace identity where applicable. Keep demo and signed-out state separate. Use a stable identity for persistence and the current generation only to reject stale asynchronous work. Clear in-memory state on logout. Do not reveal the previous account's override on a shared login screen. Cross-device sync is out of scope. Never send a language preference through the Mac reply endpoint.

Resolve an available explicit choice first, then walk ordered system candidates, then use English. Normalize language tags, prefer an explicit Chinese script over region, map TW/HK/MO to Hant and CN/SG/MY or bare zh to Hans. Skip unsupported languages and scripts. Do not infer a country's timezone from a language. Keep an unavailable stored selection for a later compatible build and indicate the effective choice. Resolve from the set of complete catalogs installed in this client, excluding previews.

| Input | Available | Result |
| --- | --- | --- |
| System, fr-CA then ja-JP then en | All four | ja |
| System, zh-Hans-TW | All four | zh-Hans |
| System, zh-HK then en | en, zh-Hans | en, without silently changing script |
| Explicit zh-Hant, system en-SG | All four | zh-Hant, existing zone and clock preference |
| System, zh-SG changes to ja-JP | All four | ja, after any active composition |
| Explicit en, system changes to ja-JP | All four | en |

Keep interface language, regional formatting preferences, calendar/time zone and clock style separate internally. Language selects month names and grammar. Preserve the user's regional conventions where compatible. Numeric transport values, ISO strings and Gregorian day keys stay invariant. Avoid extra controls for these settings in v1.

Server-rendered review and sign-in pages use a request-scoped translator, explicit supported page choice or weighted Accept-Language, ignoring zero-weight entries. Keep private pages uncached. Do not put account preferences or credentials in redirect URLs. Website paths remain explicit and shareable, with language negotiation limited to the root. OS prompts, app names and extensions need their own bundle checks. Identify OS-owned language differences rather than promising an app override controls them.

### Switch without reconstructing the workspace

1. Resolve and validate the target bundle locally. Keep the previous view usable until it is ready. At launch use the active identity's choice before drawing account chrome. Only show neutral loading chrome while identity is uncertain.
2. Coalesce changes during marked text or IME composition. Defer until composition ends, including system changes and changes from another window. Recheck identity and the newest request. Discard stale work.
3. Commit an explicit preference locally and publish one versioned presentation snapshot to the current workspace's windows. A system change only updates the effective snapshot. Retain the prior snapshot for rollback. Do not queue a write to the shared service.
4. Patch labels, language attributes, accessibility names, menus, formatters and derived statuses in place. Keep the editor, selection, undo stack, pending attachments, scroll anchor and active run mounted. Preserve the identity of pending reviews and their actual arguments. Keep the current native view identity. Never key the entire SwiftUI root by language.
5. Refresh idle third-party controls from their bundled language packs at a safe boundary. If an editor requires recreation during an active edit, wait for that edit to close and disclose the delay. Test Vditor menus and native Mac menus separately. Announce the new state once to assistive technology.

### Share intent across platforms

Use a data-only source catalog with semantic identifiers, translator context, surface, typed arguments, plural variants, risk and source revision. Share a key only when meaning and scope match. Allow native-specific wording. A change in English meaning marks all affected translations for review. Compile a small supported message grammar into typed accessors and native resources. Reject unknown grammar, missing forms, unsafe rich text, mismatched parameters and stale generated output. Do not build a second general-purpose ICU parser. Keep untrusted text as escaped arguments. Use platform formatters with shared test vectors.

Example contract for a single semantic message, with sample forms abbreviated to two languages for review.

```json
{
  "id": "notes.search.results",
  "context": "Count above filtered results, never the library total",
  "args": { "count": "nonnegativeInteger" },
  "pluralBy": "count",
  "en": { "one": "{count} result", "other": "{count} results" },
  "zh-Hans": { "other": "{count} 条结果" }
}
```

Use browser modules bundled for offline Web and packaged Mac, with a local presentation store per host. Include shared assets in the desktop manifest and exercise the installed package away from the repository. Generate typed Swift accessors and native resources for Apple targets, including localized permission strings. Check Xcode and direct swiftc resource paths across app, widget, share and Watch targets. Use WinUI resources for static controls and typed bindings for dynamic text. Keep public web copy and legal review separate from the private app. Leave developer-only CLI, MCP identifiers and diagnostic logs unchanged.

### Errors, partial failure and release

Map structured evidence to a user state first, then render a message and permissible action. Never show raw provider text, technical keys or untrusted markup as recovery instructions. Preserve structured errors across adapters. An unknown error cannot override a known receipt.

| Evidence | User-facing meaning | Permitted next action |
| --- | --- | --- |
| Local receipt, upload pending | 已存到这台 Mac，等待同步。 | Continue editing or inspect sync |
| Account acknowledged, local queue cleanup failed | 已存到账号，待更新这台 Mac 的同步状态。 | Reconcile the existing operation using its original ID |
| No confirmed save | 尚未确认保存，请保留当前页面。 | Keep draft available and verify before retry |
| Approval scope unavailable or untranslated | 暂时无法确认授权范围。 | Cancel or return to review, never enable an unclear grant |

In development, fail loudly on missing messages. In a shipped build, reject a broken pack before activation, retain the last complete pack, or use the bundled complete English shell on cold start if no valid alternative exists. Provide an independently bundled target-language recovery message and language picker. For unexpected individual failures show safe, localized recovery text, log only non-content identifiers locally and block unclear consequential actions. Never silently mix English labels into another locale. A fallback event fails release acceptance even if recovery works.

## Suggested sequence and exit criteria

1. **Private prototype.** Build English and Simplified Chinese through one complete Web and Mac journey. Start signed out, sign in, create a draft, switch while offline, save locally, reconnect, verify the receipt, find the original, open an exact citation, review an approval and return to the same editor. Include unknown errors and denied storage. Exercise long Japanese and Traditional Chinese fixtures immediately. Keep unfinished choices behind an internal preview.
2. **Complete a client.** Finish all reachable product surfaces for a client-language pair, including settings, menus, empty states, help, accessibility, permissions, server handoffs, offline packages and exports. Review translations in context. Run browser widths 320/390/desktop, real packaged Mac and separate native tests. Start iPhone on the same fixtures once the contract is stable. Repeat for zh-Hant and ja, then the remaining clients. Publish a precise client-by-language support matrix.
3. **Independent work.** Measure kana, short terms and cross-script recall with ranked fixtures and rollback plans before any index migration. Gate localization on identical results for the same query across UI languages. A better matching algorithm has its own acceptance criteria. Website legal copy, store metadata and new reply-capable routes require separate evidence.

For each shipped pair require complete reviewed keys, zero unintended fallback, no new untriaged visible literals, readable large text and accessible names, real input-method tests, offline restart, logout and account isolation, old-version upgrade, and matching source IDs and action payloads before and after a switch. Exercise concurrent locales on server pages. Report browser, packaged app, simulator, device and provider evidence separately. A passing inventory or a prototype screenshot does not establish support.
