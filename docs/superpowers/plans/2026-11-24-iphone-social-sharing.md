# iPhone social sharing

Keep the existing share studio. Place a platform picker beside the primary action at the bottom. Open with the standard iOS image share action. The chosen platform is local to this preview. A separate menu holds copy and alternate page actions. All image actions export the current preview layout, preserving page order. Fit content adapts to 4:5 for the four destinations. Explicit format choices still take precedence.

1. Xiaohongshu defaults to saving the entire image set to Photos. The user selects the images from the publishing screen and can copy the selected words separately. A future direct handoff requires approved app credentials and device validation.
2. WeChat hands the card images to iOS sharing so the installed app can offer its supported destinations. Copy as Quote puts only the selected blocks on the clipboard, with speaker labels and per-line quote formatting. Paste into a WeChat chat or long-press an existing message in WeChat to attach its native quote.
3. Threads opens Meta's composer with selected short text when there are no included photos. Longer text or photo notes share a complete image set. The text action is explicit because the URL carries its content to Threads.
4. Jike defaults to copying short text and uses the same local save action for photo or long notes. Direct opening of its dynamic composer stays dependent on verified iOS support.
5. Verify routing, preservation of selected text, image type and page order. Run the native checks and simulator build through the shared queue. Treat third-party app receipt and posting as physical-device acceptance.

Platform references are [Apple activity views](https://developer.apple.com/design/human-interface-guidelines/activity-views), [Xiaohongshu iOS SDK](https://agora.xiaohongshu.com/doc/ios) and [Threads web intents](https://developers.facebook.com/documentation/threads/threads-web-intents).
