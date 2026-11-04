import SwiftUI
import UIKit

struct ChatSharePayload: Identifiable { let id = UUID(); let text: String }
struct ChatTextShareSheet: UIViewControllerRepresentable {
  let text: String
  func makeUIViewController(context: Context) -> UIActivityViewController {
    UIActivityViewController(activityItems: [text], applicationActivities: nil)
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

struct ChatMessageActions: ViewModifier {
  let message: ServiceMessage?
  var reactionsAvailable: Bool
  var onQuote: (() -> Void)?
  var onSelect: (() -> Void)?
  var onReact: (() -> Void)?
  var onSource: (SourceReference) -> Void
  @State private var sharing: ChatSharePayload?
  @State private var showTime = false
  func body(content: Content) -> some View {
    content.accessibilityElement(children: .contain)
    .accessibilityLabel(message?.role == "user" ? "Your message" : "Tormie message")
    .accessibilityIdentifier(message.map { "chat-message-" + $0.id } ?? "chat-streaming-reply")
    .contextMenu {
      if let message {
        if let onQuote { Button("Reply", systemImage: "arrowshape.turn.up.left", action: onQuote) }
        Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = ChatMessageShare.text(message) }
        Button("Share text", systemImage: "square.and.arrow.up") { sharing = ChatSharePayload(text: ChatMessageShare.text(message)) }
        if let onSelect { Button("Select messages", systemImage: "checkmark.circle", action: onSelect) }
        if reactionsAvailable, let onReact { Button("React", systemImage: "face.smiling", action: onReact) }
        Button("Show time", systemImage: "clock") { showTime = true }
        sourceActions(message)
      }
    }
    .accessibilityActions {
      if let message {
        if let onQuote { Button("Reply", action: onQuote) }
        Button("Copy") { UIPasteboard.general.string = ChatMessageShare.text(message) }
        Button("Share text") { sharing = ChatSharePayload(text: ChatMessageShare.text(message)) }
        if let onSelect { Button("Select messages", action: onSelect) }
        if reactionsAvailable, let onReact { Button("React", action: onReact) }
        Button("Show time") { showTime = true }
        ForEach(Array((message.sources ?? []).enumerated()), id: \.offset) { entry in
          Button("Open original \(entry.offset + 1), version \(entry.element.version)") { onSource(entry.element) }
        }
        ForEach(Array((message.memorySources ?? []).enumerated()), id: \.offset) { entry in
          Button("Open Memory source \(entry.offset + 1), version \(entry.element.version)") { onSource(entry.element) }
        }
      }
    }
    .sheet(item: $sharing) { ChatTextShareSheet(text: $0.text) }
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
  var body: some View {
    if let reactions = message.reactions, !reactions.isEmpty {
      HStack(spacing: 6) {
        ForEach(Array(reactions.enumerated()), id: \.offset) { entry in
          if let emoji = entry.element.emoji {
            Button { onReact?() } label: {
              Text(emoji).font(.callout).padding(.horizontal, 9).frame(minHeight: 32)
                .background(liveSurface, in: Capsule())
            }.buttonStyle(.plain).frame(minHeight: 44)
              .accessibilityLabel((entry.element.actor == "user" ? "Your reaction, " : "Tormie’s reaction, ") + emoji)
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
          Text("Your reaction is saved with this message. Tormie can see it the next time you send a message.")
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
  @ViewBuilder var content: () -> Content
  @State private var distance: CGFloat = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    ZStack(alignment: .trailing) {
      if let date = timestamp.flatMap(RecordTimestamp.date) {
        Text(date, format: .dateTime.hour().minute()).font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
          .opacity(min(1, distance / 45)).accessibilityHidden(true)
      }
      content().offset(x: -distance)
    }.background(ChatTimestampPan(active: active && timestamp != nil) { travel, ended in
      if ended {
        withAnimation(reduceMotion ? nil : .spring(duration: 0.34, bounce: 0.22)) { distance = 0 }
      } else { distance = 88 * (1 - exp(-max(0, travel) / 95)) }
    })
      .onChange(of: active) { _, active in if !active { distance = 0 } }
  }
}

/// Observe only this bubble's leftward pan. Dynamic failure relationships avoid
/// retaining recycled rows in the workspace pager and preserve rightward paging.
private struct ChatTimestampPan: UIViewRepresentable {
  let active: Bool
  var changed: (CGFloat, Bool) -> Void
  func makeUIView(context: Context) -> ChatTimestampPanView { ChatTimestampPanView() }
  func updateUIView(_ view: ChatTimestampPanView, context: Context) { view.active = active; view.changed = changed; view.connect() }
  static func dismantleUIView(_ view: ChatTimestampPanView, coordinator: ()) { view.detach() }
}
private final class ChatTimestampPanView: UIView, UIGestureRecognizerDelegate {
  var active = false
  var changed: ((CGFloat, Bool) -> Void)?
  private var pan: UIPanGestureRecognizer?
  private weak var pagerPan: UIGestureRecognizer?
  override init(frame: CGRect) { super.init(frame: frame); isUserInteractionEnabled = false; isAccessibilityElement = false }
  convenience init() { self.init(frame: .zero) }
  required init?(coder: NSCoder) { nil }
  override func didMoveToWindow() { super.didMoveToWindow(); if window == nil { detach() } else { connect() } }
  func connect() {
    guard active else { detach(); return }
    DispatchQueue.main.async { [weak self] in self?.attach() }
  }
  private func attach() {
    guard active, window != nil else { return }
    var ancestor = superview
    var list: UIScrollView?
    var pager: UIScrollView?
    while let view = ancestor {
      if let scroll = view as? UIScrollView {
        if list == nil { list = scroll }
        else if scroll.isPagingEnabled { pager = scroll; break }
      }
      ancestor = view.superview
    }
    guard let list, let pager else { return }
    if pan?.view === list { return }
    detach()
    let pan = UIPanGestureRecognizer(target: self, action: #selector(drag(_:)))
    pan.delegate = self; pan.cancelsTouchesInView = false
    list.addGestureRecognizer(pan); self.pan = pan; pagerPan = pager.panGestureRecognizer
  }
  func detach() { if let pan { pan.isEnabled = false; pan.view?.removeGestureRecognizer(pan) }; pan = nil; pagerPan = nil }
  @objc private func drag(_ pan: UIPanGestureRecognizer) {
    let ended = [.ended, .cancelled, .failed].contains(pan.state)
    changed?(-pan.translation(in: pan.view).x, ended)
  }
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard active, let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
    let v = pan.velocity(in: pan.view)
    return v.x < -25 && abs(v.x) > abs(v.y) * 1.5
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard active, bounds.contains(touch.location(in: self)) else { return false }
    // A code/table's own horizontal scroller keeps its gesture.
    var child = touch.view
    while let view = child, view !== pan?.view {
      if let scroll = view as? UIScrollView, scroll.contentSize.width > scroll.bounds.width + 1 { return false }
      child = view.superview
    }
    return true
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    active && gestureRecognizer === pan && gestureRecognizer.numberOfTouches > 0 && other === pagerPan
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    other !== pagerPan
  }
}
