import CoreText
import SwiftUI
import UIKit

@main @MainActor struct MarkdownEditorTests {
  final class Draft { var text = "## 中文 👨‍👩‍👧‍👦\n\n**Strong** and `code`\n"; var focused = false }
  static func main() {
    var checks = 0, failures = 0
    func check(_ value: Bool, _ label: String) {
      checks += 1; if !value { failures += 1; print("FAIL \(label)") }
    }
    do {
      let normal = UITraitCollection(preferredContentSizeCategory: .large)
      let large = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraLarge)
      for style in [UIFont.TextStyle.body, .callout, .subheadline] {
        let font = UIFont.tormieProse(style, traits: normal)
        let standard = UIFont.preferredFont(forTextStyle: style, compatibleWith: normal)
        check(font.pointSize == standard.pointSize && UIFont.tormieProse(style, traits: large).pointSize > font.pointSize,
          "Legibility variants follow the system text size")
        let sample = "AI Il1 你好"
        let text = NSAttributedString(string: sample, attributes: [.font: font])
        let glyphs = CTLineCreateWithAttributedString(text)
        let runs = CTLineGetGlyphRuns(glyphs) as! [CTRun]
        let first = runs[0]
        var ids = [CGGlyph](repeating: 0, count: CTRunGetGlyphCount(first))
        CTRunGetGlyphs(first, CFRangeMake(0, 0), &ids)
        check(text.string == sample && ids.count >= 6 && Set(ids[3...5]).count == 3,
          "The system draws distinct I, l and 1 glyphs without changing the text")
      }
    }
    do {
      let document = Draft(), writer = WritingEditorControl(draftByteLimit: 4_194_304)
      let surface = MarkdownEditor(text: Binding(get: { document.text }, set: { document.text = $0 }),
        focused: Binding(get: { document.focused }, set: { document.focused = $0 }), control: writer)
      let delegate = MarkdownEditor.Coordinator(surface)
      let field = UITextView()
      writer.view = field
      let dense = String(repeating: "`x` **y** ", count: 100_000)
      field.text = ""
      check(delegate.textView(field, shouldChangeTextIn: NSRange(location: 0, length: 0), replacementText: dense),
        "I-09 a long mixed-Markdown paste below one MiB is admitted by the actual editor")
      field.text = dense
      field.selectedRange = NSRange(location: dense.utf16.count / 2, length: 0)
      delegate.textViewDidChange(field)
      delegate.textViewDidChangeSelection(field)
      writer.toggle(.bold)
      check(!writer.supportsFormatting && writer.formats.isEmpty && document.text == dense &&
        field.selectedRange.location == dense.utf16.count / 2,
        "I-06 long source keeps its middle selection without full-document formatting work")
      check(!writer.acceptsEdit(from: dense.utf8.count, to: 4_194_305) && writer.rejectedGrowth,
        "I-09 exceeding the draft limit raises an explicit notice instead of silent truncation")
      check(writer.acceptsEdit(from: 4_194_305, to: 4_194_304), "I-09 older oversized drafts can always be shortened")
    }
    let draft = Draft(), control = WritingEditorControl()
    var editor = MarkdownEditor(text: Binding(get: { draft.text }, set: { draft.text = $0 }),
      focused: Binding(get: { draft.focused }, set: { draft.focused = $0 }), control: control)
    let coordinator = MarkdownEditor.Coordinator(editor)
    let view = UITextView(); view.text = draft.text; view.delegate = coordinator; control.view = view
    let original = Data(draft.text.utf8)
    view.selectedRange = NSRange(location: (view.text as NSString).length, length: 0)
    coordinator.decorate(view)
    check(Data(view.text.utf8) == original && Data(draft.text.utf8) == original, "Rendering preserves the exact original and model bytes")
    let bold = (view.text as NSString).range(of: "Strong")
    check((view.textStorage.attribute(.font, at: bold.location, effectiveRange: nil) as? UIFont)?.fontDescriptor.symbolicTraits.contains(.traitBold) == true, "Live text contains real bold glyph styling")
    let marker = (view.text as NSString).range(of: "**")
    check((view.textStorage.attribute(.font, at: marker.location, effectiveRange: nil) as? UIFont)?.pointSize ?? 99 < 1, "Inactive paragraph hides Markdown delimiters")
    let caret = view.selectedRange
    editor.sourceMode = true; coordinator.parent = editor; coordinator.decorate(view)
    check(view.selectedRange == caret && Data(view.text.utf8) == original, "Switching source preserves the caret and original")
    check((view.textStorage.attribute(.font, at: marker.location, effectiveRange: nil) as? UIFont)?.pointSize ?? 0 > 1, "Source mode reveals editable punctuation")
    editor.sourceMode = false; coordinator.parent = editor
    view.selectedRange = NSRange(location: (view.text as NSString).length, length: 0)
    view.setMarkedText("拼音", selectedRange: NSRange(location: 2, length: 0))
    check(view.markedTextRange != nil, "UIKit created a real marked composition range")
    let composed = view.text!
    coordinator.textViewDidChange(view); coordinator.decorate(view)
    check(view.text == composed && view.markedTextRange != nil, "Live rendering leaves ongoing Chinese composition untouched")
    let saved = control.finishInput(fallback: "stale")
    check(view.markedTextRange == nil && saved == composed, "I-01 Done commits a marked candidate before reading the note")
    coordinator.textViewDidChange(view)
    check(draft.text == composed && view.text == composed, "Committing composed Chinese preserves the model and original")
    check(WritingEditorControl().finishInput(fallback: composed) == composed, "A detached editor keeps its draft")
    let final = composed + " 👨‍👩‍👧‍👦 cafe\u{301}　最後の一語"
    view.text = final
    let savedCorrection = control.finishInput(fallback: draft.text)
    check(savedCorrection.map { Data($0.utf8) } == Data(final.utf8), "I-02 I-05 a late UIKit change keeps its exact final bytes")
    view.text = composed; coordinator.textViewDidChange(view)
    view.selectedRange = NSRange(location: (view.text as NSString).length, length: 0)
    control.wrap("**", "**")
    let end = (view.text as NSString).length
    check(view.selectedRange.location == end - 2, "Formatting an empty selection leaves the caret inside the delimiters")
    check(view.text.hasSuffix("****"), "Formatting uses portable Markdown without HTML serialization")
    control.refresh()
    check(control.formats.contains(.bold), "A caret inside an empty delimiter pair reports the bold format")
    control.toggle(.bold)
    check(!view.text.hasSuffix("****"), "Tapping the lit control again takes the empty pair back out")
    check(view.selectedRange.location == (view.text as NSString).length, "Removing the pair returns the caret to where it was")
    let plainLength = (view.text as NSString).length
    control.toggle(.heading)
    check(view.text.hasSuffix("## 拼音") && control.formats.contains(.heading), "Heading marks the caret paragraph and reads as applied")
    control.toggle(.heading)
    check((view.text as NSString).length == plainLength && !control.formats.contains(.heading), "Tapping heading again removes the marker")
    let strong = (view.text as NSString).range(of: "Strong")
    view.selectedRange = strong
    control.refresh()
    check(control.formats.contains(.bold), "A selection inside bold words reports the bold format")
    control.toggle(.bold)
    check(!(view.text as NSString).contains("**Strong**") && (view.text as NSString).contains("Strong"),
      "Tapping bold on bold words removes only the delimiters")
    check(view.selectedRange == (view.text as NSString).range(of: "Strong"), "The words stay selected after the delimiters are removed")
    view.text = "Already written\n"
    view.selectedRange = NSRange(location: view.text.utf16.count, length: 0)
    control.toggle(.quote)
    check(view.text == "Already written\n> ", "Formatting a trailing empty paragraph leaves the previous paragraph intact")
    let multiLine = "  Café\r\n  中文 👨‍👩‍👧‍👦\r\n"
    view.text = multiLine
    view.selectedRange = NSRange(location: 0, length: multiLine.utf16.count)
    control.toggle(.list)
    check(view.text == "  - Café\r\n  - 中文 👨‍👩‍👧‍👦\r\n", "Formatting every selected line preserves indentation and CRLF")
    control.toggle(.list)
    check(Data(view.text.utf8) == Data(multiLine.utf8), "Toggling a multiline format round-trips exact source bytes")
    let nearLimit = "one\ntwo" + String(repeating: "x", count: 255_990)
    view.text = nearLimit
    view.selectedRange = NSRange(location: 0, length: nearLimit.utf16.count)
    let fullSelection = view.selectedRange
    control.toggle(.list)
    check(view.text == nearLimit && view.selectedRange == fullSelection, "Over-limit formatting changes neither line nor selection")
    view.text = "See #notes and `#code`"
    coordinator.decorate(view)
    let noteTag = (view.text as NSString).range(of: "#notes").location
    let codeTag = (view.text as NSString).range(of: "#code").location
    let tagBackground = view.textStorage.attribute(.backgroundColor, at: noteTag, effectiveRange: nil) as? UIColor
    let codeBackground = view.textStorage.attribute(.backgroundColor, at: codeTag, effectiveRange: nil) as? UIColor
    check(tagBackground != nil && codeBackground == .secondarySystemBackground, "Live tags are highlighted without styling code as a tag")
    coordinator.parent.sourceMode = true
    coordinator.decorate(view)
    check(view.textStorage.attribute(.backgroundColor, at: noteTag, effectiveRange: nil) == nil,
      "Source mode removes tag styling without changing the original")
    print("\(checks) UIKit writing checks, \(failures) failures")
    exit(failures == 0 ? 0 : 1)
  }
}
