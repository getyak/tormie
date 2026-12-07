import Observation
import SwiftUI
import UIKit

struct ChatEmojiPresentation: Identifiable {
  var id = UUID()
  var context: ChatEmojiContext
  var anchor: ChatEmojiAnchor
}

/// Public UIKit inspection, scoped to the native field's own background bounds.
/// No delegates, private view names, keyboard switching or window responder scan.
@MainActor @Observable final class ChatEmojiInputState {
  let tracksDiagnostics = ProcessInfo.processInfo.environment["TORMIE_QA_RUN"] != nil
  @ObservationIgnored weak var marker: UIView?
  private(set) var metadata = "unresolved"
  private(set) var diagnosticTextState = "unresolved"
  private func describe(_ value: String, textState: String = "unresolved") {
    guard tracksDiagnostics else { return }
    if metadata != value { metadata = value }
    if diagnosticTextState != textState { diagnosticTextState = textState }
  }
  private typealias Input = UIView & UITextInput
  private func resolve() -> Input? {
    guard let marker, marker.window != nil, marker.bounds.width > 0,
      marker.bounds.height > 0 else { return nil }
    var ancestor = marker.superview
    var visited = 0
    for _ in 0..<10 {
      guard let root = ancestor, !(root is UIWindow) else { return nil }
      // SwiftUI may place the marker and native input in a wider shared row.
      // Ownership is the field's region, not that ancestor's dimensions.
      let fieldBounds = marker.convert(marker.bounds, to: root).insetBy(dx: -2, dy: -2)
      guard !fieldBounds.isEmpty, !fieldBounds.isNull, !fieldBounds.isInfinite else { return nil }
      var inputs: [Input] = []
      var exhausted = false
      func visit(_ view: UIView) {
        guard !exhausted else { return }
        guard visited < 256 else { exhausted = true; return }
        visited += 1
        guard view !== marker, !view.isHidden, view.alpha > 0 else { return }
        let frame = view.convert(view.bounds, to: root)
        // Unclipped wrappers can have overflowing children. A clipped branch
        // outside the field cannot own this input and is never searched.
        if view.clipsToBounds && !fieldBounds.intersects(frame) { return }
        let editable = (view as? UITextField).map { $0.isEnabled && $0.isUserInteractionEnabled }
          ?? (view as? UITextView).map { $0.isEditable && $0.isUserInteractionEnabled } ?? false
        if editable, view.window === marker.window, let input = view as? Input,
          !frame.isEmpty, !frame.isNull, !frame.isInfinite, fieldBounds.contains(frame) {
          inputs.append(input); return
        }
        for child in view.subviews { visit(child) }
      }
      visit(root)
      guard !exhausted, inputs.count <= 1 else { return nil }
      if let input = inputs.first { return input }
      ancestor = root.superview
    }
    return nil
  }
  private func text(_ input: Input) -> String? {
    guard let range = input.textRange(from: input.beginningOfDocument, to: input.endOfDocument) else { return nil }
    return input.text(in: range)
  }
  private func selection(_ input: Input, body: String) -> NSRange? {
    guard let selected = input.selectedTextRange else { return nil }
    let range = NSRange(location: input.offset(from: input.beginningOfDocument, to: selected.start),
      length: input.offset(from: selected.start, to: selected.end))
    return ChatEmojiAnchor.range(range, in: body) == nil ? nil : range
  }
  func inspect(body: String) {
    guard let input = resolve(), let native = text(input) else { describe("unresolved"); return }
    let range = selection(input, body: native)
    let exact = Data(native.utf8) == Data(body.utf8)
    describe("marked=\(input.markedTextRange != nil);focused=\(input.isFirstResponder);exact=\(exact);selection=\(range?.location ?? -1):\(range?.length ?? -1)",
      textState: exact ? (native.isEmpty ? "empty" : "nonempty") : "unresolved")
  }
  var hasMarkedText: Bool { resolve()?.markedTextRange != nil }

  /// Marked text is vetoed BEFORE focus loss. Read the same object after a
  /// successful resignation; a scheduling delay never counts as completion.
  func prepare(body: String) -> NSRange? {
    guard let input = resolve(), let native = text(input),
      Data(native.utf8) == Data(body.utf8), input.markedTextRange == nil,
      let range = selection(input, body: body) else { inspect(body: body); return nil }
    let wasFocused = input.isFirstResponder
    if wasFocused {
      guard input.resignFirstResponder() else { inspect(body: body); return nil }
    }
    guard !input.isFirstResponder, input.markedTextRange == nil,
      let after = text(input), Data(after.utf8) == Data(body.utf8),
      resolve() === input else {
      if wasFocused { input.becomeFirstResponder() }
      inspect(body: body); return nil
    }
    inspect(body: body)
    return range
  }
}

struct ChatEmojiInputProbe: UIViewRepresentable {
  let state: ChatEmojiInputState
  let bodyText: String
  func makeUIView(context: Context) -> UIView {
    let view = UIView(); view.isUserInteractionEnabled = false
    state.marker = view
    return view
  }
  func updateUIView(_ view: UIView, context: Context) {
    state.marker = view
    // Insertion always performs a fresh synchronous read. Routine production
    // typing needs no view-tree traversal for the hidden QA metadata label.
    guard state.tracksDiagnostics else { return }
    DispatchQueue.main.async { [weak view] in
      guard state.marker === view else { return }
      state.inspect(body: bodyText)
    }
  }
}

struct ChatEmojiPalette: View {
  let insert: (String) -> Void
  let done: () -> Void
  let reduceMotion: Bool
  @ScaledMetric(relativeTo: .largeTitle) private var minimumCell: CGFloat = 52
  private var cellSize: CGFloat { max(44, minimumCell) }
  private let choices = ["❤️", "👍🏽", "😂", "😊", "🥰", "🤔", "🙏", "👏", "🎉", "🫶", "👨‍👩‍👧‍👦", "🇨🇳", "1️⃣", "✨", "🌱", "✅"]
  init(insert: @escaping (String) -> Void, done: @escaping () -> Void, reduceMotion: Bool) {
    self.insert = insert; self.done = done; self.reduceMotion = reduceMotion
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: cellSize), spacing: 12)], spacing: 12) {
          ForEach(Array(choices.enumerated()), id: \.offset) { item in
            Button { insert(item.element) } label: {
              Text(item.element).font(.largeTitle)
                .frame(minWidth: cellSize, maxWidth: .infinity, minHeight: cellSize)
                .contentShape(Rectangle())
            }.buttonStyle(TormiePressStyle(reduceMotionOverride: reduceMotion))
              .frame(maxWidth: .infinity, minHeight: cellSize).contentShape(Rectangle())
              .accessibilityLabel("Insert " + item.element)
              .accessibilityIdentifier("chat-emoji-choice-\(item.offset)")
          }
        }.padding(20)
        Text("Use the globe on your keyboard for more emoji.")
          .font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 20).padding(.bottom, 20)
      }.accessibilityIdentifier("chat-emoji-palette")
        .navigationTitle("Emoji").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) {
          Button(action: done) {
            Text("Done").foregroundStyle(Color.primary)
              .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }.accessibilityIdentifier("chat-emoji-done")
        } }
    }.tint(Color.primary).presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
      .presentationBackground(conversationCanvas)
  }
}
