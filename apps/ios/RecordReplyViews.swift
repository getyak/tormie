import SwiftUI
import UIKit

struct ReplyStateGlyph: View {
  let state: ReplyIndicatorState
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorScheme) private var colorScheme
  var label: String {
    switch state {
    case .queued: "Reply waiting to sync"
    case .working: "Tormie is replying"
    case .ready: "Reply ready"
    case .attention: "Reply needs attention"
    }
  }
  private var symbol: String {
    switch state {
    case .queued: "clock"
    case .working: "ellipsis.bubble"
    case .ready: "bubble.right"
    case .attention: "exclamationmark.circle"
    }
  }
  private var tint: Color {
    switch state {
    case .queued: .secondary
    case .attention: colorScheme == .dark ? Color(red: 1, green: 0.74, blue: 0.38) : Color(red: 0.58, green: 0.34, blue: 0.10)
    case .working, .ready: colorScheme == .dark ? Color(red: 0.68, green: 0.83, blue: 0.74) : liveGreen
    }
  }
  var body: some View {
    Image(systemName: symbol).font(.system(size: 15, weight: .regular))
      .foregroundStyle(tint).contentTransition(.identity)
      .symbolEffect(.pulse, options: .repeat(2), isActive: state == .working && !reduceMotion)
      .accessibilityLabel(label)
  }
}

struct RecordReplyIndicator: View {
  let recordID: String
  let state: ReplyIndicatorState
  let summary: RecordReplySummary?
  let unread: Bool
  let action: (() -> Void)?
  private var glyph: ReplyStateGlyph { ReplyStateGlyph(state: state) }
  private var newReply: Bool { state == .ready && unread }
  var body: some View {
    Group {
      if let action {
        Button(action: action) { content }.buttonStyle(.borderless)
          .accessibilityHint("Opens replies for this note")
      } else { content }
    }
    .accessibilityLabel(state == .ready ? ((summary?.count ?? 0) > 1 ? "\(summary?.count ?? 0) Agent replies" : "Agent reply") : glyph.label)
    .accessibilityValue(state == .ready ? (newReply ? "Unread" : "Read") : "")
    .accessibilityIdentifier("record-replies-" + recordID)
  }
  private var content: some View {
    HStack(spacing: 3) {
      glyph.accessibilityHidden(true).overlay(alignment: .topTrailing) {
        if newReply { Circle().fill(Color.accentColor).frame(width: 5, height: 5).offset(x: 3, y: -2) }
      }
      if state == .ready, let summary, summary.count > 1 {
        Text(summary.count > 99 ? "99+" : String(summary.count)).font(.caption2).monospacedDigit()
      }
    }.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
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
  @State private var retryError: String?
  @State private var needsFirstPage = false
  @State private var source: SourceReference?
  @State private var correction: ServiceMessage?
  @State private var retrying = false
  private var current: Bool { store.isCurrentRecordReplyContext(context) }
  private var activity: ReplyIndicatorState? { store.recordFeedbackIndicator(context.record.id) }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 24) {
          if current {
            if let issue = store.recordFeedbackIssue(context.record.id) {
              HStack(spacing: 12) {
                ReplyStateGlyph(state: .attention).accessibilityHidden(true)
                Text(issue).font(.footnote).foregroundStyle(.secondary)
                if store.feedbackCanRetry(context.record) {
                  Button {
                    Task {
                      retrying = true
                      retryError = await store.retryRecordFeedback(context)
                      retrying = false
                    }
                  } label: {
                    Image(systemName: "arrow.clockwise").frame(width: 44, height: 44)
                  }.accessibilityLabel("Retry reply").disabled(retrying)
                }
              }
            }
            if let retryError { Text(retryError).font(.footnote).foregroundStyle(.secondary) }
            ForEach(replies) { message in
              VStack(alignment: .leading, spacing: 8) {
                HStack {
                  Text(store.messageAuthor(message)).font(.subheadline.weight(.semibold))
                  Spacer()
                  Menu {
                    Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.text }
                    if message.conversationID == store.state?.primaryConversationID {
                      Button("Correct interpretation", systemImage: "pencil") { correction = message }
                    }
                  } label: {
                    Image(systemName: "ellipsis").font(.subheadline).foregroundStyle(.secondary)
                      .frame(width: 44, height: 44).contentShape(Rectangle())
                  }.accessibilityLabel("Reply actions")
                }.onScrollVisibilityChange(threshold: 0.75) { visible in
                  if visible { Task { await store.markRecordReplyRead(messageID: message.id, context: context) } }
                }
                AssistantMarkdown(text: message.text, sources: message.inlineCitationSources,
                  usesSystemAppearance: true, onSource: { source = $0 })
                HStack {
                  if let reference = message.sources?.first(where: { $0.recordID == context.record.id }) {
                    Button { source = reference } label: {
                      Label("Source", systemImage: "doc.text").labelStyle(.iconOnly)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityIdentifier("record-reply-source-" + message.id)
                  }
                  Spacer()
                  if store.canQuoteRecordFeedback(message, context: context) {
                    Button("Quote in main conversation", systemImage: "quote.bubble") {
                      Task {
                        if await store.quoteRecordFeedback(message, context: context) { dismiss() }
                        else { retryError = "Keep or remove the current quote before adding this feedback." }
                      }
                    }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                  }
                  if message.conversationID == store.state?.primaryConversationID {
                    Button {
                      Task { if await store.continueRecordReply(message, context: context) { dismiss() } }
                    } label: {
                      Label("Continue", systemImage: "arrow.up.right").labelStyle(.iconOnly)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityIdentifier("record-reply-continue-" + message.id)
                  }
                }.font(.subheadline).foregroundStyle(.primary).frame(minHeight: 44)
              }.accessibilityElement(children: .contain)
                .accessibilityIdentifier("record-reply-" + message.id)
              if message.id != replies.last?.id { Divider() }
            }
            if replies.isEmpty, activity == .working || activity == .queued {
              ReplyStateGlyph(state: activity ?? .queued).frame(maxWidth: .infinity, minHeight: 44)
            } else if loading { ProgressView().frame(maxWidth: .infinity).padding() }
            if let error {
              Text(error).font(.subheadline).foregroundStyle(.secondary)
              Button("Try again") { Task { await load() } }.frame(minHeight: 44)
            } else if nextCursor != nil {
              Button("Earlier replies") { Task { await load() } }.frame(minHeight: 44)
            } else if replies.isEmpty, !loading, activity != .attention, activity != .working, activity != .queued {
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
    }.tint(.primary)
      .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
      .presentationBackground(notesCanvas)
      .task { replies = store.cachedRecordReplies(context); await load() }
      .onChange(of: activity) { _, next in
        if next == .ready {
          if loading { needsFirstPage = true }
          else { Task { await load(firstPage: true) } }
        }
      }
      .onChange(of: store.conversationEntryRevision) { _, _ in dismiss() }
      .onChange(of: store.writingSessionID) { _, _ in dismiss() }
      .onChange(of: store.identity) { _, _ in dismiss() }
      .onChange(of: store.serverAddress) { _, _ in dismiss() }
  }
  private func load(firstPage: Bool = false) async {
    guard !loading, current else { return }
    loading = true; error = nil
    defer {
      loading = false
      if needsFirstPage {
        needsFirstPage = false
        Task { await load(firstPage: true) }
      }
    }
    do {
      let page = try await store.loadRecordReplies(context, cursor: firstPage ? nil : nextCursor)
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
              Task { if await store.continueRecordReply(message, context: context, correction: correction) { dismiss() } }
            }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
    }.onChange(of: store.writingSessionID) { _, _ in dismiss() }
  }
}
