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
                case "text": language.text(.iosDraftWriting)
                case "audio": language.text(.iosDraftVoice)
                case "video": language.text(.iosDraftVideo)
                case "image" where draft.recordOriginals.count > 1: language.text(.iosDraftPhotoCount).replacingOccurrences(of: "{count}", with: String(draft.recordOriginals.count))
                default: draft.localMedia?.filename ?? language.text(.iosDraftCapture)
                }
                let symbol = kind == "audio" ? "waveform" : (kind == "video" ? "video" : (kind == "image" ? "photo" : "doc"))
                draftLabel(draft.text, detail: title, symbol: symbol)
              case .message(let draft):
                draftLabel(draft.displayText.isEmpty ? language.text(.iosChatMessageDraft) : draft.displayText,
                  detail: language.text(.iosDraftTo).replacingOccurrences(of: "{name}", with: store.recoveryRecipient(for: draft)), symbol: "bubble.left")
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
            ContentUnavailableView(language.text(.iosDraftNoUnsent), systemImage: "tray")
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
  @State private var replacingQuote: SourceReference?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var checkingNoteVersion = false
  private let noteEditEpoch: UUID?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  private var sendDisabledReason: String? {
    guard case .message(let message) = selection else { return nil }
    guard let draft = store.conversationUnsentMessageDrafts.first(where: { $0.id == message.id }),
      noteEditEpoch == store.connectionOwnerEpoch else { return language.text(.iosSearchNoteUnavailable) }
    if draft.sources.isEmpty, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      draft.attachments?.isEmpty != false { return language.text(.iosDraftCapture) }
    return store.messageRecoveryDisabledReason(draft, text: text).map { language.workspaceMessageText($0) }
  }
  private var textLimit: Int {
    if case .record = selection { return OriginalText.maximumBytes }
    return 256_000
  }
  private var sendTitle: String {
    if case .message(let message) = selection, message.messageOnlyText != nil { return language.text(.chatOnly) }
    return language.text(.chatSend)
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
            else if capture.kind == "audio", let file { ChatAudioPlayer(localURL: file, title: language.text(.iosOriginalRecording)) }
            else if let media = capture.localMedia { Label(media.filename, systemImage: "doc") }
            Text(capture.transcriptProvider == nil ? language.text(.iosDraftCaption) : language.text(.iosDraftTranscriptEditable)).font(.caption).foregroundStyle(.secondary)
          case .message(let message):
            Text(verbatim: language.text(.iosDraftTo).replacingOccurrences(of: "{name}", with: store.recoveryRecipient(for: message))).font(.subheadline.weight(.medium))
            ForEach(message.attachments ?? []) { media in
              if media.kind == "image" { ChatLocalImage(store: store, media: media, height: 180) }
              else if media.kind == "audio" { UnsentVoiceTranscript(store: store, messageID: message.id, media: media) }
              else { Label(media.filename, systemImage: "doc") }
            }
            if let draft = store.conversationUnsentMessageDrafts.first(where: { $0.id == message.id }),
              let target = draft.noteEditTarget {
              Text(language.text(.iosReferenceUpdate).replacingOccurrences(of: "{version}", with: String(target.version))).font(.footnote).foregroundStyle(.secondary)
              if draft.noteEditTargetChanged == true, let epoch = noteEditEpoch, epoch == store.connectionOwnerEpoch {
                noteEditRecovery(draft, epoch: epoch)
              }
            } else if let draft = store.conversationUnsentMessageDrafts.first(where: { $0.id == message.id }),
              !draft.sources.isEmpty {
              recoveryQuotes(draft)
            }
          }
          TextEditor(text: $text).font(.body).frame(minHeight: 160).scrollContentBackground(.hidden)
            .accessibilityLabel(language.text(.iosDraftCapture)).accessibilityIdentifier("capture-edit-text")
          if case .record = selection { NoteSizeNotice(text: text) }
          if let sendDisabledReason { Text(sendDisabledReason).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("capture-edit-send-unavailable") }
          if let error { Text(language.draftErrorText(error)).font(.footnote).foregroundStyle(.red) }
        }.padding(20).disabled(sending)
      }.navigationTitle(language.text(.iosDraftEditTitle)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosDone)) { dismiss() }.disabled(sending) }
          ToolbarItem(placement: .confirmationAction) {
            Button(sending ? language.text(.prefsSaving) : sendTitle) {
              sending = true
              Task {
                let saved: Bool
                switch selection {
                case .record(let item):
                  saved = await store.resendCapture(item, text: text)
                case .message(let item): saved = await store.resendMessage(item, text: text)
                }
                sending = false
                if saved { dismiss() }
                else if case .record = selection, let reason = store.error { error = language.workspaceMessageText(reason) }
                else { error = "Your original is still here. Try sending again." }
              }
            }.disabled(sending || text.utf8.count > textLimit || sendDisabledReason != nil).accessibilityIdentifier("capture-edit-send")
          }
        }
    }.task {
      if case .record(let capture) = selection, let media = capture.localMedia {
        file = try? await store.chatMediaURL(media)
        if capture.kind == "video", let file { player = AVPlayer(url: file) }
      }
    }.onChange(of: text) { _, value in store.updateUnsentCapture(selection.id, text: value) }
      .onChange(of: store.connectionOwnerEpoch) { dismiss() }
      .sheet(item: $replacingQuote) { source in
        LiveSearch(store: store, epoch: noteEditEpoch, destination: .choose { replacement in
          replacingQuote = nil
          if case .message(let message) = selection,
            let draft = store.conversationUnsentMessageDrafts.first(where: { $0.id == message.id }) {
            updateQuote(source, in: draft, to: replacement)
          }
        })
      }
      .onDisappear { player?.pause(); store.updateUnsentCapture(selection.id, text: text, immediate: true) }.interactiveDismissDisabled(sending)
  }

  @ViewBuilder private func recoveryQuotes(_ draft: QueuedMessage) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(draft.sources, id: \.citationKey) { source in
        if draft.canReviewQuotes {
          VStack(alignment: .leading, spacing: 6) {
            if store.canQueueQuote(source), draft.rejectedQuote != true {
              Text(source.quote).lineLimit(3).font(.subheadline)
            } else {
              Label(language.text(.iosReferenceLocalUnavailable), systemImage: "quote.bubble")
                .font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            ViewThatFits(in: .horizontal) {
              HStack { quoteActions(source, draft: draft) }.fixedSize(horizontal: true, vertical: false)
              VStack(alignment: .leading) { quoteActions(source, draft: draft) }
            }.font(.subheadline)
          }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
            .background(.quaternary.opacity(0.55), in: RoundedRectangle(cornerRadius: 14))
        } else if store.canQueueQuote(source) {
          Text(source.quote.isEmpty ? language.text(.iosDraftReferencesKept) : source.quote)
            .font(.footnote).lineLimit(3).foregroundStyle(.secondary)
        }
      }
    }.animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: draft.sources.map(\.citationKey))
  }

  @ViewBuilder private func quoteActions(_ source: SourceReference, draft: QueuedMessage) -> some View {
    Button { replacingQuote = source } label: {
      Text(language.text(.iosReferenceLocalReplace)).frame(minHeight: 44)
    }.accessibilityIdentifier("draft-replace-quote")
    Button { updateQuote(source, in: draft, to: nil) } label: {
      Text(language.text(.iosReferenceRemove)).frame(minHeight: 44)
    }.accessibilityIdentifier("draft-remove-quote")
  }

  private func updateQuote(_ source: SourceReference, in draft: QueuedMessage, to record: ServiceRecord?) {
    guard !sending, let epoch = noteEditEpoch, epoch == store.connectionOwnerEpoch else { return }
    sending = true
    Task {
      defer { sending = false }
      do {
        try await store.changeRecoveredQuote(source, in: draft, to: record, epoch: epoch)
        error = nil
      } catch { self.error = language.workspaceMessageText(error.localizedDescription) }
    }
  }

  @ViewBuilder private func noteEditRecovery(_ draft: QueuedMessage, epoch: UUID) -> some View {
    if let source = noteEditSource {
      Text(language.text(.iosDraftCurrentOriginal).replacingOccurrences(of: "{version}", with: String(source.version))).font(.subheadline.weight(.semibold))
      Text(source.quote).textSelection(.enabled)
      Button(language.text(.iosDraftUseCurrent)) {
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
      Button(checkingNoteVersion ? language.text(.tagsLoadingShort) : language.text(.iosDraftReviewUpdated)) {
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
  @Environment(\.interfaceLanguage) private var language
  @State private var text = ""
  @State private var file: URL?
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ChatAudioPlayer(localURL: file)
      if media.transcript != nil {
        Text(language.text(.iosDraftTranscriptEditable)).font(.caption).foregroundStyle(.secondary)
        TextField(language.text(.iosDraftTranscript), text: $text, axis: .vertical).lineLimit(2...8)
          .accessibilityIdentifier("capture-edit-transcript")
      }
    }.task { text = media.transcript?.text ?? ""; file = try? await store.chatMediaURL(media) }
      .onChange(of: text) { _, value in
        store.updateUnsentTranscript(messageID, mediaID: media.id, text: value)
      }
  }
}

extension InterfaceLanguage {
 func draftErrorText(_ message:String)->String {
  switch message {
  case "Your original is still here. Try sending again.": return text(.iosDraftErrorSend)
  default: return message
  }
 }
}
