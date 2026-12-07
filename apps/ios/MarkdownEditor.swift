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
    func textViewDidBeginEditing(_ view: UITextView) { parent.focused = true; decorate(view); parent.control?.refresh() }
    func textViewDidEndEditing(_ view: UITextView) { parent.focused = false; decorate(view) }
    func textViewDidChange(_ view: UITextView) {
      guard !styling else { return }
      parent.text = view.text
      parent.control?.refresh()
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
      parent.control?.refresh()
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
  enum Format: Hashable { case bold, italic, code, heading, list, quote }
  weak var view: UITextView?
  private(set) var canUndo = false
  private(set) var canRedo = false
  /// Markup already wrapping the caret or selection, so a control can show it and tap again to undo it.
  private(set) var formats: Set<Format> = []
  private static let linePatterns: [Format: String] = [
    .heading: "^ {0,3}#{1,6}[ \\t]+", .quote: "^ {0,3}>[ \\t]?", .list: "^ {0,3}([-*+]|\\d+[.)])[ \\t]+"
  ]
  private static let lineMarkers: [Format: String] = [.heading: "## ", .list: "- ", .quote: "> "]
  func refresh() {
    canUndo = view?.undoManager?.canUndo ?? false
    canRedo = view?.undoManager?.canRedo ?? false
    formats = view.map { WritingEditorControl.active(in: $0) } ?? []
  }
  func undo() { view?.undoManager?.undo(); refresh() }
  func redo() { view?.undoManager?.redo(); refresh() }
  @discardableResult func insert(_ value: String) -> Bool {
    guard let view, view.markedTextRange == nil, let range = Range(view.selectedRange, in: view.text),
      view.text.utf8.count - view.text[range].utf8.count + value.utf8.count <= 256_000 else { return false }
    view.becomeFirstResponder(); view.insertText(value); return true
  }
  func wrap(_ prefix: String, _ suffix: String = "") {
    guard let view, view.markedTextRange == nil, let range = Range(view.selectedRange, in: view.text) else { return }
    let selected = String(view.text[range])
    let start = view.selectedRange.location
    // Leaving the words selected lets the same control be tapped again to undo it.
    if insert(prefix + selected + suffix) {
      view.selectedRange = NSRange(location: start + prefix.utf16.count, length: selected.utf16.count)
      refresh()
    }
  }
  /// Applies the format, or removes it when the selection already sits inside that markup.
  func toggle(_ format: Format) {
    guard let view, view.markedTextRange == nil else { return }
    let ns = (view.text ?? "") as NSString
    let selection = WritingEditorControl.clamped(view.selectedRange, in: ns)
    view.becomeFirstResponder()
    if let pattern = Self.linePatterns[format], let marker = Self.lineMarkers[format] {
      toggleLine(view, ns: ns, selection: selection, pattern: pattern, marker: marker)
    } else {
      toggleInline(view, ns: ns, selection: selection, format: format)
    }
    refresh()
  }
  private static func clamped(_ selection: NSRange, in ns: NSString) -> NSRange {
    let location = min(max(0, selection.location), ns.length)
    return NSRange(location: location, length: min(max(0, selection.length), ns.length - location))
  }
  private static func lines(of ns: NSString, in block: NSRange) -> [(text: String, range: NSRange)] {
    var result: [(String, NSRange)] = []
    var offset = block.location
    while offset <= NSMaxRange(block), offset <= ns.length {
      let lineRange = ns.lineRange(for: NSRange(location: offset, length: 0))
      var text = ns.substring(with: lineRange)
      if text.hasSuffix("\\n") { text.removeLast() }
      result.append((text, NSRange(location: offset, length: (text as NSString).length)))
      let next = NSMaxRange(lineRange)
      if next <= offset || next >= NSMaxRange(block) { break }
      offset = next
    }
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
  private static func overlap(_ selection: NSRange, _ line: NSRange) -> NSRange? {
    if selection.length > 0 {
      let hit = NSIntersectionRange(selection, line)
      return hit.length > 0 ? NSRange(location: hit.location - line.location, length: hit.length) : nil
    }
    guard selection.location >= line.location, selection.location <= NSMaxRange(line) else { return nil }
    return NSRange(location: selection.location - line.location, length: 0)
  }
  private static func active(in view: UITextView) -> Set<Format> {
    let ns = (view.text ?? "") as NSString
    guard ns.length > 0 else { return [] }
    let selection = clamped(view.selectedRange, in: ns)
    let lines = WritingEditorControl.lines(of: ns, in: ns.paragraphRange(for: selection))
    var result: Set<Format> = []
    for format in [Format.heading, .list, .quote] {
      guard let pattern = linePatterns[format], let regex = try? NSRegularExpression(pattern: pattern),
        !lines.isEmpty,
        lines.allSatisfy({ regex.firstMatch(in: $0.text, range: NSRange(location: 0, length: ($0.text as NSString).length)) != nil })
      else { continue }
      result.insert(format)
    }
    if selection.length == 0, let empty = emptyMarkup(ns, at: selection.location) { result.insert(empty.format) }
    for line in lines {
      guard let local = overlap(selection, line.range) else { continue }
      for span in MarkdownWriting.spans(line.text) {
        // A caret resting on the closing delimiter still sits inside the markup.
        let touches = local.length > 0 ? NSIntersectionRange(span.range, local).length > 0
                                       : (local.location >= span.range.location && local.location <= NSMaxRange(span.range))
        guard touches else { continue }
        switch span.kind {
        case .strong: result.insert(.bold)
        case .emphasis: result.insert(.italic)
        case .code: result.insert(.code)
        default: break
        }
      }
    }
    return result
  }
  private func toggleInline(_ view: UITextView, ns: NSString, selection: NSRange, format: Format) {
    let delimiters = format == .bold ? "**" : (format == .italic ? "*" : "`")
    let kind: WritingSpan.Kind = format == .bold ? .strong : (format == .italic ? .emphasis : .code)
    let spans = MarkdownWriting.spans(ns as String)
    var cuts: [NSRange] = []
    for span in spans where span.kind == kind {
      let hit = selection.length > 0 ? NSIntersectionRange(span.range, selection).length > 0
                                       : (selection.location >= span.range.location && selection.location <= NSMaxRange(span.range))
      guard hit else { continue }
      let before = spans.first { if case .marker = $0.kind { return NSMaxRange($0.range) == span.range.location } else { return false } }
      let after = spans.first { if case .marker = $0.kind { return $0.range.location == NSMaxRange(span.range) } else { return false } }
      if let before, let after { cuts.append(before.range); cuts.append(after.range) }
    }
    guard !cuts.isEmpty else {
      if selection.length == 0, let empty = WritingEditorControl.emptyMarkup(ns, at: selection.location), empty.format == format {
        view.selectedRange = empty.range
        view.insertText("")
        view.selectedRange = NSRange(location: empty.range.location, length: 0)
      } else { wrap(delimiters, delimiters) }
      return
    }
    cuts.sort { $0.location < $1.location }
    let shift = { (location: Int) in cuts.reduce(0) { $0 + ($1.location < location ? $1.length : 0) } }
    let start = selection.location - shift(selection.location)
    let end = NSMaxRange(selection) - shift(NSMaxRange(selection))
    for cut in cuts.reversed() { view.selectedRange = cut; view.insertText("") }
    view.selectedRange = NSRange(location: max(0, start), length: max(0, end - start))
  }
  private func toggleLine(_ view: UITextView, ns: NSString, selection: NSRange, pattern: String, marker: String) {
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return }
    let lines = WritingEditorControl.lines(of: ns, in: ns.paragraphRange(for: selection))
    guard !lines.isEmpty else { return }
    let matches = lines.map { regex.firstMatch(in: $0.text, range: NSRange(location: 0, length: ($0.text as NSString).length)) }
    let removing = matches.allSatisfy { $0 != nil }
    var edits: [(range: NSRange, replacement: String)] = []
    for (line, match) in zip(lines, matches) {
      if removing {
        if let match { edits.append((NSRange(location: line.range.location + match.range.location, length: match.range.length), "")) }
      } else if match == nil {
        edits.append((NSRange(location: line.range.location, length: 0), marker))
      }
    }
    guard !edits.isEmpty else { return }
    let delta = { (location: Int) -> Int in
      edits.reduce(0) { total, edit in
        if edit.range.length == 0 { return total + (edit.range.location <= location ? (edit.replacement as NSString).length : 0) }
        return total + (NSMaxRange(edit.range) <= location ? -edit.range.length : 0)
      }
    }
    let start = selection.location + delta(selection.location)
    let end = NSMaxRange(selection) + delta(NSMaxRange(selection))
    for edit in edits.sorted(by: { $0.range.location > $1.range.location }) {
      view.selectedRange = edit.range
      view.insertText(edit.replacement)
    }
    view.selectedRange = NSRange(location: max(0, start), length: max(0, end - start))
  }
}

/// Apple Notes keeps its writing tools one tap away and shows which ones are already
/// applied; a lit circle is that state, and tapping a lit control removes the markup.
struct WritingTools: View {
  let control: WritingEditorControl
  @Binding var sourceMode: Bool
  private var blockFormats: Set<WritingEditorControl.Format> { [.heading, .list, .quote, .code] }
  var body: some View {
    HStack(spacing: 0) {
      toggle("bold", .bold, "Bold", "writing-bold")
      toggle("italic", .italic, "Italic", "writing-italic")
      Menu {
        Toggle("Heading", systemImage: "textformat.size.larger", isOn: binding(.heading))
        Toggle("List", systemImage: "list.bullet", isOn: binding(.list))
        Toggle("Quote", systemImage: "text.quote", isOn: binding(.quote))
        Toggle("Code", systemImage: "chevron.left.forwardslash.chevron.right", isOn: binding(.code))
      } label: { glyph("textformat", on: !control.formats.isDisjoint(with: blockFormats)) }
        .menuOrder(.fixed)
        .accessibilityLabel("Text formatting").accessibilityIdentifier("writing-format")
      separator
      action("arrow.uturn.backward", "Undo", control.canUndo, "writing-undo") { control.undo() }
      action("arrow.uturn.forward", "Redo", control.canRedo, "writing-redo") { control.redo() }
      separator
      Button { sourceMode.toggle() } label: { glyph("curlybraces", on: sourceMode) }
        .accessibilityLabel(sourceMode ? "Use live formatting" : "Show Markdown source")
        .accessibilityValue(sourceMode ? "Source" : "Live formatting")
        .accessibilityIdentifier("writing-source-mode")
    }.buttonStyle(.plain)
  }
  private func binding(_ format: WritingEditorControl.Format) -> Binding<Bool> {
    Binding(get: { control.formats.contains(format) }, set: { _ in control.toggle(format) })
  }
  private func glyph(_ symbol: String, on: Bool) -> some View {
    Image(systemName: symbol)
      .font(.system(size: 17, weight: .medium))
      .foregroundStyle(on ? Color(.systemBackground) : Color.primary)
      .frame(width: 30, height: 30)
      .background(on ? liveGreen : Color.clear, in: Circle())
      .frame(width: 40, height: 44)
      .contentShape(Rectangle())
  }
  private func toggle(_ symbol: String, _ format: WritingEditorControl.Format, _ label: String, _ id: String) -> some View {
    let on = control.formats.contains(format)
    return Button { control.toggle(format) } label: { glyph(symbol, on: on) }
      .accessibilityLabel(label).accessibilityIdentifier(id)
      .accessibilityAddTraits(on ? .isSelected : [])
  }
  private func action(_ symbol: String, _ label: String, _ enabled: Bool, _ id: String, perform: @escaping () -> Void) -> some View {
    Button(action: perform) {
      Image(systemName: symbol).font(.system(size: 17, weight: .medium))
        .foregroundStyle(enabled ? AnyShapeStyle(Color.primary) : AnyShapeStyle(HierarchicalShapeStyle.tertiary))
        .frame(width: 40, height: 44).contentShape(Rectangle())
    }.disabled(!enabled).accessibilityLabel(label).accessibilityIdentifier(id)
  }
  private var separator: some View { Divider().frame(height: 20).padding(.horizontal, 4) }
}
