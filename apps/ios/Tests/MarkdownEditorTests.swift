import SwiftUI
import UIKit

@main @MainActor struct MarkdownEditorTests {
  final class Draft { var text = "## 中文 👨‍👩‍👧‍👦\n\n**Strong** and `code`\n"; var focused = false }
  static func main() {
    var checks = 0, failures = 0
    func check(_ value: Bool, _ label: String) {
      checks += 1; if !value { failures += 1; print("FAIL \(label)") }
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
    view.unmarkText(); coordinator.textViewDidChange(view)
    check(draft.text == composed && view.text == composed, "Committing composed Chinese preserves the model and original")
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
    check(view.text.hasSuffix("## ") && control.formats.contains(.heading), "Heading marks the caret paragraph and reads as applied")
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
    print("\(checks) UIKit writing checks, \(failures) failures")
    exit(failures == 0 ? 0 : 1)
  }
}
