import SwiftUI
import UIKit

// Let the list and workspace pager take drags. Only a recognized hold
// needs a local anchor, especially when a long reply extends offscreen.
private struct MessageActionHold: UIGestureRecognizerRepresentable {
  let present: (CGPoint) -> Void

  func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
    let hold = UILongPressGestureRecognizer()
    hold.minimumPressDuration = 0.4
    hold.allowableMovement = 12
    return hold
  }

  func handleUIGestureRecognizerAction(_ hold: UILongPressGestureRecognizer, context: Context) {
    guard hold.state == .began else { return }
    present(context.converter.location(in: .local))
  }
}

struct ChatMessageActions: ViewModifier {
  let message: ServiceMessage?
  var reactionsAvailable: Bool
  var onQuote: (() -> Void)?
  var onSelect: (() -> Void)?
  var onReact: (() -> Void)?
  var onSource: (SourceReference) -> Void
  var assistantName = "Tormie"
  var onShowReply: (() -> Void)? = nil
  var quickReaction: ((String) async -> String?)? = nil
  @State private var reactionError: String?
  var shareOwner: WorkspaceIdentity? = nil
  var shareEpoch: UUID? = nil
  var shareIsCurrent: @MainActor (WorkspaceIdentity, UUID?) -> Bool = { _, _ in true }
  @State private var sharingOwner: WorkspaceIdentity?
  @State private var sharingEpoch: UUID?
  @State private var sharing: ShareCardDocument?
  @State private var showTime = false
  @State private var showingQuickActions = false
  @State private var quickActionsAnchor: PopoverAttachmentAnchor = .point(.center)
  @State private var showingMoreActions = false
  @State private var pendingAction: (() -> Void)?
  @State private var showingSources = false
  @State private var pendingSource: SourceReference?
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @Environment(\.interfaceLanguage) private var language
  private func presentShare(_ message: ServiceMessage) {
    sharingOwner = shareOwner; sharingEpoch = shareEpoch
    sharing = .messages([message], selected: [message.id])
  }
  func body(content: Content) -> some View {
    actionSurface(content).accessibilityElement(children: .contain)
    .accessibilityLabel(message?.role == "user" ? language.text(.chatYourMessage) : language.text(.iosChatAssistantMessage).replacingOccurrences(of: "{name}", with: assistantName))
    .accessibilityIdentifier(message.map { "chat-message-" + $0.id } ?? "chat-streaming-reply")
    .accessibilityActions {
      if let message {
        if let onQuote { Button(language.text(.chatReply), action: onQuote) }
        Button(language.text(.chatCopy)) { UIPasteboard.general.string = ChatMessageShare.text(message) }
        Button(language.text(.iosCardShare)) { beforeOriginalPresentation(); presentShare(message) }
        if let onSelect { Button(language.text(.iosChatSelectMessages), action: onSelect) }
        if reactionsAvailable, let onReact { Button(language.text(.chatReact), action: onReact) }
        if let onShowReply { Button(language.text(.iosChatGoToReply), action: onShowReply) }
        Button(language.text(.iosChatShowTime)) { beforeOriginalPresentation(); showTime = true }
        if !message.replySourceList.isEmpty {
          Button(language.text(.chatSources)) { openSources(message) }
        }
      }
    }
    .sheet(item: $sharing) { document in
      if let owner = sharingOwner {
        ShareCardStudio(document: document, owner: owner, isCurrent: { shareIsCurrent(owner, sharingEpoch) })
      } else { ShareCardStudio(document: document) }
    }
    .sheet(isPresented: $showingSources, onDismiss: {
      if let pendingSource { self.pendingSource = nil; onSource(pendingSource) }
    }) {
      if let message {
        SourcePreviewSheet(sources: message.replySourceList, onClose: { showingSources = false }) {
          pendingSource = $0
          showingSources = false
        }
      }
    }
    .alert(language.text(.iosChatSaveReactionFailed), isPresented: Binding(
      get: { reactionError != nil }, set: { if !$0 { reactionError = nil } }
    )) { Button(language.text(.iosDone), role: .cancel) {} } message: { Text(reactionError ?? "") }
    .alert(language.text(.iosChatMessageTime), isPresented: $showTime) { Button(language.text(.iosDone), role: .cancel) {} } message: {
      Text(message.flatMap { RecordTimestamp.date($0.createdAt) }.map {
        $0.formatted(date: .complete, time: .shortened)
      } ?? language.text(.iosCardTimeUnavailable))
    }
  }
  @ViewBuilder private func actionSurface(_ content: Content) -> some View {
    if let message {
      content
        .gesture(MessageActionHold { point in
          guard !showingQuickActions else { return }
          quickActionsAnchor = .rect(.rect(CGRect(origin: point, size: CGSize(width: 1, height: 1))))
          beforeOriginalPresentation()
          UIImpactFeedbackGenerator(style: .light).impactOccurred()
          showingMoreActions = false
          showingQuickActions = true
        })
        .popover(isPresented: $showingQuickActions, attachmentAnchor: quickActionsAnchor) {
          VStack(spacing: 0) {
            if reactionsAvailable, let quickReaction, let onReact {
              HStack(spacing: 0) {
                ForEach(["❤️", "👍", "😂", "😮"], id: \.self) { emoji in
                  Button {
                    chooseAction { Task { reactionError = await quickReaction(emoji) } }
                  } label: {
                    Text(emoji).font(.title2).frame(width: 44, height: 44).contentShape(Rectangle())
                  }.accessibilityLabel(language.text(.iosChatReactWith).replacingOccurrences(of: "{emoji}", with: emoji))
                }
                Button { chooseAction(onReact) } label: {
                  Image(systemName: "plus.circle").font(.title2).foregroundStyle(.secondary)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
                }.accessibilityLabel(language.text(.iosChatMoreReactions))
              }.dynamicTypeSize(...DynamicTypeSize.xxxLarge)
              Divider()
            }
            if let onQuote { actionRow(language.text(.chatReply), "arrowshape.turn.up.left", action: onQuote) }
            actionRow(language.text(.chatCopy), "doc.on.doc") { UIPasteboard.general.string = ChatMessageShare.text(message) }
            if !message.replySourceList.isEmpty { actionRow(language.text(.chatSources), "square.stack") { openSources(message) } }
            actionRow(language.text(.iosCardShare), "square.and.arrow.up") { presentShare(message) }
            if showingMoreActions {
              Divider()
              if let onSelect { actionRow(language.text(.iosChatSelectMessages), "checkmark.circle", action: onSelect) }
              if let onShowReply { actionRow(language.text(.iosChatGoToReply), "arrow.turn.down.right", action: onShowReply) }
              actionRow(language.text(.iosChatShowTime), "clock") { showTime = true }
            } else {
              Button { showingMoreActions = true } label: {
                Label(language.text(.iosChatMoreActions), systemImage: "ellipsis")
                  .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                  .padding(.horizontal, 10).contentShape(Rectangle())
              }
            }
          }.frame(width: 220).padding(6).buttonStyle(.plain).foregroundStyle(.primary)
            .presentationCompactAdaptation(.popover)
            .onDisappear {
              let action = pendingAction
              pendingAction = nil
              action?()
            }
        }
    } else { content }
  }
  private func actionRow(_ title: String, _ symbol: String, action: @escaping () -> Void) -> some View {
    Button {
      chooseAction(action)
    } label: {
      Label(title, systemImage: symbol)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.horizontal, 10)
        .contentShape(Rectangle())
    }
  }
  private func chooseAction(_ action: @escaping () -> Void) {
    pendingAction = action
    showingQuickActions = false
  }
  private func openSources(_ message: ServiceMessage) {
    let sources = message.replySourceList
    if sources.count == 1, let source = sources.first { onSource(source) }
    else if !sources.isEmpty { beforeOriginalPresentation(); showingSources = true }
  }
}

struct ChatReactionStrip: View {
  let message: ServiceMessage
  var onReact: (() -> Void)?
  var assistantName = "Tormie"
  var shareOwner: WorkspaceIdentity? = nil
  var shareEpoch: UUID? = nil
  var shareIsCurrent: @MainActor (WorkspaceIdentity, UUID?) -> Bool = { _, _ in true }
  @State private var sharingOwner: WorkspaceIdentity?
  @State private var sharingEpoch: UUID?
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    if let reactions = message.reactions, !reactions.isEmpty {
      HStack(spacing: 6) {
        ForEach(Array(reactions.enumerated()), id: \.offset) { entry in
          if let emoji = entry.element.emoji {
            Button { onReact?() } label: {
              Text(emoji).font(.callout).padding(.horizontal, 9).frame(minHeight: 32)
                .background(liveSurface, in: Capsule())
                .frame(minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain)
              .accessibilityLabel((entry.element.actor == "user" ? language.text(.iosChatYourReactionLabel) : language.text(.iosChatAssistantReactionLabel).replacingOccurrences(of: "{name}", with: assistantName)).replacingOccurrences(of: "{emoji}", with: emoji))
              .accessibilityHint(language.text(.iosChatChangeReactionHint))
          }
        }
      }
    }
  }
}

struct ChatReactionSheet: View {
  @Bindable var store: WorkspaceStore
  let message: ServiceMessage
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @State private var custom = ""
  @State private var saving = false
  @State private var error: String?
  @State private var requestID = UUID()
  @State private var requestedValue = ""
  private let choices = ["❤️", "👍", "😂", "😮", "😢", "🙏", "😊", "🥰", "🤔", "👏", "🎉", "💡", "👀", "🔥", "💯", "✅", "🙌", "💪", "😅", "😌", "🫶", "✨", "🌱", "🤝"]
  private var validCustom: Bool {
    custom.count == 1 && custom.utf8.count <= 64 && custom.unicodeScalars.contains {
      $0.properties.isEmojiPresentation || ($0.properties.isEmoji && $0.value > 0x7F) || $0.value == 0x20E3
    }
  }
  private var hasUserReaction: Bool {
    (store.messages.first { $0.id == message.id } ?? message).reactions?.contains { $0.actor == "user" } == true
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text(language.text(.iosChatReactTitle)).font(.headline)
          Text(ChatMarkdown.previewText(message.text.isEmpty ? language.text(.chatAttachedOriginal) : message.text))
            .font(.callout).foregroundStyle(.secondary).lineLimit(3)
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 48))], spacing: 8) {
            ForEach(choices, id: \.self) { emoji in
              Button { save(emoji) } label: { Text(emoji).font(.title2).frame(minWidth: 48, minHeight: 48) }
                .buttonStyle(TormiePressStyle()).accessibilityLabel(language.text(.iosChatReactWith).replacingOccurrences(of: "{emoji}", with: emoji))
            }
          }
          HStack {
            TextField(language.text(.iosChatAnotherEmoji), text: $custom).font(.title2).frame(minHeight: 44)
              .accessibilityLabel(language.text(.iosChatCustomReactionAccessibility)).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button { save(custom) } label: { Text(language.text(.iosAppsUse)).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }.disabled(!validCustom)
          }
          Text(language.text(.iosChatReactionSavedNote).replacingOccurrences(of: "{name}", with: store.selectedConversationAgentName))
            .font(.footnote).foregroundStyle(.secondary)
          if saving { ProgressView(language.text(.iosChatSavingReaction)) }
          if let error { Text(error).font(.footnote).foregroundStyle(.red) }
        }.padding(20).disabled(saving)
      }.navigationTitle(language.text(.iosChatReactionTitle)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosDone)) { dismiss() }.disabled(saving) }
          ToolbarItem(placement: .topBarTrailing) {
            if hasUserReaction {
              Button(language.text(.iosChatRemoveReaction), systemImage: "minus.circle") { save(nil) }
                .labelStyle(.iconOnly).disabled(saving)
            }
          }
        }
        .tint(.primary)
    }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
      .presentationBackground(conversationCanvas)
      .interactiveDismissDisabled(saving)
  }
  private func save(_ emoji: String?) {
    let value = emoji ?? "remove"
    if requestedValue != value { requestID = UUID(); requestedValue = value }
    saving = true; error = nil
    Task {
      error = await store.react(to: message, emoji: emoji, requestID: requestID)
      saving = false
      if error == nil { dismiss() }
    }
  }
}

struct ChatSelectableRow<Content: View>: View {
  let selecting: Bool
  let selected: Bool
  let summary: String
  let toggle: () -> Void
  @Environment(\.interfaceLanguage) private var language
  @ViewBuilder var content: () -> Content
  var body: some View {
    HStack(alignment: .center, spacing: 10) {
      if selecting {
        Image(systemName: selected ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(liveGreen)
          .frame(width: 28).accessibilityHidden(true)
      }
      content().allowsHitTesting(!selecting)
    }.contentShape(Rectangle())
      .gesture(TapGesture().onEnded { _ in toggle() }, including: selecting ? .all : .none)
      .accessibilityElement(children: selecting ? .ignore : .contain)
      .accessibilityLabel(selecting ? (selected ? language.text(.iosChatSelectedPrefix) : "") + summary : "")
      .accessibilityAddTraits(selected ? .isSelected : [])
      .accessibilityAction { if selecting { toggle() } }
  }
}

struct ChatTimestampReveal<Content: View>: View {
  let timestamp: String?
  let active: Bool
  let context: String
  var onReply: (() -> Void)?
  @ViewBuilder var content: () -> Content
  @State private var swipe = ChatSwipeReplyState()
  @State private var touchY = 0.0
  @State private var railHeight: CGFloat = 0
  @State private var timeWidth: CGFloat = 0
  @State private var replyWidth: CGFloat = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.timeZone) private var timeZone
  @Environment(\.interfaceLanguage) private var language
  private var distance: CGFloat {
    // Reserve the actual scaled label width by the time that stage is visible.
    // The rail stays clipped to the revealed space, outside the moving bubble.
    max(CGFloat(swipe.offset), (timeWidth + 12) * CGFloat(swipe.timeOpacity),
      (replyWidth + 12) * CGFloat(swipe.replyOpacity))
  }
  var body: some View {
    content().offset(x: -distance)
      .overlay {
        if swipe.travel > 0 {
        GeometryReader { geometry in
        VStack(alignment: .trailing, spacing: 5) {
          Group {
            if let date = timestamp.flatMap(RecordTimestamp.date) {
              Text(String(RecordTimestamp.cardLabel(date, timeZone: timeZone).suffix(5))).monospacedDigit()
            } else { Text(language.text(.iosCardTimeUnavailable)) }
          }.font(.caption2).foregroundStyle(.secondary).fixedSize()
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { timeWidth = $0 }
            .opacity(swipe.timeOpacity)
          if onReply != nil {
            Label(language.text(.chatReply), systemImage: "arrowshape.turn.up.left")
              .font(.caption.weight(swipe.armed ? .semibold : .regular))
              .foregroundStyle(swipe.armed ? liveGreen : .secondary)
              .fixedSize()
              .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { replyWidth = $0 }
              .opacity(swipe.replyOpacity)
          }
        }.fixedSize()
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { railHeight = $0 }
          .frame(width: max(0, distance - 6), alignment: .trailing).clipped()
          .position(x: geometry.size.width - max(0, distance - 6) / 2,
            y: min(max(CGFloat(touchY), min(railHeight / 2, geometry.size.height / 2)),
              max(geometry.size.height / 2, geometry.size.height - railHeight / 2)))
          .accessibilityHidden(true).allowsHitTesting(false)
        }
        }
      }
      .background(ChatTimestampPan(active: active, context: context) { travel, phase, eventContext, anchorY in
        guard active, eventContext == context else { return }
        if phase == .began { touchY = anchorY }
        let wasArmed = swipe.armed
        let commit: Bool
        if phase == .ended {
          commit = withAnimation(reduceMotion ? nil : .spring(duration: 0.26, bounce: 0)) {
            swipe.update(travel: travel, phase: phase, context: context, canReply: onReply != nil)
          }
        } else {
          commit = swipe.update(travel: travel, phase: phase, context: context, canReply: onReply != nil)
        }
        if !wasArmed, swipe.armed { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        if commit { onReply?() }
      })
      .onChange(of: active) { _, active in if !active { swipe.reset() } }
      .onChange(of: context) { _, _ in swipe.reset() }
      .onDisappear { swipe.reset() }
  }
}

private struct ChatTimestampPan: UIViewRepresentable {
  let active: Bool
  let context: String
  var changed: (Double, ChatSwipePhase, String, Double) -> Void
  func makeUIView(context: Context) -> ChatTimestampPanView { ChatTimestampPanView() }
  func updateUIView(_ view: ChatTimestampPanView, context: Context) {
    view.configure(active: active, context: self.context, changed: changed)
  }
  static func dismantleUIView(_ view: ChatTimestampPanView, coordinator: ()) { view.detach() }
}
