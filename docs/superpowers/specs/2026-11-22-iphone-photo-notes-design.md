# iPhone photo notes

[GET-607](https://linear.app/getyak/issue/GET-607/make-iphone-photo-notes-easier-to-capture-read-and-share)

## Research and choices

- Apple's picker supports ordered multiple selection and grants access to the chosen items. Stage each original as it arrives so one unavailable iCloud item can be retried alongside the photos already attached. Save all selected originals under one record ID. [Apple Photos picker sample](https://developer.apple.com/documentation/photokit/selecting-photos-and-videos-in-ios)
- flomo keeps photos associated with the note and uses a grid for browsing. Apple Journal similarly groups related attachments. A fixed square for every image would keep the feed uniform and cut off screenshots and portraits. Use one adaptive image below the words for a single photo and a compact, expandable group for several. [flomo quick capture](https://help.flomoapp.com/basic/quick-input.html) [Apple Journal media](https://support.apple.com/en-euro/guide/iphone/iph492ee70a8/ios)
- A fixed social canvas gives predictable dimensions but can create excess space around portrait photos and reduce room for captions. Keep the default Fit Content canvas, with writing first, intact images below and size-aware rows. Preserve the optional fixed formats. Preview the same composition used for export, paginate overflow and share all pages by default for a multi-page photo note.
- UIKit delivers the screenshot notification after capture, with no screenshot image attached. A direct modal would interrupt iOS's own editor and could choose the wrong note in the feed. Show a dismissible suggestion that opens the same share preview when tapped. In the feed, let the person choose among visible notes. In the focused card or original view, use that note directly. [UIKit screenshot event](https://developer.apple.com/documentation/uikit/uiapplication/userdidtakescreenshotnotification) [iPhone screenshot and sharing flow](https://support.apple.com/en-us/102616)

## Behavior and verification

Writing uses the existing owner-bound local journal and Notes media API. The picker keeps selection order and allows the writer to add or remove photos before saving. Legacy single-original drafts, files and videos keep their recovery path. Share failures describe which content can be exported. An expired offer or a change of account, page or record clears the suggestion. Sharing always requires a tap on the share preview.

Exercise new multi-photo and legacy notes with synthetic fixtures. Cover offline save and reopen, original byte verification and ordering after sync, a failed upload followed by a retry, landscape and portrait images in the same card, a missing photo, and screenshot suggestions in the feed, card and original view. Validate layout and export independently of the screenshot event. Verify the App Store Connect group after release and report physical-device screenshot behavior separately.
