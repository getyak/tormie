import SwiftUI
import UIKit

// Keep toolbar edits and keyboard typing on the same document-local stack.
// A replacement from another saved version cannot undo into the old body.
private final class WritingTextView: UITextView {
  private let history = UndoManager()
  override var undoManager: UndoManager? { history }
  private var viewport: CGSize = .zero

  override func layoutSubviews() {
    super.layoutSubviews()
    let size = bounds.size
    guard size != viewport, size.width > 0, size.height > 0 else { return }
    let previous = viewport
    viewport = size
    guard previous != .zero, isFirstResponder, !isTracking, !isDecelerating,
      markedTextRange == nil, selectedRange.length == 0 else { return }
    // Wait for the new line breaks after rotation, split view or keyboard
    // changes. Do not pull a reader back to the caret on ordinary scrolling.
    Task { @MainActor [weak self] in
      guard let self, self.window != nil, self.bounds.size == size, self.isFirstResponder,
        !self.isTracking, !self.isDecelerating, self.markedTextRange == nil,
        let cursor = self.selectedTextRange, cursor.isEmpty else { return }
      let line = self.caretRect(for: cursor.end)
      guard !line.isNull, !line.isInfinite, line.height > 0 else { return }
      let visible = self.bounds.inset(by: self.adjustedContentInset)
      if line.minY < visible.minY || line.maxY > visible.maxY {
        self.scrollRectToVisible(line.insetBy(dx: -2, dy: -8), animated: false)
      }
    }
  }
}

/// Typora-style single surface: inactive paragraphs are rendered; the caret's
/// paragraph reveals its punctuation. The text itself is always exact Markdown.
struct MarkdownEditor: UIViewRepresentable {
  @Binding var text: String
  @Binding var focused: Bool
  @Environment(\.dynamicTypeSize) private var typeSize
  var sourceMode = false
  var control: WritingEditorControl? = nil
  var tagTint = Color.accentColor
  var tagCatalog: [String] = []
  var accessibilityName = "Original record"
  var accessibilityID = "record-draft"
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> UITextView {
    let view = WritingTextView()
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
    let oldCatalog = context.coordinator.parent.tagCatalog
    let sizeChanged = context.coordinator.typeSize != typeSize
    context.coordinator.typeSize = typeSize
    context.coordinator.parent = self
    control?.view = view
    view.accessibilityLabel = accessibilityName; view.accessibilityIdentifier = accessibilityID
    if view.markedTextRange == nil, !view.text.utf8.elementsEqual(text.utf8) {
      let selection = view.selectedRange
      context.coordinator.pendingDecoration?.cancel()
      view.text = text
      view.undoManager?.removeAllActions()
      view.selectedRange = MarkdownWriting.safeSelection(NSRange(location: selection.location, length: 0), in: text as NSString)
      context.coordinator.decorate(view)
      Task { @MainActor [weak view, weak control] in
        guard let view, control?.view === view else { return }
        control?.refresh()
      }
    } else if oldMode != sourceMode || sizeChanged || oldCatalog != tagCatalog { context.coordinator.decorate(view) }
    if focused, !view.isFirstResponder, view.window != nil { view.becomeFirstResponder() }
    else if !focused, view.isFirstResponder { view.resignFirstResponder() }
  }
  static func dismantleUIView(_ view: UITextView, coordinator: Coordinator) {
    coordinator.pendingDecoration?.cancel()
    view.undoManager?.removeAllActions()
    if coordinator.parent.control?.view === view { coordinator.parent.control?.view = nil }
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
    private var styledTags: [RecordTagSpan] = []
    init(_ parent: MarkdownEditor) { self.parent = parent }
    func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
      guard let range = Range(range, in: view.text) else { return false }
      let original = view.text.utf8.count
      let next = original - view.text[range].utf8.count + text.utf8.count
      if let control = parent.control { return control.acceptsEdit(from: original, to: next) }
      return next <= max(256_000, original)
    }
    func textViewDidBeginEditing(_ view: UITextView) { parent.focused = true; decorate(view); parent.control?.refresh() }
    func textViewDidEndEditing(_ view: UITextView) { parent.focused = false; decorate(view) }
    func textViewDidChange(_ view: UITextView) {
      guard !styling else { return }
      parent.control?.rejectedGrowth = false
      parent.text = view.text
      pendingDecoration?.cancel()
      guard view.markedTextRange == nil else { return }
      parent.control?.refresh()
      let source = view.text ?? "", sourceMode = parent.sourceMode, catalog = parent.tagCatalog
      pendingDecoration = Task { [weak self, weak view] in
        do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
        let parse = Task.detached(priority: .userInitiated) { Self.styleRanges(source, sourceMode: sourceMode, catalog: catalog) }
        let (spans, tags) = await withTaskCancellationHandler { await parse.value } onCancel: { parse.cancel() }
        guard let self, let view, !Task.isCancelled, view.text.utf8.elementsEqual(source.utf8),
          view.markedTextRange == nil, self.parent.sourceMode == sourceMode,
          self.parent.tagCatalog == catalog else { return }
        let needsStyle = !self.styledSpans.isEmpty || !spans.isEmpty || !self.styledTags.isEmpty || !tags.isEmpty
        self.styledSource = source
        self.styledSpans = spans
        self.styledTags = tags
        if needsStyle { self.apply(to: view) }
      }
    }
    func textViewDidChangeSelection(_ view: UITextView) {
      guard !styling, view.markedTextRange == nil else { return }
      parent.control?.refresh()
      guard !styledSpans.isEmpty, styledSource?.utf8.elementsEqual(view.text.utf8) == true else { return }
      let next = MarkdownWriting.activeParagraph(in: view.text, selection: view.selectedRange)
      if lastActive != next { apply(to: view) }
    }
    func decorate(_ view: UITextView) {
      guard !styling, view.markedTextRange == nil else { return }
      pendingDecoration?.cancel()
      styledSource = view.text
      (styledSpans, styledTags) = Self.styleRanges(view.text, sourceMode: parent.sourceMode, catalog: parent.tagCatalog)
      apply(to: view)
    }
    private nonisolated static func styleRanges(_ text: String, sourceMode: Bool, catalog: [String]) -> ([WritingSpan], [RecordTagSpan]) {
      // Never run whole-document Markdown decoration for a large paste.
      // TextKit continues to edit the exact plain source and selection.
      guard !sourceMode, text.utf8.count <= 256_000 else { return ([], []) }
      let spans = MarkdownWriting.spans(text)
      let code = spans.filter { $0.kind == .code }
      var index = code.startIndex
      let tags = RecordTags.spans(text, catalog: catalog).filter { tag in
        while index < code.endIndex, NSMaxRange(code[index].range) <= tag.range.location { index += 1 }
        return index == code.endIndex || NSIntersectionRange(code[index].range, tag.range).length == 0
      }
      return (spans, tags)
    }
    private func apply(to view: UITextView) {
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
      for span in styledSpans {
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
      let tagInk = UIColor(parent.tagTint)
      for tag in styledTags {
        // Tags read as one tappable token: accent ink, semibold and a soft tint.
        let existing = (view.textStorage.attribute(.font, at: tag.range.location, effectiveRange: nil) as? UIFont) ?? font
        let descriptor = existing.fontDescriptor.withSymbolicTraits(
          existing.fontDescriptor.symbolicTraits.union(.traitBold)) ?? existing.fontDescriptor
        view.textStorage.addAttributes([.foregroundColor: tagInk,
          .backgroundColor: tagInk.withAlphaComponent(0.16),
          .font: UIFont(descriptor: descriptor, size: existing.pointSize)], range: tag.range)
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
  enum Format: Hashable { case bold, italic, code, heading, list, quote }
  private let draftByteLimit: Int
  var rejectedGrowth = false
  init(draftByteLimit: Int = 256_000) { self.draftByteLimit = draftByteLimit }
  func acceptsEdit(from original: Int, to next: Int) -> Bool {
    guard next > max(draftByteLimit, original) else { return true }
    rejectedGrowth = true
    return false
  }
  weak var view: UITextView?
  /// UIKit may apply the last candidate or autocorrection while resigning.
  /// Read the view after that step rather than a previous SwiftUI snapshot.
  func finishInput(fallback: String) -> String? {
    guard let view else { return fallback }
    if view.markedTextRange != nil { view.unmarkText() }
    guard view.markedTextRange == nil else { return nil }
    if view.isFirstResponder && !view.resignFirstResponder() { return nil }
    guard view.markedTextRange == nil else { return nil }
    return view.text ?? fallback
  }
  private(set) var supportsFormatting = true
  private(set) var canUndo = false
  private(set) var canRedo = false
  /// Markup already wrapping the caret or selection, so a control can show it and tap again to undo it.
  private(set) var formats: Set<Format> = []
  /// The unfinished "#query" at the caret, driving the tag suggestion rail.
  private(set) var tagCompletion: RecordTagCompletion? = nil
  /// A completed tag keeps its caret on the same text; do not reopen the rail there.
  private var mutedCompletion: (text: String, caret: Int)?
  private static let linePatterns: [Format: NSRegularExpression] = [
    .heading: try! NSRegularExpression(pattern: "^ {0,3}(#{1,6}[ \\t])"),
    .quote: try! NSRegularExpression(pattern: "^ {0,3}(>[ \\t]?)"),
    .list: try! NSRegularExpression(pattern: "^ {0,3}((?:[-*+]|\\d+[.)])[ \\t])")
  ]
  private static let lineMarkers: [Format: String] = [.heading: "## ", .list: "- ", .quote: "> "]
  func refresh() {
    canUndo = view?.undoManager?.canUndo ?? false
    canRedo = view?.undoManager?.canRedo ?? false
    // Paste, refocus and selection changes all run on the main actor.
    // Keep plain-source editing, undo and tag completion for long notes.
    supportsFormatting = (view?.text.utf8.count ?? 0) <= 256_000
    formats = supportsFormatting ? (view.map { WritingEditorControl.active(in: $0) } ?? []) : []
    guard let view, view.isFirstResponder else { tagCompletion = nil; return }
    let text = view.text ?? ""
    let selection = view.selectedRange
    guard selection.length == 0 else {
      mutedCompletion = nil
      tagCompletion = nil
      return
    }
    if let mute = mutedCompletion {
      if mute.text == text && mute.caret == selection.location { tagCompletion = nil; return }
      mutedCompletion = nil
    }
    tagCompletion = RecordTags.completion(in: text, caret: selection.location)
  }
  /// Inserts "#" at the caret, starting a boundary-anchored tag and its suggestions.
  func insertTag() {
    guard let view, view.markedTextRange == nil else { return }
    view.becomeFirstResponder()
    let ns = (view.text ?? "") as NSString
    let selection = WritingEditorControl.clamped(view.selectedRange, in: ns)
    let caret = NSMaxRange(selection)
    let previous = caret > 0 ? ns.substring(with: NSRange(location: caret - 1, length: 1)) : ""
    let separator = previous.isEmpty || previous == "\n" || previous == " " || previous == "\t" ? "" : " "
    let insertion = separator + "#"
    replace(NSRange(location: caret, length: 0), with: insertion,
      selecting: NSRange(location: caret + insertion.utf16.count, length: 0))
  }
  /// Replaces the active "#query" with the chosen tag and closes the Rail.
  func completeTag(_ tag: String) {
    guard let view, view.markedTextRange == nil, let completion = tagCompletion,
      let path = RecordTags.normalize(tag) else { return }
    let ns = (view.text ?? "") as NSString
    let range = completion.range
    guard range.location >= 0, NSMaxRange(range) <= ns.length else { return }
    let after = NSMaxRange(range)
    let following = after < ns.length ? ns.substring(with: NSRange(location: after, length: 1)) : "\n"
    let insertion = path + (following == "\n" || following == "\r" ? " " : "")
    let target = NSRange(location: range.location + insertion.utf16.count, length: 0)
    replace(range, with: insertion, selecting: target)
    mutedCompletion = (view.text ?? "", target.location)
    refresh()
  }
  func undo() {
    guard let view, view.markedTextRange == nil else { return }
    view.undoManager?.undo(); refresh()
  }
  func redo() {
    guard let view, view.markedTextRange == nil else { return }
    view.undoManager?.redo(); refresh()
  }
  func wrap(_ prefix: String, _ suffix: String = "") {
    guard let view, view.markedTextRange == nil,
      let range = Range(view.selectedRange, in: view.text) else { return }
    let selection = view.selectedRange
    let replacement = prefix + String(view.text[range]) + suffix
    replace(selection, with: replacement, selecting: NSRange(
      location: selection.location + prefix.utf16.count, length: selection.length))
  }
  /// Applies the format, or removes it when the selection already sits inside that markup.
  func toggle(_ format: Format) {
    guard let view, view.markedTextRange == nil, view.text.utf8.count <= 256_000 else { return }
    let ns = (view.text ?? "") as NSString
    let selection = WritingEditorControl.clamped(view.selectedRange, in: ns)
    view.becomeFirstResponder()
    if let pattern = Self.linePatterns[format], let marker = Self.lineMarkers[format] {
      toggleLine(ns, selection: selection, pattern: pattern, marker: marker)
    } else {
      toggleInline(ns, selection: selection, format: format)
    }
    refresh()
  }
  private static func clamped(_ selection: NSRange, in ns: NSString) -> NSRange {
    MarkdownWriting.safeSelection(selection, in: ns)
  }
  private static func lines(of ns: NSString, in block: NSRange) -> [(text: String, range: NSRange)] {
    var result: [(String, NSRange)] = []
    var offset = block.location
    repeat {
      var start = 0, next = 0, end = 0
      ns.getLineStart(&start, end: &next, contentsEnd: &end, for: NSRange(location: offset, length: 0))
      let range = NSRange(location: start, length: end - start)
      result.append((ns.substring(with: range), range))
      if next <= offset || next >= NSMaxRange(block) { break }
      offset = next
    } while offset < ns.length
    return result
  }
  /// A caret parked inside an empty delimiter pair counts as that format being on,
  /// so tapping the lit control again takes the pair back out.
  private static func emptyMarkup(_ ns: NSString, at location: Int) -> (format: Format, range: NSRange)? {
    guard location > 0, location < ns.length else { return nil }
    let before = ns.substring(with: NSRange(location: location - 1, length: 1))
    let after = ns.substring(with: NSRange(location: location, length: 1))
    if before == "`" && after == "`" { return (.code, NSRange(location: location - 1, length: 2)) }
    guard before == "*", after == "*" else { return nil }
    let outerBefore = location - 2 >= 0 ? ns.substring(with: NSRange(location: location - 2, length: 1)) : ""
    let outerAfter = location + 1 < ns.length ? ns.substring(with: NSRange(location: location + 1, length: 1)) : ""
    if outerBefore == "*" && outerAfter == "*" { return (.bold, NSRange(location: location - 2, length: 4)) }
    if outerBefore != "*" && outerAfter != "*" { return (.italic, NSRange(location: location - 1, length: 2)) }
    return nil
  }
  private static func touches(_ range: NSRange, selection: NSRange) -> Bool {
    if selection.length > 0 { return NSIntersectionRange(selection, range).length > 0 }
    return selection.location >= range.location && selection.location <= NSMaxRange(range)
  }
  private static func active(in view: UITextView) -> Set<Format> {
    let ns = (view.text ?? "") as NSString
    guard ns.length > 0 else { return [] }
    let selection = clamped(view.selectedRange, in: ns)
    let block = ns.paragraphRange(for: selection)
    guard block.length <= 16_384 else { return [] }
    let lines = WritingEditorControl.lines(of: ns, in: block)
    var result: Set<Format> = []
    for format in [Format.heading, .list, .quote] {
      guard let regex = linePatterns[format],
        lines.allSatisfy({ regex.firstMatch(in: $0.text, range: NSRange(location: 0, length: $0.range.length)) != nil })
      else { continue }
      result.insert(format)
    }
    if selection.length == 0, let empty = emptyMarkup(ns, at: selection.location) { result.insert(empty.format) }
    let local = NSRange(location: selection.location - block.location, length: selection.length)
    for span in MarkdownWriting.spans(ns.substring(with: block)) where touches(span.range, selection: local) {
      switch span.kind {
      case .strong: result.insert(.bold)
      case .emphasis: result.insert(.italic)
      case .code: result.insert(.code)
      default: break
      }
    }
    return result
  }
  private func toggleInline(_ ns: NSString, selection: NSRange, format: Format) {
    let delimiters = format == .bold ? "**" : (format == .italic ? "*" : "`")
    let width = delimiters.utf16.count
    let kind: WritingSpan.Kind = format == .bold ? .strong : (format == .italic ? .emphasis : .code)
    let spans = MarkdownWriting.spans(ns as String)
    var edits: [Edit] = []
    for span in spans where span.kind == kind && Self.touches(span.range, selection: selection) {
      guard span.range.location >= width, NSMaxRange(span.range) + width <= ns.length else { continue }
      let before = NSRange(location: span.range.location - width, length: width)
      let after = NSRange(location: NSMaxRange(span.range), length: width)
      let opening = ns.substring(with: before)
      guard opening == delimiters || (format == .bold && opening == "__"),
        ns.substring(with: after) == opening else { continue }
      edits.append(Edit(range: before, replacement: ""))
      edits.append(Edit(range: after, replacement: ""))
    }
    guard !edits.isEmpty else {
      if selection.length == 0, let empty = WritingEditorControl.emptyMarkup(ns, at: selection.location), empty.format == format {
        apply([Edit(range: empty.range, replacement: "")], source: ns, selection: selection)
      } else { wrap(delimiters, delimiters) }
      return
    }
    apply(edits, source: ns, selection: selection)
  }
  private func toggleLine(_ ns: NSString, selection: NSRange, pattern: NSRegularExpression, marker: String) {
    let lines = WritingEditorControl.lines(of: ns, in: ns.paragraphRange(for: selection))
    let matches = lines.map { pattern.firstMatch(in: $0.text, range: NSRange(location: 0, length: $0.range.length))?.range(at: 1) }
    let removing = matches.allSatisfy { $0 != nil }
    var edits: [Edit] = []
    for (line, match) in zip(lines, matches) {
      if removing {
        if let match {
          edits.append(Edit(range: NSRange(location: line.range.location + match.location, length: match.length), replacement: ""))
        }
      } else if match == nil {
        let indent = line.text.prefix(3).prefix(while: { $0 == " " }).count
        edits.append(Edit(range: NSRange(location: line.range.location + indent, length: 0), replacement: marker))
      }
    }
    apply(edits, source: ns, selection: selection)
  }
  private struct Edit {
    let range: NSRange
    let replacement: String
  }
  /// Submit a single replacement so validation and Undo cover the entire formatting action.
  private func apply(_ edits: [Edit], source: NSString, selection: NSRange) {
    let ordered = edits.sorted { $0.range.location < $1.range.location }
    guard let first = ordered.first, let last = ordered.last else { return }
    let extent = NSUnionRange(first.range, last.range)
    var replacement = ""
    var cursor = extent.location
    for edit in ordered {
      guard cursor <= edit.range.location else { return }
      replacement += source.substring(with: NSRange(location: cursor, length: edit.range.location - cursor))
      replacement += edit.replacement
      cursor = NSMaxRange(edit.range)
    }
    func mapped(_ location: Int) -> Int {
      var result = location
      for edit in ordered where edit.range.location <= location {
        result += edit.replacement.utf16.count - min(edit.range.length, location - edit.range.location)
      }
      return result
    }
    let start = mapped(selection.location), end = mapped(NSMaxRange(selection))
    replace(extent, with: replacement, selecting: NSRange(location: start, length: end - start))
  }
  private func replace(_ range: NSRange, with value: String, selecting selection: NSRange) {
    guard let view, view.markedTextRange == nil, let sourceRange = Range(range, in: view.text) else { return }
    let previous = String(view.text[sourceRange])
    let previousSelection = view.selectedRange
    let originalBytes = view.text.utf8.count
    let resultingBytes = originalBytes - previous.utf8.count + value.utf8.count
    let undo = view.undoManager
    guard undo?.isUndoing == true || undo?.isRedoing == true || acceptsEdit(from: originalBytes, to: resultingBytes) else { return }
    let inverse = NSRange(location: range.location, length: value.utf16.count)
    // Register a toolbar edit separately from UIKit's coalesced keyboard typing.
    undo?.registerUndo(withTarget: self) { $0.replace(inverse, with: previous, selecting: previousSelection) }
    view.textStorage.replaceCharacters(in: range, with: value)
    view.selectedRange = Self.clamped(selection, in: view.text as NSString)
    view.delegate?.textViewDidChange?(view)
    refresh()
  }
}

/// Apple Notes keeps its writing tools one tap away and shows which ones are already
/// applied; a lit circle is that state, and tapping a lit control removes the markup.
/// Formatting collapses into the Aa menu so the whole bar stays on one row.
struct WritingTools: View {
  let control: WritingEditorControl
  let tint: Color
  @Environment(\.interfaceLanguage) private var language
  private var formatting: Set<WritingEditorControl.Format> { [.bold, .italic, .heading, .list, .quote, .code] }
  var body: some View {
    HStack(spacing: 0) {
      Menu {
        Toggle(language.text(.captureBold), systemImage: "bold", isOn: binding(.bold))
        Toggle(language.text(.desktopItalic), systemImage: "italic", isOn: binding(.italic))
        Divider()
        Toggle(language.text(.captureHeading), systemImage: "textformat.size.larger", isOn: binding(.heading))
        Toggle(language.text(.captureList), systemImage: "list.bullet", isOn: binding(.list))
        Toggle(language.text(.captureQuote), systemImage: "text.quote", isOn: binding(.quote))
        Toggle(language.text(.captureCode), systemImage: "chevron.left.forwardslash.chevron.right", isOn: binding(.code))
      } label: { WritingToolGlyph(symbol: "textformat", on: !control.formats.isDisjoint(with: formatting), tint: tint) }
        .menuOrder(.fixed).disabled(!control.supportsFormatting)
        .accessibilityLabel(language.text(.iosFormattingLabel)).accessibilityIdentifier("writing-format")
      Button { control.insertTag() } label: {
        WritingToolGlyph(symbol: "number", on: control.tagCompletion != nil, tint: tint)
      }
        .accessibilityLabel(language.text(.desktopAddTag))
        .accessibilityIdentifier("writing-tag")
    }.buttonStyle(.plain)
  }
  private func binding(_ format: WritingEditorControl.Format) -> Binding<Bool> {
    Binding(get: { control.formats.contains(format) }, set: { _ in control.toggle(format) })
  }
}

/// Undo and redo stay pinned at the trailing edge of the single-row toolbar.
struct WritingHistoryTools: View {
  let control: WritingEditorControl
  let tint: Color
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    HStack(spacing: 0) {
      action("arrow.uturn.backward", language.text(.trashUndo), control.canUndo, "writing-undo") { control.undo() }
      action("arrow.uturn.forward", language.text(.iosRedo), control.canRedo, "writing-redo") { control.redo() }
    }.buttonStyle(.plain)
  }
  private func action(_ symbol: String, _ label: String, _ enabled: Bool, _ id: String, perform: @escaping () -> Void) -> some View {
    Button(action: perform) {
      Image(systemName: symbol).font(.system(size: 17, weight: .medium))
        .foregroundStyle(enabled ? AnyShapeStyle(Color.primary) : AnyShapeStyle(HierarchicalShapeStyle.tertiary))
        .frame(width: 44, height: 44).contentShape(Rectangle())
    }.disabled(!enabled).accessibilityLabel(label).accessibilityIdentifier(id)
  }
}

private struct WritingToolGlyph: View {
  let symbol: String
  let on: Bool
  let tint: Color
  var body: some View {
    Image(systemName: symbol)
      .font(.system(size: 17, weight: .medium))
      .foregroundStyle(on ? Color(.systemBackground) : Color.primary)
      .frame(width: 30, height: 30)
      .background(on ? tint : Color.clear, in: Circle())
      .frame(width: 44, height: 44)
      .contentShape(Rectangle())
  }
}
