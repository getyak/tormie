import AVKit
import SwiftUI

// Undo opens its own durable draft, leaving any newer composer untouched.
enum CaptureEditSelection: Identifiable {
  case record(QueuedCapture)
  case message(QueuedMessage)
  var id: UUID { switch self { case .record(let item): item.id; case .message(let item): item.id } }
  var text: String { switch self { case .record(let item): item.text; case .message(let item): item.text } }
}

struct CaptureDeliveryShelf: View {
  @Bindable var store: WorkspaceStore
  var onEdit: (CaptureEditSelection) -> Void
  var body: some View {
    TimelineView(.periodic(from: .now, by: 0.2)) { context in
      VStack(spacing: 6) {
        ForEach(store.pending.filter { $0.canUndo(at: context.date) }) { capture in
          receipt(title: capture.kind == "video" ? "Video queued" : "Voice queued", deadline: capture.notBefore!, now: context.date) {
            Task { if let draft = await store.undoCapture(capture.id) { onEdit(.record(draft)) } }
          }
        }
        ForEach(store.pendingMessages.filter { $0.canUndo(at: context.date) }) { message in
          receipt(title: "Message queued", deadline: message.notBefore!, now: context.date) {
            Task { if let draft = await store.undoMessage(message.id) { onEdit(.message(draft)) } }
          }
        }
      }
    }.frame(maxWidth: 340).padding(.horizontal, 20)
  }
  private func receipt(title: String, deadline: Date, now: Date, undo: @escaping () -> Void) -> some View {
    HStack(spacing: 10) {
      ZStack {
        Circle().stroke(liveGreen.opacity(0.12), lineWidth: 2)
        Circle().trim(from: 0, to: min(1, max(0, deadline.timeIntervalSince(now) / 5)))
          .stroke(liveGreen, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
      }.frame(width: 18, height: 18).accessibilityHidden(true)
      Text(title).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
      Button("Undo", action: undo).font(.subheadline.weight(.semibold)).frame(minWidth: 52, minHeight: 44)
        .accessibilityIdentifier("capture-undo-" + title.lowercased().replacingOccurrences(of: " ", with: "-"))
    }.padding(.leading, 16).padding(.trailing, 8).foregroundStyle(liveInk)
      .glassEffect(.regular, in: .capsule).accessibilityElement(children: .contain)
  }
}

struct CaptureDraftLibrary: View {
  @Environment(\.dismiss) private var dismiss
  @Bindable var store: WorkspaceStore
  @State private var selected: CaptureEditSelection?
  var body: some View {
    NavigationStack {
      List {
        ForEach(store.captureDrafts) { draft in
          Button { selected = .record(draft) } label: {
            Label(draft.text.isEmpty ? (draft.kind == "video" ? "Video draft" : "Voice draft") : draft.text,
              systemImage: draft.kind == "video" ? "video" : "waveform").lineLimit(2).frame(minHeight: 44)
          }
        }
        ForEach(store.unsentMessageDrafts) { draft in
          Button { selected = .message(draft) } label: {
            Label(draft.text.isEmpty ? "Message draft" : draft.text, systemImage: "bubble.left").lineLimit(2).frame(minHeight: 44)
          }
        }
      }.navigationTitle("Unsent captures")
        .overlay { if store.captureDrafts.isEmpty && store.unsentMessageDrafts.isEmpty { Text("Your undone captures will stay here.").foregroundStyle(.secondary) } }
    }.sheet(item: $selected, onDismiss: {
      if store.captureDrafts.isEmpty && store.unsentMessageDrafts.isEmpty { dismiss() }
    }) { CaptureDraftEditor(store: store, selection: $0) }
      .onChange(of: store.captureDrafts.count + store.unsentMessageDrafts.count) { old, new in
        if old > 0, new == 0, selected == nil { dismiss() }
      }
      .overlay(alignment: .bottom) {
        CaptureDeliveryShelf(store: store) { selected = $0 }.padding(.bottom, 12)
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
            else if let file { ChatAudioPlayer(localURL: file, title: "Original recording") }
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
                case .record(let item): saved = await store.resendCapture(item, text: text)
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
