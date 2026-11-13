import SwiftUI
import UIKit

struct ChatMessageActions: ViewModifier {
  let message: ServiceMessage?
  var reactionsAvailable: Bool
  var onQuote: (() -> Void)?
  var onSelect: (() -> Void)?
  var onReact: (() -> Void)?
  var onSource: (SourceReference) -> Void
  var assistantName = "Tormie"
  @State private var sharing: ShareCardDocument?
  @State private var showTime = false
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  func body(content: Content) -> some View {
    content.accessibilityElement(children: .contain)
    .accessibilityLabel(message?.role == "user" ? "Your message" : assistantName + " message")
    .accessibilityIdentifier(message.map { "chat-message-" + $0.id } ?? "chat-streaming-reply")
    .contextMenu {
      Group {
      if let message {
        if let onQuote { Button("Reply", systemImage: "arrowshape.turn.up.left", action: onQuote) }
        Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = ChatMessageShare.text(message) }
        Button("Share card", systemImage: "square.and.arrow.up") { beforeOriginalPresentation(); sharing = .messages([message], selected: [message.id]) }
        if let onSelect { Button("Select messages", systemImage: "checkmark.circle", action: onSelect) }
        if reactionsAvailable, let onReact { Button("React", systemImage: "face.smiling", action: onReact) }
        Button("Show time", systemImage: "clock") { beforeOriginalPresentation(); showTime = true }
        sourceActions(message)
      }
      }.onAppear { beforeOriginalPresentation() }
    }
    .accessibilityActions {
      if let message {
        if let onQuote { Button("Reply", action: onQuote) }
        Button("Copy") { UIPasteboard.general.string = ChatMessageShare.text(message) }
        Button("Share card") { beforeOriginalPresentation(); sharing = .messages([message], selected: [message.id]) }
        if let onSelect { Button("Select messages", action: onSelect) }
        if reactionsAvailable, let onReact { Button("React", action: onReact) }
        Button("Show time") { beforeOriginalPresentation(); showTime = true }
        ForEach(Array((message.sources ?? []).enumerated()), id: \.offset) { entry in
          Button("Open original \(entry.offset + 1), version \(entry.element.version)") { onSource(entry.element) }
        }
        ForEach(Array((message.memorySources ?? []).enumerated()), id: \.offset) { entry in
          Button("Open Memory source \(entry.offset + 1), version \(entry.element.version)") { onSource(entry.element) }
        }
      }
    }
    .sheet(item: $sharing) { ShareCardStudio(document: $0) }
    .alert("Message time", isPresented: $showTime) { Button("Done", role: .cancel) {} } message: {
      Text(message.flatMap { RecordTimestamp.date($0.createdAt) }.map {
        $0.formatted(date: .complete, time: .shortened)
      } ?? "Time unavailable")
    }
  }
  @ViewBuilder private func sourceActions(_ message: ServiceMessage) -> some View {
    if let sources = message.sources, !sources.isEmpty {
      Section("Referenced originals") {
        ForEach(Array(sources.enumerated()), id: \.offset) { entry in
          Button("Original \(entry.offset + 1) · version \(entry.element.version)") { onSource(entry.element) }
        }
      }
    }
    if let sources = message.memorySources, !sources.isEmpty {
      Section("Curated Memory sources") {
        ForEach(Array(sources.enumerated()), id: \.offset) { entry in
          Button("Memory source \(entry.offset + 1) · version \(entry.element.version)") { onSource(entry.element) }
        }
      }
    }
  }
}

struct ChatReactionStrip: View {
  let message: ServiceMessage
  var onReact: (() -> Void)?
  var assistantName = "Tormie"
  var body: some View {
    if let reactions = message.reactions, !reactions.isEmpty {
      HStack(spacing: 6) {
        ForEach(Array(reactions.enumerated()), id: \.offset) { entry in
          if let emoji = entry.element.emoji {
            Button { onReact?() } label: {
              Text(emoji).font(.callout).padding(.horizontal, 9).frame(minHeight: 32)
                .background(liveSurface, in: Capsule())
            }.buttonStyle(.plain).frame(minHeight: 44)
              .accessibilityLabel((entry.element.actor == "user" ? "Your reaction, " : assistantName + "’s reaction, ") + emoji)
              .accessibilityHint("Change your reaction")
          }
        }
      }
    }
  }
}

struct ChatReactionSheet: View {
  @Bindable var store: WorkspaceStore
  let message: ServiceMessage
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
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text("React to this message").font(.headline)
          Text(ChatMarkdown.previewText(message.text.isEmpty ? "Attached original" : message.text))
            .font(.callout).foregroundStyle(.secondary).lineLimit(3)
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 48))], spacing: 8) {
            ForEach(choices, id: \.self) { emoji in
              Button { save(emoji) } label: { Text(emoji).font(.title2).frame(minWidth: 48, minHeight: 48) }
                .buttonStyle(TormiePressStyle()).accessibilityLabel("React with " + emoji)
            }
          }
          HStack {
            TextField("Another emoji", text: $custom).font(.title2).frame(minHeight: 44)
              .accessibilityLabel("Custom reaction, one emoji").textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Use") { save(custom) }.disabled(!validCustom).frame(minWidth: 44, minHeight: 44)
          }
          if (store.messages.first { $0.id == message.id } ?? message).reactions?.contains(where: { $0.actor == "user" }) == true {
            Button("Remove my reaction", role: .destructive) { save(nil) }.frame(minHeight: 44)
          }
          Text("Your reaction is saved with this message. \(store.selectedConversationAgentName) can see it the next time you send a message.")
            .font(.footnote).foregroundStyle(.secondary)
          if saving { ProgressView("Saving reaction…") }
          if let error { Text(error).font(.footnote).foregroundStyle(.red) }
        }.padding(20).disabled(saving)
      }.navigationTitle("Reaction").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() }.disabled(saving) } }
    }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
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
      .accessibilityLabel(selecting ? (selected ? "Selected. " : "") + summary : "")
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
  private var distance: CGFloat {
    // Reserve the actual scaled label width by the time that stage is visible.
    // The rail stays clipped to the revealed space, outside the moving bubble.
    max(CGFloat(swipe.offset), (timeWidth + 12) * CGFloat(swipe.timeOpacity),
      (replyWidth + 12) * CGFloat(swipe.replyOpacity))
  }
  var body: some View {
    content().offset(x: -distance)
      .overlay {
        GeometryReader { geometry in
        VStack(alignment: .trailing, spacing: 5) {
          Group {
            if let date = timestamp.flatMap(RecordTimestamp.date) {
              Text(String(RecordTimestamp.cardLabel(date, timeZone: timeZone).suffix(5))).monospacedDigit()
            } else { Text("Time unavailable") }
          }.font(.caption2).foregroundStyle(.secondary).fixedSize()
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { timeWidth = $0 }
            .opacity(swipe.timeOpacity)
          if onReply != nil {
            Label("Reply", systemImage: "arrowshape.turn.up.left")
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
