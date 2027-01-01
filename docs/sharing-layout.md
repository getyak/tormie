# Sharing a note, selection or excerpt

Web and Mac share a dialog. iOS uses its native sheet and renderer. The decision starts with what the recipient will read. The default is one legible image, ready to send or download. A text review is one action away. Nothing is sent by opening the dialog or switching modes.

## From the entry point to the recipient

| Entry | Card | Text |
| --- | --- | --- |
| Notes, including search and filtered lists | The selected note and its own image attachments. Edit text changes only the share draft. | Exact draft including Markdown. Reset uses the original. |
| Transcript | The existing derived label stays on the image. Editing the draft changes that label. | The selected words. No audio or automatic transcription. |
| Single message or selected conversation | Selected speakers and bodies in order, with continuation labels. | Selected speaker names and bodies. No quoted source snapshots, Memory or tool output. |
| Library | The chosen excerpt. No note totals or unrelated fields. | The same selected excerpt. |
| Photo without a caption | Image controls, with an optional draft caption. | Available once the draft has words. |
| Recording | Load a clip explicitly. A still includes the waveform. Video adds the selected original audio. | Only included words, including any explicitly chosen existing transcript. |
| Other media with neither words nor photos | An explanation points to the existing original-file route. | Unavailable. |

The card reads Markdown without fetching any destinations. The text review shows literal syntax, including link destinations, so the user can review what leaves the app. Text remains available during photo, font or PNG errors. Browsers with the required capabilities can share text with Web Share and copy the current PNG directly to the clipboard. A clipboard failure leaves Save image available. Mac uses text copy and the existing native PNG bridge. A reading link requires a separate text review and explicit creation.

## Reading the image

On iPhone, both WeChat and Any App pass one native image per selected page to the system sheet, in preview order. Keep the quote on its own copy action. The [share_plus iOS implementation](https://github.com/fluttercommunity/plus_plugins/blob/main/packages/share_plus/share_plus/ios/share_plus/Sources/share_plus/FPPSharePlusPlugin.m) also distinguishes image objects from file URLs. PDF, Markdown and video remain file exports. To check compatibility on a device, use synthetic single and multi-page cards in both routes, choose WeChat and cancel at the recipient picker. Opening the iOS sheet alone does not establish that WeChat accepted the images.

A short quotation can use Book and open space. A caption with photos can use Field notes. A longer illustrated note starts in Paper. The existing reader length classification drives this choice. Users can select any of the eight themes independently of the image arrangement.

- Balance two-line Chinese quotations and headings at measured grapheme boundaries. Prefer a natural punctuation break when it fits.
- In a note with a list, a short colon-ended lead directly before items sets a section. A separate short opening line can become the title. Leading quantities in bullets are emphasized. Keep these visual inferences out of conversation roles and the stored text.
- Auto uses the album layout for brief notes and full-width figures for long notes. An odd album opens with a single image. Pair compatible aspect ratios, center constrained images and keep their original order. The user can also choose a separate page for each image after the words. Every format fits complete images within the available page.
- Fit content keeps a continuous sheet up to the existing 12,000 px limit. Fixed ratios and longer documents continue on numbered pages. Fit card changes only preview scale. Reading width restores scroll position.

## Controls and recovery

Format, photo arrangement and included photos are visible together. Typography and Information are sibling disclosures with current values. Reset typography leaves the theme, draft, photos and metadata alone. A user can omit and restore a loaded photo without another download. Missing photos still require retry or explicit removal. Text, tags, location, attachments and account totals stay within the existing sharing and persistence boundaries.

The primary image action identifies system sharing or download. The current page and Save all are distinct. A late encode cannot replace a newer selection. Cancellation keeps the preview open. Closing, switching accounts or retiring the workspace ends that session.

## Choosing the reading experience

| Intent | First choice | Details available on demand |
| --- | --- | --- |
| Send a short entry | Continuous card | Edit the draft, select a theme or switch to exact text. |
| Share a long report | Smart pages | Start in portrait, keep a lead with its first line, review a grid and give dense figures a page each. A number-led list can supply a poster cover. |
| Tell a story | Booklet | Pick a line for the cover. Reorder or title chapters. Review the ending. Save a PDF of the proof pages. |
| Revisit an earlier moment | Then & now | Choose a second dated entry. Order by local calendar date. Stack, compare in columns when space permits or give each entry a page. Hiding dates also hides the interval. |
| Collect several moments | Collection | Add words from loaded notes, omit, reorder or sort them, then choose the output format. Additional entries contribute text and dates only. |
| Send a sound | Voice postcard | Choose a recording, load it, set up to 30 seconds and audition the clip. A voice-only entry can take a temporary photo. Save a still or encode the current proof page with the chosen audio if supported. |

Use Compose to select words, keep multiple excerpts, split a paragraph, move the break, change emphasis or nominate a cover line. The original stays intact. Inspect recipient size and crop before exporting. A saved appearance belongs to the current account and content type. Its fields are presentation choices only. The clip, words, photo choices and privacy decisions stay in the open session.

## What can leave the device

- A still and the PDF include rendered text and visible pictures. A waveform on paper is silent. A video contains original sound and may include private speech outside the displayed transcript.
- Text and Markdown retain literal destinations. Review the actual text first. Local privacy suggestions can miss names, addresses, or secrets. Anonymous mode suppresses identity and date fields. Manually inspect the remaining text, pictures and audio. Apple devices use Vision for an optional photo check. Web offers manual omission when local text detection is unavailable.
- Reading links require a signed-in session and an explicit review of the final text. Check the lifetime before creating. Anyone with the complete URL can read that snapshot. Changing or deleting a note leaves the snapshot unchanged. Revoke it separately. A previously copied text, file, or downloaded page cannot be recalled.
- A reading link opens a calm standalone page without the app shell. The browser decrypts the text from the URL fragment; the page adapts to light and dark color schemes, Chinese or Japanese text and narrow screens. Missing, expired, revoked and malformed links all return the same 404 HTML page, never service JSON. A missing or incorrect fragment explains how to reopen the complete link in the page itself. Static and in-page messages follow the recipient’s language (English, Simplified or Traditional Chinese, Japanese), while the decrypted note keeps its own detected language. Responses carry `no-store`, `no-referrer`, `noindex` and a nonce-based CSP.
- On Web and Mac, the same open dialog keeps one sealed payload and idempotency key for an unchanged snapshot until the service answers. Retrying after a lost response returns the existing link instead of creating a second one.
- An omission or replacement drops associated media and stale cover copies. Check undo, redo, masking, failed fonts, slow attachment loading and changing recorded clips with synthetic inputs. Never exercise the reader by publishing a private note.
