import Observation
import SwiftUI
import UIKit

struct ChatEmojiPresentation: Identifiable {
  var id = UUID()
  var context: ChatEmojiContext
  var anchor: ChatEmojiAnchor
}

/// Emoji insertion and Return both inspect the same native text input.
@MainActor @Observable final class ChatEmojiInputState {
  let tracksDiagnostics = ProcessInfo.processInfo.environment["TORMIE_QA_RUN"] != nil
  @ObservationIgnored weak var input: UITextView?
  @ObservationIgnored var pendingSelection: NSRange?
  private(set) var metadata = "unresolved"
  private(set) var diagnosticTextState = "unresolved"
  var hasMarkedText: Bool { input?.markedTextRange != nil }
  var keyboardLanguage: String? { input?.textInputMode?.primaryLanguage }
  func inspect(body: String) {
    guard tracksDiagnostics, let input else { return }
    let range = input.selectedRange
    let exact = input.text.utf8.elementsEqual(body.utf8)
    metadata = "marked=\(hasMarkedText);focused=\(input.isFirstResponder);exact=\(exact);selection=\(range.location):\(range.length)"
    diagnosticTextState = exact ? (body.isEmpty ? "empty" : "nonempty") : "unresolved"
  }
  func prepare(body: String) -> NSRange? {
    guard let input, input.window != nil, !hasMarkedText, input.text.utf8.elementsEqual(body.utf8),
      ChatEmojiAnchor.range(input.selectedRange, in: body) != nil else { return nil }
    let range = input.selectedRange
    if input.isFirstResponder && !input.resignFirstResponder() { return nil }
    guard !input.isFirstResponder, !hasMarkedText, input.text.utf8.elementsEqual(body.utf8),
      self.input === input else { return nil }
    return range
  }
}

struct ChatEmojiPalette: View {
  let insert: (String) -> Void
  let done: () -> Void
  let reduceMotion: Bool
  @Environment(\.interfaceLanguage) private var language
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
              .accessibilityLabel(language.text(.iosChatInsertEmoji).replacingOccurrences(of: "{emoji}", with: item.element))
              .accessibilityIdentifier("chat-emoji-choice-\(item.offset)")
          }
        }.padding(20)
        Text(language.text(.iosChatEmojiGlobe))
          .font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 20).padding(.bottom, 20)
      }.accessibilityIdentifier("chat-emoji-palette")
        .navigationTitle(language.text(.chatEmoji)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) {
          Button(action: done) {
            Text(language.text(.iosDone)).foregroundStyle(Color.primary)
              .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }.accessibilityIdentifier("chat-emoji-done")
        } }
    }.tint(Color.primary).presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
      .presentationBackground(conversationCanvas)
  }
}
