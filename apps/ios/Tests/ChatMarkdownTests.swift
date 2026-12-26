import Foundation
@main struct ChatMarkdownTests {
  static func main() throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { print("FAIL \(label)"); exit(1) } }
    for cluster in ["👨‍👩‍👧‍👦", "e\u{301}", "👍🏽", "🇨🇳"] {
      let source = ("前" + cluster + "後") as NSString
      let extent = NSRange(location: 1, length: cluster.utf16.count)
      for i in 2..<NSMaxRange(extent) {
        let caret = MarkdownWriting.safeSelection(NSRange(location: i, length: 0), in: source)
        check(caret == NSRange(location: 1, length: 0), "I-05 restored caret stays outside one composed character")
      }
      check(MarkdownWriting.safeSelection(extent, in: source) == extent,
        "I-05 a complete emoji selection stays intact")
      check(MarkdownWriting.safeSelection(NSRange(location: 0, length: 2), in: source) == NSRange(location: 0, length: 1),
        "I-05 a partial selection cannot extend into the next character")
      check(MarkdownWriting.safeSelection(NSRange(location: NSNotFound, length: Int.max), in: source)
        == NSRange(location: source.length, length: 0), "I-05 an expired selection safely clamps to the end")
    }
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
    let id = "73B65158-3C89-46EB-8A04-56F3C9EE3AE8"
    check(ChatReplyText.split(ChatReplyText.quoting(id: id, text: "Synthetic reply", draft: "", author: "Original Beta"))?.author == "Original Beta", "A quoted Agent reply preserves its actual author")
    let original = "## A reply\n\nKeep **these words**. 中文 👨‍👩‍👧‍👦"
    let draft = "  My own words\nnext line  "
    let quoted = ChatReplyText.quoting(id: id, text: original, draft: draft)
    let reply = ChatReplyText.split(quoted)
    check(reply?.messageID == id.lowercased() && reply?.quote == original, "quote retains exact reply text and normalized original identity")
    check(reply?.body == draft, "quoting preserves typed whitespace and newlines")
    check(ChatReplyText.split(reply!.replacingBody("New body"))?.body == "New body", "editing the body retains the unsent quote")
    check(ChatReplyText.split(ChatReplyText.quoting(id: id, text: "Replacement", draft: quoted))?.body == draft,
      "replacing a quote preserves the typed body without stacking old quotes")
    check(ChatReplyText.quoting(id: "invalid", text: original, draft: draft) == draft, "invalid original identity cannot fabricate a reply link")
    check(ChatReplyText.split("> [Tormie](tormie://message/not-an-id)\n> text\n\nbody") == nil, "malformed reply link remains ordinary text")
    check(ChatReplyText.split("> [Tormie](tormie://message/\(id))\nnot a quote\n\nbody") == nil, "malformed quote cannot hide user text")
    let longReply = String(repeating: "👨‍👩‍👧‍👦中", count: 350)
    let shortened = ChatReplyText.split(ChatReplyText.quoting(id: id, text: longReply, draft: ""))!
    check(shortened.quote == String(longReply.prefix(600)) + "…", "excerpt is bounded by Unicode characters without altering the original")
    let cached = ChatMarkdown.document(original), reused = ChatMarkdown.document(original)
    check(cached.map(\.id) == reused.map(\.id) && cached.map(\.text) == reused.map(\.text), "cached Markdown retains block identity and attributed content")
    let tasks = ChatMarkdown.parse("- [x] Done\n- [ ] Next")
    check(tasks.first?.taskChecked == true && tasks.last?.taskChecked == false, "task states retain checked and unchecked distinctions")
    check(String(tasks.first!.text.characters) == "Done", "task markers do not duplicate their visual checkboxes")
    check(ChatMarkdown.parse("Before\n\n---\n\nAfter").contains { $0.isRule }, "horizontal rules retain their section boundary")
    check(ChatMarkdown.previewText("# Heading\n\n**Strong** and `code`") == "Heading\nStrong and code", "quote previews omit Markdown control characters while preserving words")
    let humanQuote = ChatReplyText.quoting(id: UUID().uuidString, text: "Synthetic human message", draft: "An unsent response", author: "You")
    check(ChatReplyText.split(humanQuote)?.author == "You", "Quoting a human keeps authorship distinct from Tormie")
    check(String(RecordMarkdown.cardText("  Plain original.  ").characters) == "  Plain original.  ", "Plain card reading preserves literal whitespace without Markdown work")
    let paragraphs = "第一段第一行\n第一段第二行\n\n**第二段**\n下一行"
    let paragraphBytes = Data(paragraphs.utf8)
    check(String(RecordMarkdown.cardText(paragraphs).characters) == "第一段第一行\n第一段第二行\n\n第二段\n下一行",
      "Record reading preserves authored line breaks and blank paragraph boundaries")
    let memo = RecordMarkdown.cardText("1. 定义 evaluation objective\n2. 保留 **judgment** 的证据\n3. 检查结果")
    check(String(memo.characters) == "1. 定义 evaluation objective\n\n2. 保留 judgment 的证据\n\n3. 检查结果",
      "Mixed-language list items keep their text and gain visual boundaries")
    check(memo.runs.filter { $0[RecordMarkdown.ParagraphGap.self] == true }.count == 2,
      "Only list-item boundaries carry a paragraph gap")
    let importedMemo = RecordMarkdown.cardText("1、评估目标\n补充说明\n２）收集证据\n3．作出判断")
    check(String(importedMemo.characters) == "1、评估目标\n补充说明\n\n２）收集证据\n\n3．作出判断",
      "Imported full-width list markers keep their original characters and standalone line breaks")
    check(Data(paragraphs.utf8) == paragraphBytes, "Reading leaves the original bytes intact")
    let card = RecordMarkdown.cardText("# Heading\n\n**Strong** and `code`\n\n- [x] Done\n\n| A | B |\n| --- | --- |\n| c | d |")
    let cardWords = String(card.characters)
    check(cardWords.contains("Heading") && cardWords.contains("Strong and code") && !cardWords.contains("**"), "Cards render restrained inline formatting")
    let bilingualHeadings = RecordMarkdown.cardText("# Field Notes\n\n## 城市散步\n\n## Mixed 标题\n\n### Details\n\n**Keep bold**")
    let styles = bilingualHeadings.runs.compactMap { $0[RecordMarkdown.Heading.self] }
    check(styles.map(\.level) == [1, 2, 2, 3], "Record reading retains each authored heading level")
    let previewBlocks = "# Travel\n\n## 城市\n\n### Morning\n\nKeep #散步 🌿\nnext line"
    let compact = RecordMarkdown.previewText(previewBlocks)
    check(String(compact.characters) == "Travel\n城市\nMorning\nKeep #散步 🌿\nnext line",
      "Compact cards count content lines, retaining authored breaks, hashtags and emoji")
    check(compact.runs.compactMap { $0[RecordMarkdown.Heading.self]?.level } == [1, 2, 3],
      "Compact styling preserves the original heading levels")
    check(RecordMarkdown.cardText(previewBlocks).runs.filter { $0[RecordMarkdown.ParagraphGap.self] == true }.count == 3,
      "Previewing does not change cached paragraph spacing for full reading")
    check(styles.map(\.usesLatinSerif) == [true, false, false, false],
      "Only prominent Latin headings use the serif style")
    check(bilingualHeadings.runs.contains { $0.inlinePresentationIntent?.contains(.stronglyEmphasized) == true },
      "Heading hierarchy leaves authored inline emphasis intact")
    check(cardWords.contains("☑ Done") && cardWords.contains("A · B"), "Card tasks and tables stay compact and readable")
    let writing = "## 中文 👨‍👩‍👧‍👦\n\n**strong** and *soft* `**literal**`\n> quote\n[site](https://example.com)"
    let bytes = Data(writing.utf8)
    let spans = MarkdownWriting.spans(writing)
    check(spans.contains { $0.kind == .heading(2) } && spans.contains { $0.kind == .strong }, "Live writing recognizes headings and emphasis")
    check(spans.allSatisfy { Range($0.range, in: writing) != nil }, "All live ranges remain valid across Unicode and emoji")
    check(Data(writing.utf8) == bytes, "Styling leaves exact original bytes intact")
    let codeSpans = MarkdownWriting.spans("`**literal**`\n```md\n**not bold**\n```")
    check(!codeSpans.contains { $0.kind == .strong }, "Code punctuation is never styled as emphasis")
    let nestedFence = MarkdownWriting.spans("````md\n```\n~~~\n**literal**\n````")
    check(!nestedFence.contains { $0.kind == .strong } && nestedFence.filter { $0.kind == .code }.count == 3, "Shorter and foreign fence lines stay visible as literal code")
    check(!MarkdownWriting.spans("\\**literal**").contains { $0.kind == .strong }, "Escaped delimiters remain literal")
    check(MarkdownWriting.activeParagraph(in: "first\n中文", selection: NSRange(location: 999, length: 1)).location == 6, "Caret paragraph clamps safely at the end")
    check(MarkdownWriting.spans("[unsafe](javascript:alert)").isEmpty, "Unsafe link syntax is never hidden")
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".md")
    defer { try? FileManager.default.removeItem(at: file) }
    try Data(writing.utf8).write(to: file)
    let originalFileBytes = try Data(contentsOf: file)
    check(WritingFile.read(file) == writing && originalFileBytes == bytes, "Markdown file import preserves editable text and untouched original file")
    try writing.write(to: file, atomically: true, encoding: .utf16)
    check(WritingFile.read(file) == writing, "BOM-marked UTF-16 text imports as editable Unicode while its original file remains attached")
    try String(repeating: "x", count: 256_001).write(to: file, atomically: true, encoding: .utf8)
    check(WritingFile.read(file) == nil, "Oversized text originals remain files without an oversized editor import")
    print("\(checks) Markdown checks, 0 failures")
  }
}
