import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

extension View {
  func chatComposerSurface() -> some View {
    padding(.horizontal, 3).padding(.vertical, 2)
      .background(chatInputSurface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
  }

}

// A vertical SwiftUI TextField inserts a newline even when the keyboard
// displays Send. Handle Return as an input event, never by trimming a draft.
private final class ChatTextView: UITextView {
  var submit: (() -> Void)?
  private var pasting = false
  override func paste(_ sender: Any?) {
    pasting = true
    defer { pasting = false }
    super.paste(sender)
  }
  override func insertText(_ text: String) {
    if !pasting, text == "\n" || text == "\r" {
      if markedTextRange == nil { submit?() }
      else { super.insertText(text) }
    } else { super.insertText(text) }
  }
  override var keyCommands: [UIKeyCommand]? {
    let line = UIKeyCommand(input: "\r", modifierFlags: .shift, action: #selector(newLine))
    let send = UIKeyCommand(input: "\r", modifierFlags: .command, action: #selector(sendDraft))
    // Resolve modified Return before UITextView's default hardware shortcuts.
    // An active input method keeps control of all composition keystrokes.
    line.wantsPriorityOverSystemBehavior = markedTextRange == nil
    send.wantsPriorityOverSystemBehavior = markedTextRange == nil
    return [line, send]
  }
  @objc func newLine() {
    guard isEditable, markedTextRange == nil, selectedTextRange != nil else { return }
    // Use the text view's regular edit transaction. A bare replace can
    // leave SwiftUI holding the preceding value until the next keystroke.
    // Calling super also avoids treating this explicit line break as Send.
    super.insertText("\n")
    scrollRangeToVisible(selectedRange)
  }
  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    // Some keyboard layouts deliver modified Return as a press instead of
    // dispatching the menu command. Consume just that press, once.
    guard markedTextRange == nil, let line = presses.first(where: { press in
      guard let key = press.key else { return false }
      let modifiers = key.modifierFlags.intersection([.shift, .control, .alternate, .command])
      return modifiers == .shift && (key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter)
    }) else {
      super.pressesBegan(presses, with: event)
      return
    }
    newLine()
    let remaining = presses.subtracting([line])
    if !remaining.isEmpty { super.pressesBegan(remaining, with: event) }
  }
  @objc private func sendDraft() { if markedTextRange == nil { submit?() } }
}

private struct ChatDraftField: UIViewRepresentable {
  @Binding var bodyText: String
  @Binding var focused: Bool
  let state: ChatEmojiInputState
  let label: String
  let fieldID: String
  let lines: Int
  @Environment(\.interfaceLanguage) private var language
  let send: () -> Void

  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> ChatTextView {
    let view = ChatTextView()
    view.backgroundColor = .clear
    view.textContainer.lineFragmentPadding = 0
    view.textContainerInset = .init(top: 11, left: 4, bottom: 11, right: 4)
    view.textColor = UIColor(liveInk)
    view.tintColor = UIColor(liveGreen)
    view.font = .tormieProse(.callout, traits: view.traitCollection)
    view.registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (field: ChatTextView, _: UITraitCollection) in
      field.font = .tormieProse(.callout, traits: field.traitCollection)
    }
    view.adjustsFontForContentSizeCategory = true
    view.returnKeyType = .send
    view.autocapitalizationType = .sentences
    view.delegate = context.coordinator
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    state.input = view
    return view
  }
  func sizeThatFits(_ proposal: ProposedViewSize, uiView: ChatTextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width > 0, let font = uiView.font else { return nil }
    let height = uiView.sizeThatFits(.init(width: width, height: .greatestFiniteMagnitude)).height
    return .init(width: width, height: max(44, min(height, ceil(font.lineHeight * CGFloat(lines)) + 24)))
  }
  func updateUIView(_ view: ChatTextView, context: Context) {
    let coordinator = context.coordinator
    coordinator.field = self
    view.accessibilityIdentifier = fieldID
    view.accessibilityLabel = label
    view.isEditable = context.environment.isEnabled
    view.submit = { [weak coordinator, weak view] in
      guard let field = coordinator?.field, let view, view.isFirstResponder, view.markedTextRange == nil,
        view.text.utf8.elementsEqual(field.bodyText.utf8) else { return }
      field.send()
    }
    if view.markedTextRange == nil {
      if !view.text.utf8.elementsEqual(bodyText.utf8) {
        view.text = bodyText
        view.selectedRange = NSRange(location: bodyText.utf16.count, length: 0)
      }
      if let range = state.pendingSelection {
        state.pendingSelection = nil
        if ChatEmojiAnchor.range(range, in: bodyText) != nil { view.selectedRange = range }
      }
    }
    if focused != view.isFirstResponder {
      if focused { view.becomeFirstResponder() } else { view.resignFirstResponder() }
    }
  }
  final class Coordinator: NSObject, UITextViewDelegate {
    var field: ChatDraftField
    init(_ field: ChatDraftField) { self.field = field }
    func textView(_ textView: UITextView, editMenuForTextIn range: NSRange,
      suggestedActions: [UIMenuElement]) -> UIMenu? {
      guard let view = textView as? ChatTextView, view.markedTextRange == nil, range.length == 0 else { return nil }
      let newline = UIAction(title: field.language.text(.iosNewLine), image: UIImage(systemName: "return")) { [weak view] _ in
        view?.newLine()
      }
      // Keep Select and Select All in the system's first group even at the
      // largest text sizes. A new line is an additional editing action.
      return UIMenu(children: suggestedActions + [newline])
    }
    func textViewDidBeginEditing(_ textView: UITextView) {
      if !field.focused { field.focused = true }
    }
    func textViewDidEndEditing(_ textView: UITextView) {
      if field.focused { field.focused = false }
    }
    func textViewDidChange(_ textView: UITextView) {
      field.bodyText = textView.text
      textView.invalidateIntrinsicContentSize()
      field.state.inspect(body: field.bodyText)
    }
    func textViewDidChangeSelection(_ textView: UITextView) {
      guard field.state.tracksDiagnostics else { return }
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.field.state.inspect(body: self.field.bodyText)
      }
    }
  }
}

struct LiveMessageComposer: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @Bindable var chatVoice: ChatVoiceController
  @Bindable var setupAssistant: SetupAssistantModel
  @Binding var callAfterSwitch: UUID?
  var isActive = true
  var maximumVoiceHeight: CGFloat = 420
  var resignToken = 0
  var onBeginEditing: () -> Void
  var openRecorder: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var source: SourcePresentation?
  private enum AttachmentDestination { case photos, files, text, voice, savedVoice, messageOnly(String) }
  @State private var attachmentDestination: AttachmentDestination?
  @State private var attachments = false
  @State private var pickerConversationKey: String?
  @State private var photos = false
  @State private var files = false
  @State private var voice = false
  @State private var calling = false
  @State private var switchForCall = false
  @State private var editor = false
  @State private var originalInfo = false
  @State private var picked: [PhotosPickerItem] = []
  @State private var pickerOwner: WorkspaceIdentity?
  @State private var importing = false
  @State private var importTask: Task<Void, Never>?
  @State private var emoji: ChatEmojiPresentation?
  @State private var emojiRestore: ChatEmojiContext?
  @State private var emojiInput = ChatEmojiInputState()
  @Namespace private var sourceZoom
  @State private var focused = false
  private var canAttach: Bool { store.canAttachChatMedia }
  private var canSendMessageOnly: Bool { isActive && !busy && !chatVoice.active && store.canSendMessageOnly }
  private var conversationBusy: Bool { importing || chatVoice.active || chatVoice.finishing || attachments || photos || files || voice || calling || editor || emoji != nil || source != nil }
  private var busy: Bool { importing || store.preparingChatMedia || store.savingMessage || chatVoice.finishing }
  private var primary: ChatComposerPrimary {
    chatVoice.active ? .voice : ChatComposerPrimary.resolve(text: store.messageDraft,
      hasReference: store.reference != nil, hasMedia: !store.chatMedia.isEmpty, canRecord: store.canRecordChatVoice)
  }
  private var composerContent: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let quote = ChatReplyText.split(store.messageDraft) {
        HStack(alignment: .top, spacing: 8) {
          ChatReplyPreview(quote: quote.quote, caption: language.text(.iosChatReplying).replacingOccurrences(of: "{name}", with: quote.author))
          Button { store.messageDraft = quote.body } label: { icon("xmark", size: 44) }
            .buttonStyle(.plain).accessibilityLabel(language.text(.iosChatRemoveReplyQuote))
            .accessibilityIdentifier("chat-remove-quote")
        }.padding(10).background(liveSurface, in: RoundedRectangle(cornerRadius: 16))
      }
      referenceTray
      if store.canIncludeTodayWithReference {
        Toggle(language.text(.iosReferenceToday), isOn: $store.includeTodayWithReference)
          .font(.footnote).padding(.horizontal, 8)
          .accessibilityIdentifier("chat-reference-today")
      }

      mediaTray

      if !store.conversationWaitingForReply, let reason = store.conversationSendDisabledReason {
        Text(language.workspaceMessageText(reason)).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("conversation-agent-send-unavailable")
      } else if store.savesPersonalChatWithoutReplies, !setupAssistant.active,
        !store.messages.isEmpty || !store.messageDraft.isEmpty || !store.references.isEmpty ||
          !store.chatMedia.isEmpty || store.onboarding.isActive || !store.conversationPendingMessages.isEmpty {
        Button { store.requestedPersonalReplies = true } label: {
          HStack(spacing: 6) {
            Text(language.text(.iosChatStorageShort))
            Image(systemName: "chevron.right").imageScale(.small)
          }.font(.footnote).foregroundStyle(liveGreen)
            .frame(maxWidth: .infinity, minHeight: 44).multilineTextAlignment(.center).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityHint(language.text(.iosSetupReplies))
          .accessibilityIdentifier("conversation-save-only")
      }

      if store.messageDraft.utf8.count > 256_000 {
        Text(language.text(.iosChatDraftTooLong)).font(.footnote).foregroundStyle(.red)
      }
      if busy, importing || store.preparingChatMedia {
        HStack(spacing: 8) { ProgressView().controlSize(.small); Text(language.text(.iosChatPreparingOriginal)).font(.footnote).foregroundStyle(.secondary) }
      }
      if let error = store.composerError {
        Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("chat-draft-error")
      }
      if let error = chatVoice.capture.error {
        Text(error).font(.footnote).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
      }
      if let notice = chatVoice.notice {
        Text(notice).font(.footnote).foregroundStyle(liveInk.opacity(0.65)).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("chat-voice-notice")
      }
      inputBar
      if ProcessInfo.processInfo.environment["TORMIE_QA_RUN"] != nil {
        Text(emojiInput.metadata).font(.system(size: 1)).foregroundStyle(.clear).frame(height: 1)
          .accessibilityIdentifier("chat-input-state").accessibilityValue(Text(emojiInput.diagnosticTextState))
          .allowsHitTesting(false)
      }

    }.padding(.horizontal, 10)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: store.reference?.contextKey)
      .animation(reduceMotion ? nil : .smooth(duration: 0.24, extraBounce: 0), value: attachments)
  }
  private var composerLifecycle: some View {
    composerContent
      .disabled(store.openingConversationDraft)
      .task(id: store.conversationPresentationKey) { await store.prepareChatDraft() }
      .task(id: store.voiceCaptionContextKey + store.conversationPresentationKey) { chatVoice.bind(store) }
      .onChange(of: Data(store.messageDraft.utf8)) { _, _ in
        store.scheduleChatDraftSave()
      }
      .onChange(of: emoji != nil ? store.chatEmojiContext : nil) { _, current in
        if let emoji, current != emoji.context { invalidateEmoji() }
      }
      .onChange(of: store.reference) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.chatMedia) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.analyzeChatImages) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.replySelectionRevision) { _, _ in attachments = false; if !chatVoice.active { focused = true } }
      .onChange(of: focused) { _, active in
        if active && isActive { onBeginEditing() }
      }
      .onChange(of: resignToken) { _, _ in focused = false }
      .onChange(of: isActive) { _, active in
        if active {
          chatVoice.bind(store)
        } else {
          focused = false
          chatVoice.interrupt()
          invalidateEmoji()
        }
      }
      .onChange(of: chatVoice.capture.recording) { old, recording in
        if old, !recording, !chatVoice.finishing { chatVoice.interrupt() }
      }
      .onAppear { store.conversationComposerBusy = conversationBusy }
      .onChange(of: conversationBusy) { _, busy in store.conversationComposerBusy = busy }
      .onDisappear { importTask?.cancel(); chatVoice.interrupt(); invalidateEmoji(); store.conversationComposerBusy = false; store.scheduleChatDraftSave(immediate: true) }
      .onChange(of: store.identity) { _, _ in retireComposerPresentation() }
      .onChange(of: store.conversationPresentationKey) { _, _ in retireComposerPresentation() }
  }
  var body: some View {
    Group {
      if setupAssistant.isCurrent(store.setupAssistantContext){SetupAssistantComposer(store:store,model:setupAssistant)}
      else{composerLifecycle}
    }
      .sheet(item: $emoji, onDismiss: restoreEmojiFocus) { presentation in
        ChatEmojiPalette(insert: { insertEmoji($0, presentationID: presentation.id) },
          done: { if emoji?.id == presentation.id { emoji = nil } }, reduceMotion: reduceMotion)
          .environment(\.dynamicTypeSize, typeSize)
      }
      .sheet(isPresented: $attachments, onDismiss: dismissAttachmentPanel) { attachmentPanel }
      .photosPicker(isPresented: $photos, selection: $picked, maxSelectionCount: max(1, 4 - store.chatMedia.count), matching: .images, preferredItemEncoding: .current)
      .onChange(of: picked) { _, items in importPhotos(items) }
      .fileImporter(isPresented: $files, allowedContentTypes: [.image, .audio, .pdf, .plainText], allowsMultipleSelection: true, onCompletion: importFiles)
      .alert(language.text(.iosChatAttachedOriginals), isPresented: $originalInfo) { Button(language.text(.iosAlertOk), role: .cancel) {} } message: {
        Text(language.text(.iosChatAttachedOriginalsDetail))
      }
      .task(id: store.connectionOwnerEpoch) { await store.refreshCallAvailability() }
      .onChange(of: callAfterSwitch, initial: true) { _, epoch in
        guard let epoch else { return }
        callAfterSwitch = nil
        guard epoch == store.connectionOwnerEpoch, isActive, !conversationBusy, !busy,
              !store.conversationWaitingForReply, store.selectedConversationAgentID == "tormie",
              store.showsCallEntry else { return }
        focused = false
        calling = true
      }
      .sheet(isPresented: $calling, onDismiss: {
        guard switchForCall else { return }
        switchForCall = false
        guard let epoch = store.connectionOwnerEpoch else { return }
        Task { @MainActor in
          guard epoch == store.connectionOwnerEpoch, isActive, !conversationBusy else { return }
          store.conversationComposerBusy = false
          guard await store.selectConversationAgent("tormie"), epoch == store.connectionOwnerEpoch else { return }
          callAfterSwitch = epoch
        }
      }) {
        VoiceCallEntry(store: store) {
          switchForCall = true
          calling = false
        }
      }
      .sheet(isPresented: $voice) { ChatVoiceSheet(store: store, voice: chatVoice) }
      .sheet(isPresented: $editor) { ChatFullDraftEditor(store: store) }
      .sheet(item: $source) { selected in
        LiveSourceSheet(store: store, source: selected.reference,
          referencedAssets: store.referenceAssets(for: selected.reference), presentedFromChat: true,
          noteEditEpoch: selected.noteEditEpoch)
      }
  }
  private func dismissAttachmentPanel() {
    let destination = attachmentDestination; attachmentDestination = nil
    guard pickerOwner == store.identity, pickerConversationKey == store.conversationPresentationKey else { return }
    switch destination {
    case .photos: photos = true
    case .files: files = true
    case .text: focused = true
    case .voice: openRecorder()
    case .savedVoice: voice = true
    case .messageOnly(let text):
      let owner = pickerOwner, context = pickerConversationKey
      Task {
        guard owner == store.identity, context == store.conversationPresentationKey,
          canSendMessageOnly, store.messageDraft.utf8.elementsEqual(text.utf8) else { return }
        await store.sendMessage(messageOnly: true)
      }
    case nil: break
    }
  }
  private var attachmentPanel: some View {
    NativeAttachmentPanel(title: language.text(canSendMessageOnly ? .iosMessageActions : .iosAddToMessage), textTitle: language.text(.iosAttachMessage),
      disabled: busy || store.chatMedia.count >= ChatMediaStore.maximumItems,
      photos: { attachmentDestination = .photos; attachments = false },
      files: { attachmentDestination = .files; attachments = false },
      text: { attachmentDestination = .text; attachments = false },
      selectRecent: stageRecentImage, onPreparing: { importing = $0 }, requestsPhotoAccessOnOpen: !canSendMessageOnly,
      voice: canAttach ? { attachmentDestination = .voice; attachments = false } : nil,
      savedRecording: hasSavedRecordings ? {
        attachmentDestination = .savedVoice; attachments = false
      } : nil, contextLabel: setupAssistant.active ? nil : store.conversationContextLabel,
      showsAttachments: canAttach, sendMessageOnly: canSendMessageOnly ? {
        attachmentDestination = .messageOnly(store.messageDraft)
        attachments = false
      } : nil, canvas: conversationCanvas)
  }
  private func stageRecentImage(_ url: URL, _ mime: String) async {
    let owner = pickerOwner, context = pickerConversationKey
    guard owner == store.identity, context == store.conversationPresentationKey else { return }
    if await store.stageChatMedia(url, mime: mime), owner == store.identity, context == store.conversationPresentationKey { attachments = false }
  }
  @ViewBuilder private var referenceTray: some View {
    let references = store.references
    if references.count > 1 {
      // The draft can hold twenty sources. Only scroll their previews so that
      // editing, Send and the conversation stay reachable as the list grows.
      VStack(alignment: .leading, spacing: 4) {
        Text(language.text(.iosReferenceCount).replacingOccurrences(of: "{count}", with: String(references.count)))
          .font(.caption.weight(.medium))
          .foregroundStyle(.secondary).padding(.horizontal, 8)
        ScrollView {
          LazyVStack(spacing: 6) {
            ForEach(references, id: \.citationKey) { reference in
              referenceCard(reference)
            }
          }
        }.frame(maxHeight: typeSize.isAccessibilitySize ? 168 : 132)
          .defaultScrollAnchor(.bottom).scrollDismissesKeyboard(.never)
          .accessibilityIdentifier("chat-draft-references")
      }
    } else if let reference = references.first {
      referenceCard(reference)
    }
  }
  private func referenceCard(_ reference: SourceReference) -> some View {
    let resolved = store.confirmedReference(reference) ?? reference
    let action = resolved.localOperation == nil
      ? language.text(store.noteEditTarget?.matches(reference) == true ? .iosReferenceEdit : .iosReferenceOpen)
        .replacingOccurrences(of: "{version}", with: String(resolved.version))
      : language.text(.iosReferenceLocalDraft)
    let available = store.canQueueQuote(reference)
    let assets = available ? store.referenceAssets(for: resolved) : []
    let preview = !available ? language.text(.iosSearchNoteUnavailable)
      : resolved.isRecordingWithoutWords(assets) ? language.text(.iosReferenceRecordingNeedsWords)
      : reference.quote.isEmpty ? (assets.first?.filename ?? language.text(.chatOriginalAttachment))
      : String(reference.quote.prefix(100))
    return HStack(alignment: .center, spacing: 4) {
      Button {
        stopForPresentation()
        source = SourcePresentation(reference: resolved, originID: "draft:" + reference.citationKey,
          noteEditEpoch: store.connectionOwnerEpoch)
      } label: {
        ReferencePreviewContent(store: store, reference: resolved, draft: true, compact: true,
          noteUpdate: store.noteEditTarget?.matches(reference) == true)
      }
      .buttonStyle(.plain)
      .matchedTransitionSource(id: "draft:" + reference.citationKey, in: sourceZoom)
      .disabled(!available)
      .accessibilityLabel(available ? action : language.text(.iosSearchNoteUnavailable))
      .accessibilityValue(preview)
      Button { store.removeReference(reference) } label: { icon("xmark", size: 44) }
        .buttonStyle(.plain).accessibilityLabel(language.text(.iosReferenceRemove))
        .accessibilityValue(preview)
    }.padding(.leading, 12).padding(.trailing, 4).padding(.vertical, 8)
      .background(liveSurface, in: RoundedRectangle(cornerRadius: 14))
  }
  @ViewBuilder private var mediaTray: some View {
    if !store.chatMedia.isEmpty {
      ChatDraftMediaTray(store: store)

    }
  }
  private var inputBar: some View {
    ChatInputBar(store: store, chatVoice: chatVoice, draftBody: Binding(
      get: { draftBody }, set: { value in
        store.messageDraft = ChatReplyText.split(store.messageDraft)?.replacingBody(value) ?? value
      }), focused: $focused, emojiInput: emojiInput,
      agentName: store.selectedConversationAgentName, fieldID: "message-draft", primary: primary,
      isActive: isActive, busy: busy, canRecord: store.canRecordChatVoice, allowsHold: store.messageDraft.isEmpty,
      canEmoji: store.canUseChatEmoji, canSend: store.canSendChat, keyboardEnabled: keyboardEnabled,
      saving: store.savingMessage, waiting: store.conversationWaitingForReply,
      showsActions: canAttach || canSendMessageOnly || hasSavedRecordings || store.conversationContextLabel != nil,
      attachments: attachments, canAttach: canAttach, canSendMessageOnly: canSendMessageOnly,
      maximumVoiceHeight: maximumVoiceHeight, reviewingVoice: voice,
      openCall: !store.showsCallEntry ? nil : {
        guard isActive, !conversationBusy, !busy, !store.conversationWaitingForReply else { return }
        focused = false
        stopForPresentation()
        calling = true
      }, openActions: {
        if !attachments { stopForPresentation(); chatVoice.bind(store) }
        pickerOwner = store.identity
        pickerConversationKey = store.conversationPresentationKey
        attachments.toggle()
      }, openEmoji: openEmoji, openEditor: openEditor, openRecorder: openRecorder,
      voiceAction: { chatVoice.handle($0, store: store) }, send: send)
  }
  private var hasSavedRecordings: Bool {
    !chatVoice.capture.drafts.isEmpty || chatVoice.capture.error != nil
  }
  private var keyboardEnabled: Bool {
    isActive && emoji == nil && !editor && !attachments && !photos && !files && !voice && !calling && source == nil
      && !busy && (chatVoice.active || store.canSendChat)
  }
  private var draftBody: String { ChatReplyText.split(store.messageDraft)?.body ?? store.messageDraft }
  private func openEmoji() {
    guard isActive, !busy, !chatVoice.active, store.canUseChatEmoji else { return }
    let original = Data(store.messageDraft.utf8)
    guard let range = emojiInput.prepare(body: draftBody), Data(store.messageDraft.utf8) == original else {
      store.composerError = language.text(emojiInput.hasMarkedText
        ? .iosChatEmojiFinishTyping : .iosChatEmojiTapMessage)
      return
    }
    stopForPresentation()
    guard let context = store.chatEmojiContext,
      let anchor = ChatEmojiAnchor(draft: store.messageDraft, selection: range, marked: false),
      ChatEmojiAnchor.range(range, in: draftBody) != nil else { return }
    emojiInput.pendingSelection = range
    focused = false; store.composerError = nil
    emojiRestore = context
    emoji = ChatEmojiPresentation(context: context, anchor: anchor)
  }
  private func insertEmoji(_ value: String, presentationID: UUID) {
    guard emoji?.id == presentationID else { return }
    guard isActive, !busy, !chatVoice.active, let presentation = emoji,
      let edit = store.insertChatEmoji(value, anchor: presentation.anchor, context: presentation.context),
      let context = store.chatEmojiContext,
      let anchor = ChatEmojiAnchor(draft: edit.draft, selection: NSRange(location: edit.caret, length: 0), marked: false),
      ChatEmojiAnchor.range(NSRange(location: edit.caret, length: 0), in: draftBody) != nil else {
      invalidateEmoji(); return
    }
    emojiInput.pendingSelection = NSRange(location: edit.caret, length: 0)
    emojiRestore = context
    emoji = ChatEmojiPresentation(id: presentation.id, context: context, anchor: anchor)
  }
  private func invalidateEmoji() {
    if emoji != nil || emojiRestore != nil { emojiInput.pendingSelection = nil }
    emojiRestore = nil; emoji = nil
  }
  private func restoreEmojiFocus() {
    guard emoji == nil else { return }
    defer { emojiRestore = nil }
    guard isActive, !busy, !chatVoice.active, !editor, !attachments, !photos, !files, !voice, source == nil,
      let context = emojiRestore, store.chatEmojiContext == context else { return }
    focused = true
  }
  private func icon(_ name: String, size: CGFloat) -> some View {
    Image(systemName: name).font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .foregroundStyle(liveInk).frame(width: size, height: size).contentShape(Rectangle())
  }
  private func openEditor() { stopForPresentation(); focused = false; editor = true }
  private func importPhotos(_ items: [PhotosPickerItem]) {
    guard !items.isEmpty else { return }
    let owner = pickerOwner, context = pickerConversationKey
    importTask?.cancel(); importing = true
    importTask = Task {
      defer { importing = false; picked = [] }
      for item in items {
        guard !Task.isCancelled, owner == store.identity, context == store.conversationPresentationKey else { return }
        do {
          if let imported = try await item.loadTransferable(type: ImportedChatImage.self) {
            defer { try? FileManager.default.removeItem(at: imported.url.deletingLastPathComponent()) }
            guard !Task.isCancelled, owner == store.identity, context == store.conversationPresentationKey else { return }
            let mime = UTType(filenameExtension: imported.url.pathExtension)?.preferredMIMEType
              ?? item.supportedContentTypes.first?.preferredMIMEType ?? "image/jpeg"
            _ = await store.stageChatMedia(imported.url, mime: mime)
          }
        } catch { if !Task.isCancelled { store.composerError = "That photo couldn’t be opened. Your other draft items remain here." } }
      }
    }
  }
  private func importFiles(_ result: Result<[URL], Error>) {
    guard case .success(let urls) = result else { return }
    let owner = pickerOwner, context = pickerConversationKey; importing = true
    importTask = Task {
      defer { importing = false }
      for url in urls {
        guard !Task.isCancelled, owner == store.identity, context == store.conversationPresentationKey else { return }
        let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }
        let mime = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType?.preferredMIMEType) ?? "application/octet-stream"
        _ = await store.stageChatMedia(url, mime: mime)
      }
    }
  }
  private func retireComposerPresentation() {
    chatVoice.interrupt(); importTask?.cancel()
    switchForCall = false; calling = false; importing = false; attachments = false; photos = false; files = false; voice = false; editor = false
    attachmentDestination = nil; pickerOwner = nil; pickerConversationKey = nil; picked = []
    invalidateEmoji(); emojiInput.pendingSelection = nil
    store.conversationComposerBusy = false
  }
  private func stopForPresentation() { chatVoice.interrupt(); store.invalidateChatVoice() }
  private func send() {
    guard isActive, !busy, store.chatVoiceContext != nil else { return }
    if chatVoice.active { chatVoice.finish(store); return }
    guard store.canSendChat else { return }
    Task { await store.sendMessage() }
  }
}

private struct ChatFullDraftEditor: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @FocusState private var focused: Bool
  var body: some View {
    NavigationStack {
      VStack(spacing: 12) {
        if let quote = ChatReplyText.split(store.messageDraft) {
          HStack(alignment: .top) {
            ChatReplyPreview(quote: quote.quote, caption: language.text(.iosChatReplying).replacingOccurrences(of: "{name}", with: quote.author))
            Button { store.messageDraft = quote.body } label: { Image(systemName: "xmark").frame(width: 44, height: 44) }
              .accessibilityLabel(language.text(.iosChatRemoveReplyQuote))
          }.padding(12).background(liveSurface, in: RoundedRectangle(cornerRadius: 16)).padding(.horizontal, 16)
        }
        TextEditor(text: Binding(get: { ChatReplyText.split(store.messageDraft)?.body ?? store.messageDraft },
          set: { store.messageDraft = ChatReplyText.split(store.messageDraft)?.replacingBody($0) ?? $0 }))
          .font(.body).lineSpacing(4).padding(.horizontal, 16).focused($focused)
      }
        .accessibilityLabel(language.text(.iosChatCompleteDraft)).scrollDismissesKeyboard(.interactively)
        .navigationTitle(language.text(.iosChatMessageDraft)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosDone)) { store.scheduleChatDraftSave(immediate: true); dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button(language.text(.chatSend)) { Task { await store.sendMessage(); if !store.canSendChat { dismiss() } } }
              .disabled(store.savingMessage || store.preparingChatMedia || !store.canSendChat)
          }
        }.task { focused = true }.onChange(of: store.messageDraft) { _, _ in store.scheduleChatDraftSave() }
    }
  }
}

/// Both conversations share the same controls and touch targets. The owner
/// supplies the draft and actions so a card cannot send through the main queue.
struct ChatInputBar: View {
  let store: WorkspaceStore
  @Bindable var chatVoice: ChatVoiceController
  @Binding var draftBody: String
  @Binding var focused: Bool
  let emojiInput: ChatEmojiInputState
  let agentName: String
  let fieldID: String
  let primary: ChatComposerPrimary
  let isActive: Bool
  let busy: Bool
  let canRecord: Bool
  let allowsHold: Bool
  let canEmoji: Bool
  let canSend: Bool
  let keyboardEnabled: Bool
  let saving: Bool
  let waiting: Bool
  let showsActions: Bool
  let attachments: Bool
  var canAttach = false
  var canSendMessageOnly = false
  let maximumVoiceHeight: CGFloat
  var reviewingVoice = false
  var voiceDestination: VoiceRecordingModule.Destination = .chat
  var voiceHint: String? = nil
  var openCall: (() -> Void)? = nil
  let openActions: () -> Void
  let openEmoji: () -> Void
  let openEditor: () -> Void
  let openRecorder: () -> Void
  let voiceAction: (VoicePressIntent.Action) -> Void
  let send: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var inputBarHeight: CGFloat = 48
  @State private var inputVoiceHeld = false
  @State private var keyboardLanguage: String?

  private func prepareVoiceLanguage() {
    guard !chatVoice.active else { return }
    chatVoice.capture.dictationLanguage = FinishedVoiceRecording.dictationHint(
      keyboard: keyboardLanguage, interface: language.rawValue)
  }
  private func handleVoice(_ action: VoicePressIntent.Action) {
    if case .start = action { prepareVoiceLanguage() }
    voiceAction(action)
  }

  var body: some View {
      controls
        .chatComposerSurface()
        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { inputBarHeight = $0 }
        .overlay(alignment: .bottom) {
          if chatVoice.active, !reviewingVoice {
            VoiceRecordingModule(capture: chatVoice.capture, store: store, cancelArmed: chatVoice.cancelArmed,
              holding: chatVoice.holding, locked: chatVoice.locked,
              maximumHeight: maximumVoiceHeight, progress: chatVoice.progress,
              finish: { voiceAction(.finish) }, cancel: { chatVoice.interrupt(explicitCancel: true) },
              allowDeferredTranscription: true, finishing: chatVoice.finishing, destination: voiceDestination)
              .padding(.bottom, max(56, inputBarHeight + 8)).transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
          }
        }
  }
  @ViewBuilder private var controls: some View {
    if typeSize.isAccessibilitySize {
      VStack(spacing: 4) {
        messageField
        HStack(spacing: 10) {
          attachmentMenu
          emojiButton
          callButton
          Button(action: openEditor) { icon("arrow.up.left.and.arrow.down.right", size: 44) }
            .buttonStyle(.plain).accessibilityLabel(language.text(.iosChatExpandDraft))
            .accessibilityIdentifier("chat-expand-draft")
          Spacer(minLength: 0)
          primaryButton
        }
      }
    } else {
      HStack(alignment: .bottom, spacing: 0) {
        attachmentMenu
        messageField
        emojiButton
        callButton
        VStack(spacing: 0) {
          if draftBody.utf8.count > 240 || draftBody.contains("\n") {
            Button(action: openEditor) { icon("arrow.up.left.and.arrow.down.right", size: 44) }
              .buttonStyle(.plain).accessibilityLabel(language.text(.iosChatExpandDraft))
              .accessibilityIdentifier("chat-expand-draft")
          }
          primaryButton
        }
      }
    }
  }
  private var offersInputVoice: Bool {
    // Once the user has picked a source or attachment, keep the native
    // text field available for a question. The attachment menu still offers voice.
    primary == .voice && draftBody.isEmpty && allowsHold && !focused && canRecord
      && (!chatVoice.active || inputVoiceHeld)
  }
  private var messageLabel: String {
    language.text(.iosChatTo).replacingOccurrences(of: "{name}", with: agentName)
  }
  private var messagePrompt: String {
    if typeSize.isAccessibilitySize { return language.text(.chatInput) }
    return offersInputVoice ? language.text(.iosChatPrompt) : messageLabel
  }
  private func rememberKeyboard() {
    if let code = emojiInput.keyboardLanguage, code != "emoji" { keyboardLanguage = code }
  }
  private func submitMessage() {
    guard isActive, keyboardEnabled, canSend, !busy, !chatVoice.active, !emojiInput.hasMarkedText else { return }
    send()
  }
  private var messageField: some View {
    ChatDraftField(bodyText: $draftBody, focused: $focused, state: emojiInput, label: messageLabel,
      fieldID: fieldID, lines: typeSize.isAccessibilitySize ? 2 : 6, send: submitMessage)
      .frame(maxWidth: .infinity, minHeight: 44)
      .overlay(alignment: .leading) {
        if draftBody.isEmpty {
          ViewThatFits(in: .horizontal) {
            Text(messagePrompt).fixedSize(horizontal: true, vertical: false)
            Text(language.text(.chatInput))
          }
          .font(.tormieProse(.callout, size: typeSize)).foregroundStyle(liveReadingAnnotation)
          .lineLimit(1).padding(.horizontal, 4).allowsHitTesting(false).accessibilityHidden(true)
        }
      }
      .onChange(of: focused) { _, active in
        if active { rememberKeyboard() }
      }
      .onReceive(NotificationCenter.default.publisher(for: UITextInputMode.currentInputModeDidChangeNotification)) { _ in
        if focused { rememberKeyboard() }
      }
      .overlay {
        if offersInputVoice {
          // Keep the same UIKit touch owner mounted as the recording module
          // appears. A tap exposes native editing; a hold never focuses it.
          DirectVoiceControl(active: chatVoice.active, recording: chatVoice.capture.recording,
            action: handleVoice,
            cancelArmed: { if inputVoiceHeld { chatVoice.cancelArmed = $0 } },
            holding: { held in
              let wasHeld = inputVoiceHeld
              inputVoiceHeld = held
              if held || wasHeld { chatVoice.holding = held }
            }, progress: { if inputVoiceHeld { chatVoice.progress = $0 } },
            tap: { focused = true }, activation: .hold,
            interrupted: { chatVoice.interrupt() }, identifier: "chat-input-voice", showsSymbol: false)
            .disabled(busy || !isActive)
            // VoiceOver keeps the native text field and explicit mic button.
            .accessibilityHidden(true)
        }
      }
  }
  @ViewBuilder private var callButton: some View {
    if let openCall {
      Button(action: openCall) {
        Image(systemName: "phone.fill").font(.system(size: 16)).foregroundStyle(liveGreen)
          .frame(width: 34, height: 34).background(liveGreen.opacity(0.09), in: Circle())
          .frame(width: 44, height: 44).contentShape(Circle())
      }
      .buttonStyle(TormiePressStyle()).disabled(busy || chatVoice.active || waiting || !isActive || attachments)
      .keyboardShortcut("l", modifiers: [.command, .shift])
      .accessibilityLabel(language.text(.callTitle)).accessibilityIdentifier("chat-live-call")
    }
  }
  private var emojiButton: some View {
    Button(action: openEmoji) { icon("face.smiling", size: 44) }
      .buttonStyle(TormiePressStyle()).disabled(busy || chatVoice.active || !isActive || !canEmoji)
      .accessibilityLabel(language.text(.iosAddEmoji)).accessibilityIdentifier("chat-emoji")
  }
  @ViewBuilder private var attachmentMenu: some View {
    if showsActions {
      Button {
        focused = false
        openActions()
      } label: {
        Image(systemName: attachments ? "xmark" : "plus")
          .font(.system(size: 17, weight: .semibold)).foregroundStyle(conversationCanvas)
          .frame(width: 34, height: 34).background(liveGreen, in: Circle())
          .frame(width: 44, height: 44).contentShape(Circle())
      }
        .buttonStyle(TormiePressStyle()).disabled(busy || chatVoice.active)
        .accessibilityLabel(language.text(attachments ? .iosCloseMessageActions : (canAttach ? .iosAttachOriginal : .iosMessageActions)))
        .accessibilityHint(canSendMessageOnly ? language.text(.iosSendWithoutNotesHint) : "")
        .accessibilityIdentifier("chat-attach")
    }
  }
  @ViewBuilder private var primaryButton: some View {
    if primary == .voice {
      DirectVoiceControl(active: chatVoice.active, recording: chatVoice.capture.recording,
        action: handleVoice, cancelArmed: { chatVoice.cancelArmed = $0 },
        holding: { chatVoice.holding = $0 }, progress: { chatVoice.progress = $0 },
        tap: { prepareVoiceLanguage(); focused = false; openRecorder() }, activation: .hold,
        interrupted: { chatVoice.interrupt() }, symbolTint: chatVoice.active ? UIColor(conversationCanvas) : UIColor(liveInk),
        label: chatVoice.active ? voiceDestination.accessibilityTitle(language) : language.text(.iosChatVoiceMessage),
        hint: voiceHint ?? language.text(.iosChatVoiceHint), identifier: "chat-voice")
        .frame(width: 44, height: 44)
        .background { if chatVoice.active { Circle().fill(liveGreen).frame(width: 34, height: 34) } }
        .disabled(busy || !isActive || (!chatVoice.active && !canRecord))
    } else { sendButton }
  }
  private var sendButton: some View {
    Button(action: send) {
      Group {
        if saving { ProgressView().tint(Color(.systemBackground)) }
        else { Image(systemName: "arrow.up").font(.body.weight(.semibold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge) }
      }.frame(width: 34, height: 34).background(liveGreen, in: Circle()).foregroundStyle(conversationCanvas)
        .frame(width: 44, height: 44).contentShape(Circle())
    }.buttonStyle(TormiePressStyle()).disabled(busy || !canSend)
      .accessibilityLabel(language.text(saving ? .iosSavingMessage : .iosSendMessage))
      .accessibilityHint(waiting ? language.text(.iosSendWaitReplyHint) : "")
      .accessibilityIdentifier("message-send")
  }
  private func icon(_ name: String, size: CGFloat) -> some View {
    Image(systemName: name).font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .foregroundStyle(liveInk).frame(width: size, height: size).contentShape(Rectangle())
  }
}
