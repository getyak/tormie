import AVKit
import SwiftUI

struct CaptureDraftLibrary: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @State private var selected: CaptureEditSelection?
  var body: some View {
    NavigationStack {
      List {
        ForEach(store.recoverableCaptures) { item in
          Button { selected = item } label: {
            HStack(spacing: 12) {
              switch item {
              case .record(let draft):
                let kind = draft.kind ?? draft.localMedia?.kind
                let title = switch kind {
                case "text": "Writing draft"
                case "audio": "Voice draft"
                case "video": "Video draft"
                case "image" where draft.recordOriginals.count > 1: "Photo draft · \(draft.recordOriginals.count) photos"
                default: draft.localMedia?.filename ?? "Capture draft"
                }
                let symbol = kind == "audio" ? "waveform" : (kind == "video" ? "video" : (kind == "image" ? "photo" : "doc"))
                draftLabel(draft.text, detail: title, symbol: symbol)
              case .message(let draft):
                draftLabel(draft.displayText.isEmpty ? "Message draft" : draft.displayText,
                  detail: "To " + store.recoveryRecipient(for: draft), symbol: "bubble.left")
              }
              Spacer(minLength: 0)
              Image(systemName: "chevron.right").font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary).accessibilityHidden(true)
            }.frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain)
        }
      }.workspaceList()
        .navigationTitle(language.text(.iosUnsent)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarLeading) { WorkspaceCloseButton { dismiss() } } }
        .overlay {
          if store.recoverableCaptures.isEmpty {
            ContentUnavailableView("No unsent captures", systemImage: "tray")
          }
        }
    }.sheet(item: $selected, onDismiss: {
      if store.recoverableCaptures.isEmpty { dismiss() }
    }) { selection in
      if case .record(let draft) = selection, draft.canResumeWriting {
        NoteWritingEntry(store: store, entry: .resume(draft.id))
      } else {
        CaptureDraftEditor(store: store, selection: selection)
      }
    }
      .onChange(of: store.recoverableCaptures.count) { old, new in
        if old > 0, new == 0, selected == nil { dismiss() }
      }
  }

  private func draftLabel(_ text: String, detail: String, symbol: String) -> some View {
    Group {
      Image(systemName: symbol).frame(width: 26).foregroundStyle(liveGreen).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 4) {
        Text(verbatim: text.isEmpty ? detail : text).lineLimit(2).foregroundStyle(liveInk)
        if !text.isEmpty { Text(verbatim: detail).font(.footnote).foregroundStyle(liveReadingAnnotation) }
      }
    }
  }
}

struct CaptureDraftEditor: View {
  @Bindable var store: WorkspaceStore
  let selection: CaptureEditSelection
  @State private var text: String
  @State private var file: URL?
  @State private var player: AVPlayer?
  @State private var sending = false
  @State private var error: String?
  @State private var noteEditSource: SourceReference?
  @State private var checkingNoteVersion = false
  private let noteEditEpoch: UUID?
  @Environment(\.dismiss) private var dismiss
  private var sendDisabledReason: String? {
    guard case .message(let message) = selection else { return nil }
    return store.messageRecoveryDisabledReason(message, text: text)
  }
  private var sendTitle: String {
    if case .message(let message) = selection, message.messageOnlyText != nil { return "Send without Notes" }
    return "Send"
  }
  init(store: WorkspaceStore, selection: CaptureEditSelection) {
    self.store = store; self.selection = selection; _text = State(initialValue: selection.text)
    noteEditEpoch = store.connectionOwnerEpoch
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          switch selection {
          case .record(let capture):
            if capture.kind == "video", let player { VideoPlayer(player: player).frame(height: 240) }
            else if capture.kind == "image" {
              ForEach(capture.recordOriginals) { media in
                ChatLocalImage(store: store, media: media, height: 240, opensViewer: true)
              }
            }
            else if capture.kind == "audio", let file { ChatAudioPlayer(localURL: file, title: "Original recording") }
            else if let media = capture.localMedia { Label(media.filename, systemImage: "doc") }
            Text(capture.transcriptProvider == nil ? "Caption" : "Transcript · editable").font(.caption).foregroundStyle(.secondary)
          case .message(let message):
            Text(verbatim: "To " + store.recoveryRecipient(for: message)).font(.subheadline.weight(.medium))
            ForEach(message.attachments ?? []) { media in
              if media.kind == "image" { ChatLocalImage(store: store, media: media, height: 180) }
              else if media.kind == "audio" { UnsentVoiceTranscript(store: store, messageID: message.id, media: media) }
              else { Label(media.filename, systemImage: "doc") }
            }
            if let draft = store.conversationUnsentMessageDrafts.first(where: { $0.id == message.id }),
              let target = draft.noteEditTarget {
              Text("Note update · version \(target.version)").font(.footnote).foregroundStyle(.secondary)
              if draft.noteEditTargetChanged == true, let epoch = noteEditEpoch, epoch == store.connectionOwnerEpoch {
                noteEditRecovery(draft, epoch: epoch)
              }
            } else if !message.sources.isEmpty {
              Text("Your selected references are kept with this draft.").font(.footnote).foregroundStyle(.secondary)
            }
          }
          TextEditor(text: $text).font(.body).frame(minHeight: 160).scrollContentBackground(.hidden)
            .accessibilityLabel("Capture draft").accessibilityIdentifier("capture-edit-text")
          if let sendDisabledReason { Text(sendDisabledReason).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("capture-edit-send-unavailable") }
          if let error { Text(error).font(.footnote).foregroundStyle(.red) }
        }.padding(20).disabled(sending)
      }.navigationTitle("Edit before sending").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() }.disabled(sending) }
          ToolbarItem(placement: .confirmationAction) {
            Button(sending ? "Saving…" : sendTitle) {
              sending = true
              Task {
                let saved: Bool
                switch selection {
                case .record(let item):
                  saved = await store.resendCapture(item, text: text)
                case .message(let item): saved = await store.resendMessage(item, text: text)
                }
                sending = false
                if saved { dismiss() } else { error = "Your original is still here. Try sending again." }
              }
            }.disabled(sending || text.utf8.count > 256_000 || sendDisabledReason != nil).accessibilityIdentifier("capture-edit-send")
          }
        }
    }.task {
      if case .record(let capture) = selection, let media = capture.localMedia {
        file = try? await store.chatMediaURL(media)
        if capture.kind == "video", let file { player = AVPlayer(url: file) }
      }
    }.onChange(of: text) { _, value in store.updateUnsentCapture(selection.id, text: value) }
      .onDisappear { player?.pause(); store.updateUnsentCapture(selection.id, text: text, immediate: true) }.interactiveDismissDisabled(sending)
  }

  @ViewBuilder private func noteEditRecovery(_ draft: QueuedMessage, epoch: UUID) -> some View {
    if let source = noteEditSource {
      Text("Current original · version \(source.version)").font(.subheadline.weight(.semibold))
      Text(source.quote).textSelection(.enabled)
      Button("Use current version in draft") {
        checkingNoteVersion = true
        Task {
          defer { checkingNoteVersion = false }
          do {
            try await store.useNoteEditRecoverySource(source, for: draft, epoch: epoch)
            noteEditSource = nil
            error = nil
          } catch { self.error = error.localizedDescription }
        }
      }.buttonStyle(.bordered).controlSize(.large).disabled(checkingNoteVersion)
    } else {
      Button(checkingNoteVersion ? "Loading…" : "Review updated note") {
        checkingNoteVersion = true
        Task {
          defer { checkingNoteVersion = false }
          do {
            noteEditSource = try await store.reviewNoteEditRecovery(draft, epoch: epoch)
            error = nil
          } catch { self.error = error.localizedDescription }
        }
      }.buttonStyle(.bordered).controlSize(.large)
        .disabled(checkingNoteVersion || !store.noteEditDraftAvailable)
    }
  }
}

private struct UnsentVoiceTranscript: View {
  let store: WorkspaceStore
  let messageID: UUID
  let media: ChatMediaDraft
  @State private var text = ""
  @State private var file: URL?
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ChatAudioPlayer(localURL: file)
      if media.transcript != nil {
        Text("Transcript · editable").font(.caption).foregroundStyle(.secondary)
        TextField("Transcript", text: $text, axis: .vertical).lineLimit(2...8)
          .accessibilityIdentifier("capture-edit-transcript")
      }
    }.task { text = media.transcript?.text ?? ""; file = try? await store.chatMediaURL(media) }
      .onChange(of: text) { _, value in
        store.updateUnsentTranscript(messageID, mediaID: media.id, text: value)
      }
  }
}
