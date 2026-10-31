import Foundation
@main struct ChatMarkdownTests {
  static func main() throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    let blocks = ChatMarkdown.parse("# A quiet thought\n\n**Bold** and *soft* 中文 🌿.\n\n- First\n- Second\n\n> A quote\n\n```swift\nlet x = 1\n```\n\n| A | B |\n| --- | --- |\n| c | d |")
    check(blocks.first?.heading == 1, "headings retain hierarchy")
    check(blocks.contains { $0.marker == "•" }, "list markers retained")
    check(blocks.contains { $0.quoteDepth == 1 }, "quotes remain distinct")
    check(blocks.contains { $0.codeLanguage == "swift" && String($0.text.characters).contains("let x = 1") }, "code preserves whitespace")
    check(blocks.filter { !$0.cells.isEmpty }.count == 2, "tables retain two structured rows")
    check(blocks.contains { String($0.text.characters).contains("中文 🌿") }, "multilingual content preserved")
    let links = ChatMarkdown.parse("[bad](javascript:alert) [good](https://example.com) [file](file:///etc/passwd)")
    let urls = links.flatMap { $0.text.runs.compactMap(\.link) }
    check(urls.count == 1 && urls[0].scheme == "https", "only safe external links survive")
    check(ChatMarkdown.parse("ordinary\nwords").count == 1, "plain prose remains a paragraph")
    check(!ChatMarkdown.parse("```\nunclosed\n中文").isEmpty, "unfinished code remains readable")
    let nested = ChatMarkdown.parse("1. Outer\n   - Inner\n   - Inner two\n2. Next")
    check(nested.first?.marker == "1." && nested.first?.indentation == 1, "outer ordered marker stays ordered")
    check(nested.first { String($0.text.characters) == "Inner" }?.marker == "•", "nested unordered marker does not inherit ordered parent")
    check(nested.first { String($0.text.characters) == "Inner" }?.indentation == 2, "nested level counts list containers")
    print("\(checks) Markdown checks, 0 failures")
  }
}
