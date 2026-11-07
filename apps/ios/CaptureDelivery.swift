import AVKit
import SwiftUI

// Undo opens its own durable draft, leaving any newer composer untouched.
enum CaptureEditSelection: Identifiable {
  case record(QueuedCapture)
  case message(QueuedMessage)
  var id: UUID { switch self { case .record(let item): item.id; case .message(let item): item.id } }
  var text: String { switch self { case .record(let item): item.text; case .message(let item): item.text } }
}

struct CaptureDraftLibrary: View {
  @Environment(\.dismiss) private var dismiss
  @Bindable var store: WorkspaceStore
  @State private var selected: CaptureEditSelection?
  var body: some View {
    NavigationStack {
      List {
        ForEach(store.captureDrafts) { draft in
          let kind = draft.kind ?? draft.localMedia?.kind
          let title = kind == "audio" ? "Voice draft" : (kind == "video" ? "Video draft" : (draft.localMedia?.filename ?? "Capture draft"))
          let symbol = kind == "audio" ? "waveform" : (kind == "video" ? "video" : (kind == "image" ? "photo" : "doc"))
          Button { selected = .record(draft) } label: {
            Label(draft.text.isEmpty ? title : draft.text,
              systemImage: symbol).lineLimit(2).frame(minHeight: 44)
          }
        }
        ForEach(store.unsentMessageDrafts) { draft in
          Button { selected = .message(draft) } label: {
            Label(draft.text.isEmpty ? "Message draft" : draft.text, systemImage: "bubble.left").lineLimit(2).frame(minHeight: 44)
          }
        }
      }.navigationTitle("Unsent captures")
        .overlay { if store.captureDrafts.isEmpty && store.unsentMessageDrafts.isEmpty { Text("Unsent recordings stay here.").foregroundStyle(.secondary) } }
    }.sheet(item: $selected, onDismiss: {
      if store.captureDrafts.isEmpty && store.unsentMessageDrafts.isEmpty { dismiss() }
    }) { CaptureDraftEditor(store: store, selection: $0) }
      .onChange(of: store.captureDrafts.count + store.unsentMessageDrafts.count) { old, new in
        if old > 0, new == 0, selected == nil { dismiss() }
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
  @Environment(\.dismiss) private var dismiss
  init(store: WorkspaceStore, selection: CaptureEditSelection) {
    self.store = store; self.selection = selection; _text = State(initialValue: selection.text)
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          switch selection {
          case .record(let capture):
            if capture.kind == "video", let player { VideoPlayer(player: player).frame(height: 240) }
            else if capture.kind == "image", let media = capture.localMedia { ChatLocalImage(store: store, media: media, height: 240, opensViewer: true) }
            else if capture.kind == "audio", let file { ChatAudioPlayer(localURL: file, title: "Original recording") }
            else if let media = capture.localMedia { Label(media.filename, systemImage: "doc") }
            Text(capture.transcriptProvider == nil ? "Caption" : "Transcript · editable").font(.caption).foregroundStyle(.secondary)
          case .message(let message):
            ForEach(message.attachments ?? []) { media in
              if media.kind == "image" { ChatLocalImage(store: store, media: media, height: 180) }
              else if media.kind == "audio" { UnsentVoiceTranscript(store: store, messageID: message.id, media: media) }
              else { Label(media.filename, systemImage: "doc") }
            }
            if !message.sources.isEmpty { Text("Your selected references are kept with this draft.").font(.footnote).foregroundStyle(.secondary) }
          }
          TextEditor(text: $text).font(.body).frame(minHeight: 160).scrollContentBackground(.hidden)
            .accessibilityLabel("Capture draft").accessibilityIdentifier("capture-edit-text")
          if let error { Text(error).font(.footnote).foregroundStyle(.red) }
        }.padding(20).disabled(sending)
      }.navigationTitle("Edit before sending").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() }.disabled(sending) }
          ToolbarItem(placement: .confirmationAction) {
            Button(sending ? "Saving…" : "Send") {
              sending = true
              Task {
                let saved: Bool
                switch selection {
                case .record(let item):
                  saved = await store.resendCapture(item, text: text)
                  if saved, store.recordDraft == item.text { store.recordDraft = "" }
                case .message(let item): saved = await store.resendMessage(item, text: text)
                }
                sending = false
                if saved { dismiss() } else { error = "Your original is still here. Try sending again." }
              }
            }.disabled(sending || text.utf8.count > 256_000).accessibilityIdentifier("capture-edit-send")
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
