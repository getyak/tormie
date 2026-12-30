import SwiftUI
import UIKit

struct ReplyStateGlyph: View {
  let state: ReplyIndicatorState
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.interfaceLanguage) private var language
  var label: String {
    switch state {
    case .queued: language.text(.iosReplyQueued)
    case .working: language.text(.iosReplyWorking)
    case .ready: language.text(.iosReplyReady)
    case .attention: language.text(.iosReplyAttention)
    }
  }
  private var symbol: String {
    switch state {
    case .queued: "clock"
    case .working: "ellipsis.bubble"
    case .ready: "quote.bubble"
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
  @Environment(\.interfaceLanguage) private var language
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
          .accessibilityHint(language.text(.iosReplyOpenHint))
      } else { content }
    }
    .accessibilityLabel(language.text(.iosDiscussNote))
    .accessibilityValue(state == .ready ? language.text(newReply ? .iosReplyUnread : .iosReplyRead) : glyph.label)
    .accessibilityIdentifier("record-replies-" + recordID)
  }
  private var content: some View {
    HStack(spacing: 3) {
      glyph.opacity(state == .ready && summary == nil ? 0.65 : 1).accessibilityHidden(true).overlay(alignment: .topTrailing) {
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
  @Environment(\.interfaceLanguage) private var language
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
                  }.accessibilityLabel(language.text(.chatRetryReply)).disabled(retrying)
                }
              }
            }
            if let retryError { Text(language.repliesMessage(retryError)).font(.footnote).foregroundStyle(.secondary) }
            ForEach(replies) { message in
              VStack(alignment: .leading, spacing: 8) {
                HStack {
                  Text(store.messageAuthor(message)).font(.subheadline.weight(.semibold))
                  Spacer()
                  Menu {
                    Button(language.text(.chatCopy), systemImage: "doc.on.doc") { UIPasteboard.general.string = message.text }
                    if message.conversationID == store.state?.primaryConversationID {
                      Button(language.text(.viewCorrect), systemImage: "pencil") { correction = message }
                    }
                  } label: {
                    Image(systemName: "ellipsis").font(.subheadline).foregroundStyle(.secondary)
                      .frame(width: 44, height: 44).contentShape(Rectangle())
                  }.accessibilityLabel(language.text(.iosRepliesActions))
                }.onScrollVisibilityChange(threshold: 0.75) { visible in
                  if visible { Task { await store.markRecordReplyRead(messageID: message.id, context: context) } }
                }
                AssistantMarkdown(text: message.text, sources: message.inlineCitationSources,
                  usesSystemAppearance: true, onSource: { source = $0 })
                HStack {
                  if let reference = message.sources?.first(where: { $0.recordID == context.record.id }) {
                    Button { source = reference } label: {
                      Label(language.text(.librarySource), systemImage: "doc.text").labelStyle(.iconOnly)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityIdentifier("record-reply-source-" + message.id)
                  }
                  Spacer()
                  if store.canQuoteRecordFeedback(message, context: context) {
                    Button(language.text(.iosRepliesQuote), systemImage: "quote.bubble") {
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
                      Label(language.text(.prefsContinue), systemImage: "arrow.up.right").labelStyle(.iconOnly)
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
              Text(language.repliesMessage(error)).font(.subheadline).foregroundStyle(.secondary)
              Button(language.text(.authRetry)) { Task { await load() } }.frame(minHeight: 44)
            } else if nextCursor != nil {
              Button(language.text(.iosRepliesEarlier)) { Task { await load() } }.frame(minHeight: 44)
            } else if replies.isEmpty, !loading, activity != .attention, activity != .working, activity != .queued {
              Text(language.text(.iosRepliesEmpty)).foregroundStyle(.secondary)
            }
          }
        }.padding(.horizontal, 22).padding(.vertical, 12)
      }.navigationTitle(language.text(.iosRepliesTitle)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .topBarTrailing) {
            Button { dismiss() } label: { Image(systemName: "xmark") }
              .accessibilityLabel(language.text(.iosRepliesClose)).accessibilityIdentifier("record-replies-close")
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
  @Environment(\.interfaceLanguage) private var language
  @State private var text = ""
  var body: some View {
    NavigationStack {
      TextEditor(text: $text).padding().navigationTitle(language.text(.iosRepliesCorrection))
        .navigationBarTitleDisplayMode(.inline).toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosCancel)) { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button(language.text(.iosRepliesUseDraft)) {
              guard store.isCurrentRecordReplyContext(context), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
              let correction = "> " + message.text.replacingOccurrences(of: "\n", with: "\n> ") + "\n\n" + text
              Task { if await store.continueRecordReply(message, context: context, correction: correction) { dismiss() } }
            }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
    }.onChange(of: store.writingSessionID) { _, _ in dismiss() }
  }
}

struct NoteDiscussionView: View {
  let store: WorkspaceStore
  @Bindable var session: CardDiscussion
  @Environment(\.interfaceLanguage) private var language
  @State private var source: SourceReference?
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var focused = false
  @State private var followLatest = true
  @Namespace private var sourceZoom
  @State private var showReplies = false
  @State private var visibleReplies = Set<String>()
  private var record: ServiceRecord { session.context.record }
  private var latest: String? { store.recordReplyIndex[record.id]?.latestMessageID }

  private var referenceBar: some View {
    HStack(spacing: 4) {
      Button {
        if voice.active { voice.interrupt() }
        var ref = record.attachmentReference
        ref.purpose = "reference"
        source = ref
      } label: {
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 6) {
            Text(language.text(record.bodyIsDerivedTranscript ? .viewTranscript : .chatAnchor))
              .fontWeight(.medium).foregroundStyle(liveGreen)
            if let date = RecordTimestamp.date(record.capturedAt) {
              Text(date.formatted(.dateTime.month().day().hour().minute()
                .locale(Locale(identifier: language.rawValue)))).foregroundStyle(liveReadingAnnotation)
            }
          }.font(.caption).lineLimit(1)
          Text(excerpt).font(.subheadline).foregroundStyle(liveInk)
            .lineLimit(focused || typeSize.isAccessibilitySize ? 1 : 2)
        }
        .padding(.leading, 11)
        .overlay(alignment: .leading) { Capsule().fill(liveGreen.opacity(0.5)).frame(width: 3) }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .multilineTextAlignment(.leading).contentShape(Rectangle())
      }.buttonStyle(TormiePressStyle()).accessibilityHint(language.text(.chatViewSource))
        .accessibilityIdentifier("discussion-source")
      Button { if voice.active { voice.interrupt() }; showReplies = true } label: {
        Image(systemName: "clock.arrow.circlepath").font(.body).foregroundStyle(liveReadingAnnotation)
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.buttonStyle(TormiePressStyle()).accessibilityLabel(language.text(.chatHistory))
        .accessibilityIdentifier("discussion-replies")
    }.padding(.leading, 16).padding(.trailing, 12).padding(.vertical, 8)
      .overlay(alignment: .bottom) { Divider().padding(.horizontal, 16) }
  }
  private var excerpt: String {
    let words = ChatMarkdown.previewText(String(record.text.prefix(420)))
      .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return words.isEmpty ? (record.assets?.first?.filename ?? language.text(.calendarAttachment)) : words
  }

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.scenePhase) private var phase
  @State private var voice = ChatVoiceController()
  @State private var emojiInput = ChatEmojiInputState()
  @State private var emojiAnchor: ChatEmojiAnchor?
  @State private var showEmoji = false
  @State private var showActions = false
  @State private var showEditor = false
  @State private var voiceHeight: CGFloat = 420

  private var canSend: Bool {
    session.visible && !voice.active && session.canStage &&
      !session.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
  private func send() {
    guard canSend, store.currentDiscussion(session) else { return }
    followLatest = true
    session.perform(.send, store: store)
  }
  private func record(_ action: VoicePressIntent.Action) {
    voice.handleDraft(action, store: store, card: session)
  }
  private func openEmoji() {
    guard let range = emojiInput.prepare(body: session.draft),
      let anchor = ChatEmojiAnchor(draft: session.draft, selection: range, marked: false) else { return }
    emojiAnchor = anchor
    focused = false
    showEmoji = true
  }
  private func insertEmoji(_ value: String) {
    guard store.currentDiscussion(session), let edit = emojiAnchor?.replacing(with: value, in: session.draft) else { return }
    let caret = NSRange(location: edit.caret, length: 0)
    session.draft = edit.draft
    emojiAnchor = ChatEmojiAnchor(draft: edit.draft, selection: caret, marked: false)
    emojiInput.pendingSelection = caret
  }
  private var composer: some View {
    VStack(spacing: 6) {
      if let notice = voice.capture.error ?? voice.notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
      ChatInputBar(store: store, chatVoice: voice, draftBody: $session.draft,
        focused: $focused, emojiInput: emojiInput, agentName: "Tormie", fieldID: "discussion-draft",
        primary: voice.active || session.draft.isEmpty ? .voice : .send,
        isActive: session.visible, busy: voice.finishing, canRecord: store.canTranscribeVoice, allowsHold: true,
        canEmoji: true, canSend: canSend, keyboardEnabled: canSend && !showEditor && !showEmoji,
        saving: false, waiting: session.busy, showsActions: true, attachments: showActions,
        maximumVoiceHeight: voiceHeight, voiceDestination: .draft,
        voiceHint: language.text(.iosVoiceDraftHint),
        openActions: { showActions = true }, openEmoji: openEmoji,
        openEditor: { focused = false; showEditor = true },
        openRecorder: { record(.start); record(.lock) }, voiceAction: record, send: send)
    }.padding(.horizontal, 10).padding(.vertical, 8).background(conversationCanvas)
      .onChange(of: phase) { _, next in
        if next != .active && !voice.capture.requestingMicrophonePermission { voice.interrupt() }
      }
      .onChange(of: voice.capture.recording) { old, new in
        if old && !new && !voice.finishing { voice.interrupt() }
      }
      .onDisappear { voice.interrupt() }
      .sheet(isPresented: $showEmoji, onDismiss: { emojiAnchor = nil; focused = true }) {
        ChatEmojiPalette(insert: insertEmoji, done: { showEmoji = false }, reduceMotion: reduceMotion)
      }
      .sheet(isPresented: $showActions) {
        NavigationStack {
          List {
            Button { showActions = false; followLatest = true; session.perform(.insight(language.text(.iosInsight)), store: store) }
              label: { Label(language.text(.iosInsight), systemImage: "sparkles") }
              .disabled(session.busy || session.unconfirmed)
            Button { showActions = false; showReplies = true } label: {
              Label(language.text(.iosRepliesOther), systemImage: "clock.arrow.circlepath")
            }
          }.navigationTitle(language.text(.iosMessageActions)).navigationBarTitleDisplayMode(.inline)
        }.presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.height(222), .large])
      }
      .sheet(isPresented: $showEditor) {
        NavigationStack {
          TextEditor(text: $session.draft).font(.body).lineSpacing(4).padding(.horizontal, 16)
            .navigationTitle(language.text(.iosChatMessageDraft)).navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosDone)) { showEditor = false } }
              ToolbarItem(placement: .confirmationAction) { Button(language.text(.chatSend)) { send(); showEditor = false }.disabled(!canSend) }
            }
        }
      }
  }

  private func assistant(_ message: ServiceMessage? = nil, partial: String? = nil) -> some View {
    LiveAssistantBubble(discussion: session, store: store, isActive: session.visible, message: message,
      partialText: partial, failure: nil, runID: session.activeRun?.id ?? message?.id ?? "",
      onSource: { source = $0 }, onQuote: nil)
  }

  @ViewBuilder private func turn(_ message: ServiceMessage) -> some View {
    if message.role == "assistant" {
      assistant(message).onScrollVisibilityChange(threshold: 0.2) { visible in
        if visible { visibleReplies.insert(message.id); markRead() }
        else { visibleReplies.remove(message.id) }
      }
    } else {
      LiveMessageBubble(store: store, message: message, sourceZoom: sourceZoom,
        onSource: { if voice.active { voice.interrupt() }; source = $0 },
        discussionAnchor: record.attachmentReference)
    }
  }

  private func markRead() {
    guard let latest, visibleReplies.contains(latest), session.visible else { return }
    Task { await store.markRecordReplyRead(messageID: latest, context: session.context) }
  }

  var body: some View {
    VStack(spacing: 0) {
      referenceBar
      ScrollViewReader { proxy in
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 8) {
            if session.cursor != nil {
              Button(language.text(.chatEarlierMessages)) { Task { await session.earlier(store: store) } }
            }
            ForEach(session.messages) { message in turn(message) }
            ForEach(session.runs.reversed(), id: \.id) { run in
              if let id = run.id, let requests = run.toolRequests, !requests.isEmpty {
                ChatRunToolCards(activity: ChatRunActivity(id: id, requests: requests), store: store)
              }
            }
            if let text = session.queuedText {
              ChatMessageSurface(fromUser: true, indicator: { EmptyView() }) { ChatSentText(text: text) }
            }
            if session.busy {
              if session.activeRun?.partialText?.isEmpty == false ||
                (session.activeRun?.status != "awaiting_approval" && (session.activeRun != nil || session.requestingAI)) {
                assistant(partial: session.activeRun?.partialText)
              } else if session.binding == nil {
                ProgressView().frame(maxWidth: .infinity).padding()
              }
            } else if session.unconfirmed {
              HStack {
                Text(session.problem ?? language.text(.captureDeliveryFailed)).font(.footnote).foregroundStyle(.secondary)
                if session.canEditRejected {
                  Button(language.text(.iosRecEdit)) { session.editRejected(store: store) }
                }
                Button(language.text(.windowsRetry)) { session.perform(.retry, store: store) }
              }
            } else if let problem = session.problem {
              Text(problem).font(.footnote).foregroundStyle(.secondary)
              Button(language.text(.chatRefresh)) { session.perform(.refresh, store: store) }
            } else if let issue = session.runs.first?.error?.message {
              Text(issue).font(.footnote).foregroundStyle(.secondary)
            }
            Color.clear.frame(height: 1).id("discussion-bottom")
          }.padding(12).frame(maxWidth: .infinity, alignment: .leading)
        }.defaultScrollAnchor(.bottom, for: .initialOffset)
          .defaultScrollAnchor(.top, for: .alignment)
          .scrollDismissesKeyboard(.interactively)
          .onScrollPhaseChange { _, phase, context in
            if phase == .interacting { followLatest = false }
            if phase == .idle {
              let geometry = context.geometry
              followLatest = geometry.visibleRect.maxY >= geometry.contentSize.height - 12
            }
          }
          .onChange(of: focused) { _, active in
            guard active else { return }
            followLatest = true
            proxy.scrollTo("discussion-bottom", anchor: .bottom)
          }
          .onScrollGeometryChange(for: CGSize.self) {
            CGSize(width: $0.containerSize.height, height: $0.contentSize.height)
          } action: { _, _ in
            if followLatest { proxy.scrollTo("discussion-bottom", anchor: .bottom) }
          }
      }
      composer
    }.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { voiceHeight = max(140, $0 - 170) }
      .accessibilityElement(children: .contain).accessibilityIdentifier("note-discussion")
      .onAppear {
        session.visible = true
        session.perform(.open, store: store)
      }
      .environment(\.beforeOriginalPresentation, { if voice.active { voice.interrupt() } })
      .onChange(of: latest) { _, _ in markRead() }
      .onDisappear {
        session.visible = false
        store.releaseDiscussion(session)
      }
      .sheet(isPresented: $showReplies) { RecordRepliesSheet(store: store, context: session.context) }
      .sheet(isPresented: Binding(get: { source != nil }, set: { if !$0 { source = nil } })) {
        if let source, store.currentDiscussion(session) {
          LiveSourceSheet(store: store, source: source, referencedAssets: source.assets ?? store.referenceAssets(for: source),
            presentedFromChat: true)
        }
      }
  }
}

extension InterfaceLanguage {
  func repliesMessage(_ message: String) -> String {
    switch message {
    case "Keep or remove the current quote before adding this feedback.": return text(.iosRepliesQuoteError)
    case "Couldn’t load replies.": return text(.iosRepliesLoadError)
    default: return message
    }
  }
}
