import SwiftUI
import UIKit

struct RecordReplyIndicator: View {
  let summary: RecordReplySummary
  let unread: Bool
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 3) {
        Image(systemName: "bubble.right").font(.system(size: 15, weight: .regular))
          .overlay(alignment: .topTrailing) {
            if unread { Circle().fill(liveGreen).frame(width: 4, height: 4).offset(x: 3, y: -2) }
          }
        if summary.count > 1 { Text(summary.count > 99 ? "99+" : String(summary.count)).font(.caption2).monospacedDigit() }
      }.foregroundStyle(liveGreen).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.borderless)
      .accessibilityLabel(summary.count == 1 ? "Agent reply" : "\(summary.count) Agent replies")
      .accessibilityValue(unread ? "Unread" : "Read")
      .accessibilityHint("Opens saved replies")
      .accessibilityIdentifier("record-replies-" + summary.recordID)
  }
}

struct RecordRepliesSheet: View {
  @Bindable var store: WorkspaceStore
  let context: RecordReplyContext
  @Environment(\.dismiss) private var dismiss
  @State private var replies: [ServiceMessage] = []
  @State private var nextCursor: String?
  @State private var loading = false
  @State private var error: String?
  @State private var source: SourceReference?
  @State private var correction: ServiceMessage?
  private var current: Bool { store.isCurrentRecordReplyContext(context) }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 24) {
          if current {
            ForEach(replies) { message in
              VStack(alignment: .leading, spacing: 8) {
                HStack {
                  Text("Tormie").font(.subheadline.weight(.semibold))
                  Spacer()
                  Menu {
                    Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.text }
                    Button("Correct interpretation", systemImage: "pencil") { correction = message }
                  } label: {
                    Image(systemName: "ellipsis").font(.subheadline).foregroundStyle(.secondary)
                      .frame(width: 44, height: 44).contentShape(Rectangle())
                  }.accessibilityLabel("Reply actions")
                }.onScrollVisibilityChange(threshold: 0.75) { visible in
                  if visible { Task { await store.markRecordReplyRead(messageID: message.id, context: context) } }
                }
                AssistantMarkdown(text: message.text).textSelection(.enabled)
                HStack {
                  if let reference = message.sources?.first(where: { $0.recordID == context.record.id }) {
                    Button("Source", systemImage: "doc.text") { source = reference }
                      .accessibilityIdentifier("record-reply-source-" + message.id)
                  }
                  Spacer()
                  Button("Continue", systemImage: "arrow.up.right") {
                    Task { if await store.continueRecordReply(message, context: context) { dismiss() } }
                  }.accessibilityIdentifier("record-reply-continue-" + message.id)
                }.font(.subheadline).foregroundStyle(liveGreen).frame(minHeight: 44)
              }.accessibilityElement(children: .contain)
                .accessibilityIdentifier("record-reply-" + message.id)
              if message.id != replies.last?.id { Divider() }
            }
            if loading { ProgressView().frame(maxWidth: .infinity).padding() }
            if let error {
              Text(error).font(.subheadline).foregroundStyle(.secondary)
              Button("Try again") { Task { await load() } }.frame(minHeight: 44)
            } else if nextCursor != nil {
              Button("Earlier replies") { Task { await load() } }.frame(minHeight: 44)
            } else if replies.isEmpty, !loading {
              Text("No saved replies.").foregroundStyle(.secondary)
            }
          }
        }.padding(.horizontal, 22).padding(.vertical, 12)
      }.navigationTitle("Replies").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .topBarTrailing) {
            Button { dismiss() } label: { Image(systemName: "xmark") }
              .accessibilityLabel("Close replies").accessibilityIdentifier("record-replies-close")
          }
        }
        .navigationDestination(isPresented: Binding(get: { source != nil }, set: { if !$0 { source = nil } })) {
          if let source, current {
            LiveSourceSheet(store: store, source: source, referencedAssets: source.assets ?? store.referenceAssets(for: source))
          }
        }
        .sheet(item: $correction) { message in
          RecordReplyCorrection(store: store, context: context, message: message)
        }
    }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
      .task { replies = store.cachedRecordReplies(context); await load() }
      .onChange(of: store.conversationEntryRevision) { _, _ in dismiss() }
      .onChange(of: store.writingSessionID) { _, _ in dismiss() }
      .onChange(of: store.identity) { _, _ in dismiss() }
      .onChange(of: store.serverAddress) { _, _ in dismiss() }
  }
  private func load() async {
    guard !loading, current else { return }
    loading = true; error = nil
    defer { loading = false }
    do {
      let page = try await store.loadRecordReplies(context, cursor: nextCursor)
      guard current, !Task.isCancelled else { return }
      replies = RecordReplyTimeline.merging(replies, with: page.messages)
      nextCursor = page.nextCursor
    } catch is CancellationError {} catch {
      guard current, !Task.isCancelled else { return }
      self.error = "Couldn’t load replies."
    }
  }
}

private struct RecordReplyCorrection: View {
  @Bindable var store: WorkspaceStore
  let context: RecordReplyContext
  let message: ServiceMessage
  @Environment(\.dismiss) private var dismiss
  @State private var text = ""
  var body: some View {
    NavigationStack {
      TextEditor(text: $text).padding().navigationTitle("Correction")
        .navigationBarTitleDisplayMode(.inline).toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button("Use draft") {
              guard store.isCurrentRecordReplyContext(context), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
              let correction = "> " + message.text.replacingOccurrences(of: "\n", with: "\n> ") + "\n\n" + text
              store.messageDraft += (store.messageDraft.isEmpty ? "" : "\n\n") + correction
              Task { if await store.continueRecordReply(message, context: context) { dismiss() } }
            }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
    }.onChange(of: store.writingSessionID) { _, _ in dismiss() }
  }
}
