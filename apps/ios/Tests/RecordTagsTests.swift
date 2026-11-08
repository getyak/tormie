import Foundation

@main struct RecordTagsTests {
  static func main() throws {
    var checks = 0
    var failures = 0
    func check(_ value: Bool, _ name: String) {
      checks += 1
      if !value { failures += 1 }
      print("\(value ? "PASS" : "FAIL") \(name)")
    }
    let text = "Synthetic #Work/Project，#阅读/书 📎 #C++ #100% #under_score."
    let spans = RecordTags.spans(text)
    check(spans.map(\.tag) == ["#Work/Project", "#阅读/书", "#C++", "#100%", "#under_score"],
      "Inline tags preserve hierarchy, Unicode and literal plus/percent/underscore")
    check(spans.allSatisfy { span in Range(span.range, in: text).map { String(text[$0]) == span.tag } == true },
      "Every inline span selects the exact unchanged original substring")
    check(RecordTags.spans("word#joined https://example.test/?#fragment https://example.test/foo(#fragment www.example.test/?#web mailto:synthetic@example.test#fragment\n# Heading\n#Work/").isEmpty,
      "Joined words, URL fragments, headings and incomplete slash paths stay plain")
    check(RecordTags.spans("#Design notes/C++! #Other", catalog: ["#Design notes/C++"]).map(\.tag)
      == ["#Design notes/C++", "#Other"], "Longest imported catalog labels can contain spaces and punctuation")
    check(RecordTags.spans("#Work/Project #Workbook #Work", catalog: ["#Work"]).map(\.tag)
      == ["#Work/Project", "#Workbook", "#Work"], "Known parents cannot truncate longer paths or sibling names")
    check(RecordTags.normalize("Work/Project") == "#Work/Project"
      && RecordTags.normalize("#Work//Project") == nil && RecordTags.normalize("#Work/") == nil
      && RecordTags.normalize("#Work/ ") == nil && RecordTags.normalize("#Work\u{7f}") == nil,
      "Filter normalization preserves nonempty case-sensitive hierarchy")
    check(RecordTags.contains("#Work/Project", in: "#Work")
      && !RecordTags.contains("#Workbook", in: "#Work") && !RecordTags.contains("#work", in: "#Work"),
      "Parent membership uses slash boundaries and case-sensitive matching")
    check(RecordTags.normalize("#work ") == "#work "
      && RecordTags.contains("#work /child", in: "#work "),
      "Canonical imported parent spaces remain exact when navigating a hierarchy")
    check(!RecordTags.same("#caf\u{00e9}", "#cafe\u{0301}")
      && !RecordTags.contains("#caf\u{00e9}/child", in: "#cafe\u{0301}"),
      "Distinct Unicode code-point paths match the server's binary tag comparison")
    check(RecordTags.tag(from: RecordTags.url(for: "#阅读/C++ 100%")!) == "#阅读/C++ 100%",
      "Local tag links round-trip Unicode, spaces and percent signs without external navigation")
    check(RecordTags.tag(from: URL(string: "https://example.test/?tag=%23Work")!) == nil,
      "External URLs cannot masquerade as an internal tag action")
    let truncated = String(repeating: "a", count: 395) + " #Complete/LongPath"
    let display = String(truncated.prefix(400))
    check(RecordTags.visibleSpans(original: truncated, displayed: display).isEmpty,
      "A preview cut through a hashtag cannot invent a shorter clickable tag")
    check(RecordTags.visibleSpans(original: "#Work a longer synthetic original", displayed: "#Work a longer").map(\.tag) == ["#Work"],
      "A complete tag remains interactive when later original text is omitted")
    let markdown = "## Heading\n\nA **thought** #Work/reading"
    let rendered = "Heading\nA thought #Work/reading"
    let mapped = RecordTags.renderedSpans(original: markdown, preview: markdown, rendered: rendered)
    check(mapped.map(\.tag) == ["#Work/reading"], "Markdown tags stay interactive after punctuation and offsets change")
    check(mapped.first.map { (rendered as NSString).substring(with: $0.range) } == "#Work/reading", "Rendered tag ranges resolve against the displayed Unicode text")
    let cut = "## Heading\n#Complete/Long"
    check(RecordTags.renderedSpans(original: cut, preview: "## Heading\n#Complete", rendered: "Heading\n#Complete").isEmpty, "Formatting cannot turn a truncated source tag into a shorter action")
    print("\(checks) record tag checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
