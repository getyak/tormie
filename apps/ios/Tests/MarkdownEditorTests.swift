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
    print("\(checks) UIKit writing checks, \(failures) failures")
    exit(failures == 0 ? 0 : 1)
  }
}
