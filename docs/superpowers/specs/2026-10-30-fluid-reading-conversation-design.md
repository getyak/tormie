# Fluid reading and conversation

Status: owner-requested implementation, not a claim of device acceptance.

## Intent and constraints

Improve rapid browsing of the full imported library, expansion/collapse, double-tap editing and a quieter human conversation. Keep all original text/media, immutable references, account isolation and explicit model dispatch. English product copy, SwiftUI/iOS 26 and existing Node service; no infrastructure or framework changes. Private flomo originals may be used only in local reconciliation/reading tests, never fixtures, screenshots, telemetry or automatic model requests.

## Approach and decisions

A broad custom scroll implementation would risk native recycling and gesture behavior; retain native List. Removing every transition would lose state feedback; instead keep the list viewport stable and scope small visual transitions to controls. Keep capture button identities and geometry alive, moving/fading side actions into the center rather than removing glass surfaces during a fast gesture. Hide the header visually without changing safe-area geometry. Keep image slots stable during text expansion; remove list-wide spring interpolation and avoid repeated full-original shaping during animated height changes.

Double tap opens a dedicated editor with complete text immediately. Single tap retains existing expansion. Menus and accessibility offer Edit too. Save uses the selected version as expected_version, cancel does not write, conflicts retain the draft, and the server retains previous versions.

A compact dark capsule centers Tormie above conversation, with transparent native glass side controls. Controls retain 44 pt targets and system accessibility behavior. The composer has a quiet bounded reference and a multiline input; assistant content has an open reading surface. Only user messages render full source cards; provenance remains stored. Assistant Markdown supports readable blocks and inline styles without loading remote images or active HTML. Ordinary prose stays ordinary prose.

The server owns a versioned English personality instruction based on the owner's supplied reference: attentive, curious, candid, non-sycophantic, language-matching, at most one useful question, no invented memories/diagnoses/actions, brief optional capture feedback, and actual capability/permission boundaries. Keep immutable source snapshots in model context; ask the model not to repeat their cards or original text unless requested.

## Verification

Pin meaningful regression checks before behavior changes. Native tests, Release simulator build, service/Web check/test, synthetic mixed-media/multilingual rapid-scroll and gesture acceptance; private full-library validation emits aggregate metrics only. Record before/after cadence and operation costs with scope, not a hardware FPS claim. Inspect normal/large text, keyboard, long Markdown, failed images, edit save/cancel/conflict, repeat references and Reduce Motion. Scores are a rubric with evidence and explicit unverified gates; no claimed >95/96 device result without actual measurements.
