import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct LiveMessageComposer: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var source: SourcePresentation?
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

      if !typeSize.isAccessibilitySize && (store.messageDraft.utf8.count > 240 || store.messageDraft.contains("\n")) {
        Button { focused = false; editor = true } label: { Label("Expand draft", systemImage: "arrow.up.left.and.arrow.down.right").font(.caption).frame(minHeight: 44) }
          .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityIdentifier("chat-expand-draft")
      }
    }.padding(10).glassEffect(.regular, in: .rect(cornerRadius: 26)).padding(.horizontal, 12)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: store.reference?.contextKey)
      .task(id: store.state?.identity.storageKey) { await store.prepareChatDraft() }
      .onChange(of: store.messageDraft) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.reference) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.chatMedia) { _, _ in store.scheduleChatDraftSave() }
      .onChange(of: store.analyzeChatImages) { _, _ in store.scheduleChatDraftSave() }
      .onDisappear { importTask?.cancel(); store.scheduleChatDraftSave(immediate: true) }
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
      if typeSize.isAccessibilitySize {
        HStack {
          Text("Also in Records").font(.caption).foregroundStyle(.secondary)
          Spacer(minLength: 0)
          Button { originalInfo = true } label: { icon("info.circle", size: 44) }
            .buttonStyle(.plain).accessibilityLabel("Original attachment details")
        }
      } else {
        Text("Attached originals are also kept in Records.").font(.caption).foregroundStyle(.secondary)
        if store.chatMedia.contains(where: { $0.kind == "audio" && $0.transcript == nil }) {
          Text(store.config?.capabilities.voice == true ? "Tap Voice to listen or transcribe before sending." : "Original voice only. Add words if you want Tormie to reply.")
            .font(.caption).foregroundStyle(.secondary)
        }
      }
      if store.chatMedia.contains(where: \.supportsPhotoUnderstanding), store.config?.capabilities.vision == true {
        Toggle(typeSize.isAccessibilitySize ? "Let AI view" : "Let Tormie view these photos", isOn: $store.analyzeChatImages)
          .font(.footnote).tint(liveGreen).accessibilityLabel("Let Tormie view these photos")
          .accessibilityIdentifier("chat-photo-understanding")
        if !typeSize.isAccessibilitySize {
          Text(store.analyzeChatImages ? "Only a smaller viewing copy is shared when you send." : "Photo understanding is off. Your originals can still be sent.").font(.caption2).foregroundStyle(.secondary)
        }
      } else if store.chatMedia.contains(where: { $0.kind == "image" }), !typeSize.isAccessibilitySize {
        Text("Photo understanding isn’t available here yet. You can still send the original.").font(.caption).foregroundStyle(.secondary)
      }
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
    TextField(typeSize.isAccessibilitySize ? "Message" : "Message Tormie", text: $store.messageDraft, axis: .vertical)
      .font(.body).lineSpacing(3).lineLimit(1...(typeSize.isAccessibilitySize ? 2 : 6))
      .padding(.vertical, 11).focused($focused)
      .submitLabel(.return).textInputAutocapitalization(.sentences)
      .accessibilityLabel("Message Tormie").accessibilityIdentifier("message-draft")
      .onKeyPress(keys: [.return], phases: .down) { press in
        guard press.modifiers.contains(EventModifiers.command) else { return .ignored }
        send(); return .handled
      }
  }
  @ViewBuilder private var attachmentMenu: some View {
    if canAttach {
      Menu {
        Button("Photos", systemImage: "photo") { focused = false; pickerOwner = store.state?.identity; photos = true }
        Button("Files", systemImage: "folder") { focused = false; pickerOwner = store.state?.identity; files = true }
      } label: { icon("plus", size: 44) }
        .buttonStyle(.plain).disabled(busy || store.chatMedia.count >= ChatMediaStore.maximumItems)
        .accessibilityLabel("Attach an original").accessibilityIdentifier("chat-attach")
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
      }.frame(width: 44, height: 44).background(liveGreen, in: Circle()).foregroundStyle(.white)
    }.buttonStyle(TormiePressStyle()).disabled(busy || !store.canSendChat)
      .accessibilityLabel(store.savingMessage ? "Saving message" : "Send message").accessibilityIdentifier("message-send")
  }
  private func icon(_ name: String, size: CGFloat) -> some View {
    Image(systemName: name).font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .foregroundStyle(liveInk).frame(width: size, height: size)
  }
  private func send() { guard !busy, store.canSendChat else { return }; Task { await store.sendMessage() } }
}

private struct ChatFullDraftEditor: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool
  var body: some View {
    NavigationStack {
      TextEditor(text: $store.messageDraft).font(.body).lineSpacing(4).padding(16).focused($focused)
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
