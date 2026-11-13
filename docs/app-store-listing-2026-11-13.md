# Tormie 1.0 App Store materials

Status: reviewable release copy, November 13, 2026. This document is not evidence of an App Store submission, approval, public release, service deployment or worldwide availability. The owner authorized a worldwide production release on the owner-managed Singapore server and subsequently chose a fresh production database. Legacy Mac accounts, originals and vaults remain separate and are not imported. The release operator must verify the final build and service before submitting these materials.

## Listing fields — English (U.S.)

| Field | Copy |
| --- | --- |
| App name | Tormie |
| Subtitle | Notes, voice, and reflection |
| Primary category | Productivity (proposed; confirm in App Store Connect) |
| Copyright | 2026 Xinwei Xiong |
| Privacy Policy URL | https://tormie.com/app-privacy/ |
| Support URL | https://tormie.com/support/ |
| Marketing URL | https://tormie.com/ |
| Public support contact | 3293172751nss@gmail.com |

The contact address is the existing Apple beta localization feedback address, confirmed by the release operator. It is not an invented domain mailbox. The developer is Xinwei Xiong; no company name is claimed.

### Promotional text

Save a thought in words, photos, or your own voice. Return to the original, follow its sources, and choose when AI helps you reflect.

### Keywords

journal,diary,memory,voice,memo,reflection,thoughts,personal,writing,transcript

### Description

Leave a thought while it is still yours. Come back when you have a little more room.

Tormie is a personal place for notes, voice recordings, photos, and the conversations they lead to. Capture a passing idea, keep something you want to remember, or return to an earlier note and pick up its thread.

KEEP THE ORIGINAL
Save words and media together. Your original recording stays available beside its transcript. Saved edits and AI interpretations remain separate from the source, so you can see what you wrote, what was recognized, and what came later.

FIND YOUR WAY BACK
Browse your notes, search for a phrase, or follow a tag. Open an earlier record when you want its full context. Deleted notes can be restored from Trash for seven days.

REFLECT WITH SOURCES
Choose a note as context for a conversation. Optional AI replies can point back to the exact records they use, so you can inspect the basis of a suggestion and correct a mistaken interpretation.

CHOOSE WHAT GETS PROCESSED
AI processing and cloud speech-to-text have separate permissions, both off until you enable them. Read the provider disclosure before deciding. Importing or browsing your notes does not start an AI review of your history.

TAKE A THOUGHT WITH YOU
An Apple Watch companion can capture an original voice recording and transfer it through your paired iPhone. Share selected words or images when you choose.

Tormie requires an account and an internet connection for synchronization and cloud features. Optional AI uses DeepSeek; optional speech recognition uses Doubao by Volcengine. Review their data-processing disclosures in Settings → Privacy & account. Availability of connected services depends on their configuration and connection. AI replies and transcripts can contain mistakes; inspect the original before relying on them.

Privacy: https://tormie.com/app-privacy/
Support: https://tormie.com/support/

### What’s New

Initial public release of Tormie: personal notes, original voice and media, source-linked conversations, and separate choices for AI and speech processing.

Use the What’s New copy only if App Store Connect requests this field for the release. “Public release” describes this version’s intended distribution after approval, not its current state.

## App Review notes — draft

Paste only after the production smoke check, final native acceptance and reviewer credentials are ready. Supply the reviewer email/password in App Store Connect’s private review-account fields, not in this repository. Use a dedicated synthetic review workspace, separate from the owner and assistant accounts. Do not require reviewers to access the private-preview network.

> Tormie is a personal note and voice-recording app with optional source-linked AI conversations. It does not provide a public feed or user-to-user chat. The production backend is https://api.tormie.com and must remain reachable throughout review.
>
> Sign in with the dedicated review account supplied in the private review fields, or create a new account using the available sign-in options. Review content is synthetic. No private owner archive is part of the review account.
>
> Suggested review:
> 1. Save a short text note. Open it again and inspect its original text.
> 2. Record a voice note. The original recording is retained independently of transcription.
> 3. Open Settings → Privacy & account. AI processing and voice transcription start off. Each shows its provider and data disclosure before permission can be enabled. Permission changes do not initiate a request.
> 4. If you choose to enable processing, request a reply or transcription. AI is provided through DeepSeek; cloud speech recognition through Doubao by Volcengine. A current-message image-analysis choice is separate from saving a photo.
> 5. Reference a saved note in a conversation and inspect source links in the reply. A reference is distinct from a message you send.
> 6. Delete a synthetic note, then open Trash and restore it within seven days.
> 7. Account deletion is available in Settings → Privacy & account → Delete account. It requires typing DELETE and removes the account’s active-service workspace and credentials. Processing must finish before deletion can proceed. An older Apple-linked account may require fresh Apple sign-in to revoke authorization first. Use a disposable account to test this irreversible operation.
>
> Microphone access is used for recordings; camera/photo/file access is used for attachments selected by the user. Location access is requested only for an explicit location insert. The Apple Watch companion is optional and transfers recordings through a paired iPhone. The iPhone app can be reviewed without a Watch.
>
> Original media is private to the account; content is not end-to-end encrypted. The app privacy policy describes Singapore hosting, optional third-party processing, and backup/legacy-archive deletion limits. Support and privacy contact: 3293172751nss@gmail.com. Developer: Xinwei Xiong.

Do not submit the claim that every review permission starts off on a previously consented review account. Reset or recreate the dedicated review account before final verification. Do not delete a shared reviewer account while review is in progress.

## Privacy-label working inventory

This is a source-based inventory, not a submitted questionnaire or legal determination. All retained workspace content is account-linked and used for app functionality. Do not select “Data Not Collected”: the shared service stores account data and originals. There is no advertising-tracking implementation identified in the reviewed app. The final answer must also include actual production providers and any collection by enabled connected services. Optional core functionality does not automatically qualify for Apple’s optional-disclosure exception.

| Candidate data type | Source behavior to check in the release | Draft treatment |
| --- | --- | --- |
| Email Address | Email sign-in and verified Apple/Google identity | Collected, linked, app functionality; no tracking |
| User ID | Owned records, messages, sessions, source references | Collected, linked, app functionality; no tracking |
| Photos or Videos | Deliberately selected attachments and originals | Collected, linked, app functionality; no tracking |
| Audio Data | Original recordings, cloud transcription and live captions when enabled | Collected, linked, app functionality; no tracking |
| Other User Content | Free-form notes, files, versions, transcripts, conversations, saved interpretations and tool results | Collected, linked, app functionality; no tracking |
| Precise Location | Explicit location insert can save coordinates/time/accuracy in an original | Declare if the production build retains this feature; linked, app functionality; no background tracking |
| Emails or Text Messages | Optional connected Gmail reads/drafts/sends can retain message content and send reviews | Declare if this capability is enabled in the production app/service; linked, app functionality |
| Customer Support | User-confirmed feedback and private support email | Review Apple’s optional-disclosure criteria against the final flow; do not silently omit persisted in-app feedback |
| Device ID / Other Usage Data | Session/platform/browser/recent activity metadata; stable Agent-host installation identity where enabled | Inspect final runtime collection; a session/device row ID is not automatically an advertising/device identifier |
| Diagnostics | OAuth diagnostics, service errors, infrastructure logs and any final enabled crash service | Inspect final log contents and retention; no analytics SDK was identified in this copy review |

Apple distinguishes arbitrary content typed into generic text/voice inputs from separately collected structured fields. The explicit location feature is structured collection and should not be hidden under Other User Content. Third-party processing and account linkage must be reflected consistently in the privacy manifest, questionnaire, in-app disclosure and public policy.

## Provider facts and limits

The reviewed source supports DeepSeek, optional image analysis on specifically selected attachments, Doubao flash ASR and Doubao live captions. Configuration support alone does not prove which provider credentials, model or optional tools are active on the new server. Release verification must confirm the production configuration without printing secrets.

For speech, `server/voice.mjs` uses `https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash` with resource `volc.bigasr.auc_turbo`; `server/voice-stream.mjs` uses `/api/v3/sauc/bigmodel_async`. The flash endpoint and resource match the official [Doubao flash recognition documentation](https://docs.volcengine.com/docs/doubao-voice/large-model-recording-file-lite-recognition-api?lang=zh).

The public [Volcengine AI platform terms](https://docs.volcengine.com/docs/6456/70590?lang=zh), retrieved November 13, 2026, say in §1.1 that they cover purchased or used AI open-platform services, in §3.3 that delivery can be by API, and in §4.3 that speech-service data may be used for service improvement and model optimization with protective processing and subsequent deletion. A short relevant excerpt is: “您授权火山引擎将用户数据用于‘语音技术’服务改进和模型优化用途。” The page did not expose a publication/effective date in the retrieved text. This identifies a possible applicable permission, not evidence that any Tormie recording was actually used to train a model. The existing legacy app-ID/token account’s accepted service order and any speech-specific agreement or settings remain unverified. The DPA sentence in §4.1(5) sits in the identity-verification subsection and must not be presented as an established speech-service override. Current [Doubao console guidance](https://docs.volcengine.com/docs/doubao-voice/console-guidance?lang=zh) says the relevant service agreements are accepted when activating a model; that is the account-specific evidence still needed.

[DeepSeek’s general privacy policy](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html), last updated February 10, 2026, expressly distinguishes downstream API applications from its own consumer services. It therefore cannot establish a no-training or zero-retention promise for Tormie’s provider account. Verify the applicable API agreement and account settings. The public Tormie policy makes no provider no-training or zero-retention claim.

## Release gates for these materials

- Confirm and deploy the default-off, versioned AI/voice permission controls and account deletion, including the exact native labels used above; verify real production requests obey consent. The copy describes the target 1.0 behavior and must not be published as if present in an older build.
- Confirm production service identity at `api.tormie.com`, Singapore hosting and the actually configured providers. Provider-account retention and model-improvement settings remain unverified in this copy review.
- Enforce the operator’s policy: production and migration rollback snapshots expire within 30 days; pre-existing private-preview Mac archives remain separate. Retain a minimal account-ID/deletion-time marker and reapply deletions before any restore goes live. A support request concerning archived copies needs actual operator handling; public text must not claim those archives were already purged.
- Confirm account-deletion treatment of Sign in with Apple authorization. Do not claim remote provider tokens or provider-held content were deleted unless implemented and verified.
- Resolve the privacy-label inventory against the final native manifest, provider settings, connected-tool configuration and infrastructure log retention. Submit the questionnaire separately in App Store Connect.
- Use only synthetic screenshots from the production candidate. Verify each claimed capture mode, citations, Trash, privacy settings and the optional Watch path in the final candidate. Source implementation is not physical-device evidence.
- Reach the two public static URLs over HTTPS without authentication. Keep the website form’s separate `/privacy/` explanation intact. The homepage can continue describing TestFlight until Apple approves and the release actually becomes available.
- Finish App Store Connect agreements, age-rating/content questions, regional distribution/compliance details, reviewer fields and screenshot uploads using verified facts. Worldwide selection does not override a provider’s contractual regional scope or Apple’s country-specific requirements.

## Basis and verification

Copy was grounded in `docs/product.md`, `docs/decisions.md`, `DESIGN.md`, `docs/api-v1.md`, `docs/operations.md`, the existing public website privacy policy, and the account/media/voice/device/feedback source. No private records were read, exported or added to these materials.

Apple references consulted November 13, 2026: [App Review Guidelines, privacy](https://developer.apple.com/app-store/review/guidelines/#privacy) (policy access, account deletion and explicit third-party AI permission) and [App privacy details](https://developer.apple.com/app-store/app-privacy-details/) (collection, account linkage, optional disclosure and data-type definitions). These references do not establish approval or legal compliance.

Local validation on November 13: website `npm test` passed 32/32; `npm run build` passed with the existing large-chunk warning. The built privacy/support documents and shared styles were copied intact. Relative page/style links and section anchors passed a local check. Browser screenshots were inspected at 390 × 844 for both new pages and 1280 × 900 for Support; the contact email and navigation fit at phone width. Screenshots remain outside Git. Store field lengths after the exact native-label update are listed below. Public deployment, Worker response-header acceptance, final native behavior and physical-device acceptance remain separate release-operator work.


Field validation: subtitle 28/30 characters; Promotional text: 133/170; Keywords: 79/100; Description: 1897/4000.
