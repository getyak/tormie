import SwiftUI
import UIKit

/// Typora-style single surface: inactive paragraphs are rendered; the caret's
/// paragraph reveals its punctuation. The text itself is always exact Markdown.
struct MarkdownEditor: UIViewRepresentable {
  @Binding var text: String
  @Binding var focused: Bool
  @Environment(\.dynamicTypeSize) private var typeSize
  var sourceMode = false
  var control: WritingEditorControl? = nil
  var accessibilityName = "Original record"
  var accessibilityID = "record-draft"
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.backgroundColor = .clear
    view.adjustsFontForContentSizeCategory = true
    view.keyboardDismissMode = .interactive
    view.alwaysBounceVertical = true
    view.alwaysBounceHorizontal = false
    view.showsHorizontalScrollIndicator = false
    view.textContainer.widthTracksTextView = true
    view.textContainerInset = UIEdgeInsets(top: 8, left: 4, bottom: 40, right: 4)
    view.textContainer.lineFragmentPadding = 0
    view.delegate = context.coordinator
    control?.view = view
    view.text = text
    view.smartQuotesType = .no; view.smartDashesType = .no
    view.accessibilityLabel = accessibilityName; view.accessibilityIdentifier = accessibilityID
    context.coordinator.decorate(view)
    return view
  }
  func updateUIView(_ view: UITextView, context: Context) {
    let oldMode = context.coordinator.parent.sourceMode
    let sizeChanged = context.coordinator.typeSize != typeSize
    context.coordinator.typeSize = typeSize
    context.coordinator.parent = self
    control?.view = view
    view.accessibilityLabel = accessibilityName; view.accessibilityIdentifier = accessibilityID
    if view.text != text, view.markedTextRange == nil {
      let selection = view.selectedRange
      view.text = text
      view.selectedRange = NSRange(location: min(selection.location, (text as NSString).length), length: 0)
      context.coordinator.decorate(view)
    } else if oldMode != sourceMode || sizeChanged { context.coordinator.decorate(view) }
    if focused, !view.isFirstResponder, view.window != nil { view.becomeFirstResponder() }
    else if !focused, view.isFirstResponder { view.resignFirstResponder() }
  }
  static func dismantleUIView(_ view: UITextView, coordinator: Coordinator) {
    coordinator.pendingDecoration?.cancel()
    view.delegate = nil
  }
  final class Coordinator: NSObject, UITextViewDelegate {
    var parent: MarkdownEditor
    var styling = false
    var typeSize: DynamicTypeSize?
    var lastActive: NSRange?
    var pendingDecoration: Task<Void, Never>?
    private var styledSource: String?
    private var styledSpans: [WritingSpan] = []
    init(_ parent: MarkdownEditor) { self.parent = parent }
    func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
      guard let range = Range(range, in: view.text) else { return false }
      return view.text.utf8.count - view.text[range].utf8.count + text.utf8.count <= 256_000
    }
    func textViewDidBeginEditing(_ view: UITextView) { parent.focused = true; decorate(view); parent.control?.refreshHistory() }
    func textViewDidEndEditing(_ view: UITextView) { parent.focused = false; decorate(view) }
    func textViewDidChange(_ view: UITextView) {
      guard !styling else { return }
      parent.text = view.text
      parent.control?.refreshHistory()
      pendingDecoration?.cancel()
      guard view.markedTextRange == nil else { return }
      let source = view.text ?? "", sourceMode = parent.sourceMode
      pendingDecoration = Task { [weak self, weak view] in
        do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
        let parse = Task.detached(priority: .userInitiated) { sourceMode ? [] : MarkdownWriting.spans(source) }
        let spans = await withTaskCancellationHandler { await parse.value } onCancel: { parse.cancel() }
        guard let self, let view, !Task.isCancelled, view.text == source,
          view.markedTextRange == nil, self.parent.sourceMode == sourceMode else { return }
        let needsStyle = !self.styledSpans.isEmpty || !spans.isEmpty || source.utf8.contains(UInt8(ascii: "#"))
        self.styledSource = source
        self.styledSpans = spans
        if needsStyle { self.apply(spans, to: view) }
      }
    }
    func textViewDidChangeSelection(_ view: UITextView) {
      guard !styling, view.markedTextRange == nil, styledSource == view.text,
        !styledSpans.isEmpty || view.text.utf8.contains(UInt8(ascii: "#")) else { return }
      let next = MarkdownWriting.activeParagraph(in: view.text, selection: view.selectedRange)
      if lastActive != next { apply(styledSpans, to: view) }
      parent.control?.refreshHistory()
    }
    func decorate(_ view: UITextView) {
      guard !styling, view.markedTextRange == nil else { return }
      pendingDecoration?.cancel()
      styledSource = view.text
      styledSpans = parent.sourceMode ? [] : MarkdownWriting.spans(view.text)
      apply(styledSpans, to: view)
    }
    private func apply(_ spans: [WritingSpan], to view: UITextView) {
      styling = true; defer { styling = false }
      let selection = view.selectedRange, offset = view.contentOffset
      let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: view.traitCollection)
      let paragraph = NSMutableParagraphStyle(); paragraph.lineSpacing = 5; paragraph.paragraphSpacing = 5
      let base: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: UIColor.label, .paragraphStyle: paragraph]
      let active = MarkdownWriting.activeParagraph(in: view.text, selection: selection)
      lastActive = active
      let undo = view.undoManager; let undoEnabled = undo?.isUndoRegistrationEnabled == true
      if undoEnabled { undo?.disableUndoRegistration() }
      view.textStorage.beginEditing()
      view.textStorage.setAttributes(base, range: NSRange(location: 0, length: view.textStorage.length))
      for span in spans {
        switch span.kind {
        case .heading(let level):
          let style: UIFont.TextStyle = level == 1 ? .title2 : (level == 2 ? .title3 : .headline)
          view.textStorage.addAttribute(.font, value: UIFont.preferredFont(forTextStyle: style, compatibleWith: view.traitCollection), range: span.range)
        case .strong:
          view.textStorage.addAttribute(.font, value: UIFont(descriptor: font.fontDescriptor.withSymbolicTraits(.traitBold) ?? font.fontDescriptor, size: 0), range: span.range)
        case .emphasis:
          view.textStorage.addAttribute(.font, value: UIFont(descriptor: font.fontDescriptor.withSymbolicTraits(.traitItalic) ?? font.fontDescriptor, size: 0), range: span.range)
        case .code:
          view.textStorage.addAttribute(.font, value: UIFont.monospacedSystemFont(ofSize: font.pointSize * 0.92, weight: .regular), range: span.range)
          view.textStorage.addAttribute(.backgroundColor, value: UIColor.secondarySystemBackground, range: span.range)
        case .quote:
          view.textStorage.addAttribute(.foregroundColor, value: UIColor.secondaryLabel, range: span.range)
        case .marker:
          if view.isFirstResponder && NSIntersectionRange(span.range, active).length > 0 {
            view.textStorage.addAttribute(.foregroundColor, value: UIColor.tertiaryLabel, range: span.range)
          } else {
            view.textStorage.addAttributes([.foregroundColor: UIColor.clear, .font: UIFont.systemFont(ofSize: 0.1)], range: span.range)
          }
        }
      }
      // Tags are the one inline control in a note, so they stay lit while typing.
      let codeRanges = spans.filter { if case .code = $0.kind { true } else { false } }.map(\.range)
      let tagInk = UIColor(liveVoiceTint)
      for tag in RecordTags.spans(view.text)
      where !codeRanges.contains(where: { NSIntersectionRange($0, tag.range).length > 0 }) {
        view.textStorage.addAttributes([.foregroundColor: tagInk,
          .backgroundColor: tagInk.withAlphaComponent(0.14)], range: tag.range)
      }
      view.textStorage.endEditing()
      if undoEnabled { undo?.enableUndoRegistration() }
      view.typingAttributes = base
      view.selectedRange = selection
      view.setContentOffset(offset, animated: false)
    }
  }
}

@MainActor @Observable final class WritingEditorControl {
  weak var view: UITextView?
  private(set) var canUndo = false
  private(set) var canRedo = false
  func refreshHistory() {
    canUndo = view?.undoManager?.canUndo ?? false
    canRedo = view?.undoManager?.canRedo ?? false
  }
  func undo() { view?.undoManager?.undo(); refreshHistory() }
  func redo() { view?.undoManager?.redo(); refreshHistory() }
  @discardableResult func insert(_ value: String) -> Bool {
    guard let view, view.markedTextRange == nil, let range = Range(view.selectedRange, in: view.text),
      view.text.utf8.count - view.text[range].utf8.count + value.utf8.count <= 256_000 else { return false }
    view.becomeFirstResponder(); view.insertText(value); return true
  }
  func wrap(_ prefix: String, _ suffix: String = "") {
    guard let view, view.markedTextRange == nil, let range = Range(view.selectedRange, in: view.text) else { return }
    let selected = String(view.text[range])
    let start = view.selectedRange.location
    if insert(prefix + selected + suffix), selected.isEmpty { view.selectedRange = NSRange(location: start + prefix.utf16.count, length: 0) }
  }
}

struct WritingTools: View {
  let control: WritingEditorControl
  @Binding var sourceMode: Bool
  var compact = false
  var body: some View {
    HStack(spacing: 0) {
      Menu {
        Button("Undo", systemImage: "arrow.uturn.backward") { control.undo() }
          .disabled(!control.canUndo)
        Button("Redo", systemImage: "arrow.uturn.forward") { control.redo() }
          .disabled(!control.canRedo)
        Divider()
        Button("Heading", systemImage: "textformat.size.larger") { control.wrap("## ") }
        Button("Bold", systemImage: "bold") { control.wrap("**", "**") }
        Button("Italic", systemImage: "italic") { control.wrap("*", "*") }
        Button("List", systemImage: "list.bullet") { control.wrap("- ") }
        Button("Quote", systemImage: "text.quote") { control.wrap("> ") }
        Button("Code", systemImage: "chevron.left.forwardslash.chevron.right") { control.wrap("`", "`") }
      } label: { Image(systemName: "textformat").frame(width: 44, height: 44).contentShape(Rectangle()) }
        .menuOrder(.fixed)
        .accessibilityLabel("Text formatting").accessibilityIdentifier("writing-format")
      if !compact { Spacer() }
      Button { sourceMode.toggle() } label: {
        Image(systemName: "chevron.left.forwardslash.chevron.right")
          .foregroundStyle(sourceMode ? Color.accentColor : Color.secondary)
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.accessibilityLabel(sourceMode ? "Use live formatting" : "Show Markdown source")
        .accessibilityValue(sourceMode ? "Source" : "Live formatting")
        .accessibilityIdentifier("writing-source-mode")
    }.foregroundStyle(.secondary).buttonStyle(.plain)
  }
}
