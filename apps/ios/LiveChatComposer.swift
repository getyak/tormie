import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct LiveMessageComposer: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var source: SourcePresentation?
  private enum AttachmentDestination { case photos, files, text }
  @State private var attachmentDestination: AttachmentDestination?
  @State private var attachments = false
  @State private var photos = false
  @State private var files = false
  @State private var voice = false
  @State private var editor = false
  @State private var originalInfo = false
  @State private var picked: [PhotosPickerItem] = []
  @State private var pickerOwner: WorkspaceIdentity?
  @State private var importing = false
  @State private var importTask: Task<Void, Never>?
  @Namespace private var sourceZoom
  @FocusState private var focused: Bool
  private var canAttach: Bool { store.config?.capabilities.chatMedia == true }
  private var busy: Bool { importing || store.preparingChatMedia || store.savingMessage }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let quote = ChatReplyText.split(store.messageDraft) {
        HStack(alignment: .top, spacing: 8) {
          ChatReplyPreview(quote: quote.quote, caption: "Replying to " + quote.author)
          Button { store.messageDraft = quote.body } label: { icon("xmark", size: 44) }
            .buttonStyle(.plain).accessibilityLabel("Remove reply quote")
            .accessibilityIdentifier("chat-remove-quote")
        }.padding(10).background(liveSurface, in: RoundedRectangle(cornerRadius: 16))
      }
      referenceTray

      mediaTray

      if store.messageDraft.utf8.count > 256_000 {
        Text("This draft is too long for one message. Split it into smaller messages.").font(.footnote).foregroundStyle(.red)
      }
      if busy, importing || store.preparingChatMedia {
        HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Preparing original…").font(.footnote).foregroundStyle(.secondary) }
      }
      if let error = store.composerError {
        Text(error).font(.footnote).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("chat-draft-error")
      }
      inputBar

      if !typeSize.isAccessibilitySize && (draftBody.utf8.count > 240 || draftBody.contains("\n")) {
        Button { focused = false; editor = true } label: { Label("Expand draft", systemImage: "arrow.up.left.and.arrow.down.right").font(.caption).frame(minHeight: 44) }
          .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityIdentifier("chat-expand-draft")
      }
    }.padding(10).background(.white, in: RoundedRectangle(cornerRadius: 26))
      .glassEffect(.regular, in: .rect(cornerRadius: 26)).padding(.horizontal, 12)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: store.reference?.contextKey)
      .animation(reduceMotion ? nil : .smooth(duration: 0.24, extraBounce: 0), value: attachments)
      .task(id: store.state?.identity.storageKey) { await store.prepareChatDraft() }
      .onChange(of: store.messageDraft) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.reference) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.chatMedia) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.analyzeChatImages) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.replySelectionRevision) { _, _ in attachments = false; focused = true }
      .onDisappear { importTask?.cancel(); store.scheduleChatDraftSave(immediate: true) }
      .sheet(isPresented: $attachments, onDismiss: {
        let destination = attachmentDestination; attachmentDestination = nil
        guard pickerOwner == store.state?.identity else { return }
        switch destination { case .photos: photos = true; case .files: files = true; case .text: focused = true; case nil: break }
      }) {
        NativeAttachmentPanel(title: "Add to message", textTitle: "Message", disabled: busy || store.chatMedia.count >= ChatMediaStore.maximumItems,
          photos: { attachmentDestination = .photos; attachments = false },
          files: { attachmentDestination = .files; attachments = false },
          text: { attachmentDestination = .text; attachments = false },
          selectRecent: { url, mime in
            let owner = pickerOwner
            guard owner == store.state?.identity else { return }
            if await store.stageChatMedia(url, mime: mime), owner == store.state?.identity { attachments = false }
          }, onPreparing: { importing = $0 }, requestsPhotoAccessOnOpen: true)
      }
      .onChange(of: store.state?.identity) { _, _ in
        importTask?.cancel(); importing = false; attachments = false; photos = false; files = false; voice = false; editor = false
        attachmentDestination = nil; pickerOwner = nil; picked = []
      }
      .photosPicker(isPresented: $photos, selection: $picked, maxSelectionCount: max(1, 4 - store.chatMedia.count), matching: .images, preferredItemEncoding: .current)
      .onChange(of: picked) { _, items in
        guard !items.isEmpty else { return }
        let owner = pickerOwner
        importTask?.cancel(); importing = true
        importTask = Task {
          defer { importing = false; picked = [] }
          for item in items {
            guard !Task.isCancelled, owner == store.state?.identity else { return }
            do {
              if let imported = try await item.loadTransferable(type: ImportedChatImage.self) {
                defer { try? FileManager.default.removeItem(at: imported.url.deletingLastPathComponent()) }
                guard !Task.isCancelled, owner == store.state?.identity else { return }
                let mime = UTType(filenameExtension: imported.url.pathExtension)?.preferredMIMEType
                  ?? item.supportedContentTypes.first?.preferredMIMEType ?? "image/jpeg"
                _ = await store.stageChatMedia(imported.url, mime: mime)
              }
            } catch { if !Task.isCancelled { store.composerError = "That photo couldn’t be opened. Your other draft items remain here." } }
          }
        }
      }
      .fileImporter(isPresented: $files, allowedContentTypes: [.image, .audio, .pdf, .plainText], allowsMultipleSelection: true) { result in
        guard case .success(let urls) = result else { return }
        let owner = pickerOwner; importing = true
        importTask = Task {
          defer { importing = false }
          for url in urls {
            guard !Task.isCancelled, owner == store.state?.identity else { return }
            let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }
            let mime = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType?.preferredMIMEType) ?? "application/octet-stream"
            _ = await store.stageChatMedia(url, mime: mime)
          }
        }
      }
      .alert("Attached originals", isPresented: $originalInfo) { Button("OK", role: .cancel) {} } message: {
        Text("Sending also keeps originals in Records. Photo understanding shares only a smaller viewing copy after you enable it and Send. Voice transcription is a separate action. Your typed words stay separate.")
      }
      .sheet(isPresented: $voice) { ChatVoiceSheet(store: store) }
      .sheet(isPresented: $editor) { ChatFullDraftEditor(store: store) }
      .sheet(item: $source) { selected in
        LiveSourceSheet(store: store, source: selected.reference, referencedAssets: store.referenceAssets(for: selected.reference))
      }
  }
  @ViewBuilder private var referenceTray: some View {
if let reference = store.reference {
        HStack(alignment: .center, spacing: 4) {
          Button {
            source = SourcePresentation(reference: reference, originID: "draft:" + reference.contextKey)
          } label: { ReferencePreviewContent(store: store, reference: reference, draft: true, compact: true) }
            .buttonStyle(.plain)
            .matchedTransitionSource(id: "draft:" + reference.contextKey, in: sourceZoom)
            .accessibilityLabel("Open unsent reference, version \(reference.version)")
          Button { store.clearReference() } label: { icon("xmark", size: 44) }
            .buttonStyle(.plain).accessibilityLabel("Remove unsent reference")
        }.padding(12).background(liveSurface, in: RoundedRectangle(cornerRadius: 14))
      }
  }
  @ViewBuilder private var mediaTray: some View {
    if !store.chatMedia.isEmpty {
      ChatDraftMediaTray(store: store)

    }
  }
  @ViewBuilder private var inputBar: some View {
    if typeSize.isAccessibilitySize {
      VStack(spacing: 4) {
        messageField
        HStack(spacing: 10) {
          attachmentMenu
          voiceButton
          Button { focused = false; editor = true } label: { icon("arrow.up.left.and.arrow.down.right", size: 44) }
            .buttonStyle(.plain).accessibilityLabel("Expand draft")
          Spacer(minLength: 0)
          sendButton
        }
      }
    } else {
      HStack(alignment: .bottom, spacing: 6) { attachmentMenu; messageField; voiceButton; sendButton }
    }
  }
  private var messageField: some View {
    TextField(typeSize.isAccessibilitySize ? "Message" : "Message Tormie", text: Binding(
      get: { draftBody }, set: { value in
        store.messageDraft = ChatReplyText.split(store.messageDraft)?.replacingBody(value) ?? value
      }), prompt: Text(typeSize.isAccessibilitySize ? "Message" : "Message Tormie")
        .foregroundColor(Color(red: 0.40, green: 0.45, blue: 0.42)), axis: .vertical)
      .font(.callout).lineSpacing(3).lineLimit(1...(typeSize.isAccessibilitySize ? 2 : 6))
      .padding(.vertical, 11).focused($focused)
      .submitLabel(.return).textInputAutocapitalization(.sentences)
      .accessibilityLabel("Message Tormie").accessibilityIdentifier("message-draft")
      .onKeyPress(keys: [.return], phases: .down) { press in
        guard press.modifiers.contains(EventModifiers.command) else { return .ignored }
        send(); return .handled
      }
  }
  private var draftBody: String { ChatReplyText.split(store.messageDraft)?.body ?? store.messageDraft }
  @ViewBuilder private var attachmentMenu: some View {
    if canAttach {
      Button {
        focused = false
        pickerOwner = store.state?.identity
        attachments.toggle()
      } label: { icon(attachments ? "xmark" : "plus", size: 44) }
        .buttonStyle(TormiePressStyle()).disabled(busy)
        .accessibilityLabel(attachments ? "Close attachments" : "Attach an original")
        .accessibilityIdentifier("chat-attach")
    }
  }
  @ViewBuilder private var voiceButton: some View {
    if canAttach {
      Button { focused = false; voice = true } label: { icon("mic", size: 44) }
        .buttonStyle(.plain).disabled(busy || store.chatMedia.count >= ChatMediaStore.maximumItems)
        .accessibilityLabel("Record a voice message").accessibilityIdentifier("chat-voice")
    }
  }
  private var sendButton: some View {
    Button(action: send) {
      Group {
        if store.savingMessage { ProgressView().tint(.white) }
        else { Image(systemName: "arrow.up").font(.body.weight(.semibold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge) }
      }.frame(width: 44, height: 44).background(liveInk, in: Circle()).foregroundStyle(.white)
    }.buttonStyle(TormiePressStyle()).disabled(busy || !store.canSendChat)
      .accessibilityLabel(store.savingMessage ? "Saving message" : "Send message").accessibilityIdentifier("message-send")
  }
  private func icon(_ name: String, size: CGFloat) -> some View {
    Image(systemName: name).font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .foregroundStyle(liveInk).frame(width: size, height: size).contentShape(Rectangle())
  }
  private func send() { guard !busy, store.canSendChat else { return }; Task { await store.sendMessage() } }
}

private struct ChatFullDraftEditor: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool
  var body: some View {
    NavigationStack {
      VStack(spacing: 12) {
        if let quote = ChatReplyText.split(store.messageDraft) {
          HStack(alignment: .top) {
            ChatReplyPreview(quote: quote.quote, caption: "Replying to " + quote.author)
            Button { store.messageDraft = quote.body } label: { Image(systemName: "xmark").frame(width: 44, height: 44) }
              .accessibilityLabel("Remove reply quote")
          }.padding(12).background(liveSurface, in: RoundedRectangle(cornerRadius: 16)).padding(.horizontal, 16)
        }
        TextEditor(text: Binding(get: { ChatReplyText.split(store.messageDraft)?.body ?? store.messageDraft },
          set: { store.messageDraft = ChatReplyText.split(store.messageDraft)?.replacingBody($0) ?? $0 }))
          .font(.body).lineSpacing(4).padding(.horizontal, 16).focused($focused)
      }
        .accessibilityLabel("Complete message draft").scrollDismissesKeyboard(.interactively)
        .navigationTitle("Message draft").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Done") { store.scheduleChatDraftSave(immediate: true); dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button("Send") { Task { await store.sendMessage(); if !store.canSendChat { dismiss() } } }
              .disabled(store.savingMessage || store.preparingChatMedia || !store.canSendChat)
          }
        }.task { focused = true }.onChange(of: store.messageDraft) { _, _ in store.scheduleChatDraftSave() }
    }
  }
}
