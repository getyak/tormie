import Foundation

@main struct ShareCardTests {
  static func main() {
    let hidden = "PRIVATE SOURCE NEVER SELECTED"
    let source = SourceReference(recordID: UUID().uuidString, version: 1, quote: hidden)
    let first = ServiceMessage(id: "one", role: "user", text: "  Synthetic words\n👩🏽‍🚀 中文  ", createdAt: "2026-11-05T00:00:00Z")
    let second = ServiceMessage(id: "two", role: "assistant", text: "**Synthetic reply**", sources: [source], createdAt: first.createdAt)
    let omitted = ServiceMessage(id: "three", role: "user", text: hidden, createdAt: first.createdAt)
    let document = ShareCardDocument.messages([first, second, omitted], selected: ["one", "two"])
    precondition(document.blocks.map(\.author) == ["You", "Tormie"])
    precondition(document.blocks.map(\.text) == [first.text, second.text])
    precondition(!document.copyText.contains(hidden))
    precondition(ShareCardDocument.messages([omitted], selected: []).blocks.isEmpty)
    let record = ServiceRecord(id: "record", text: first.text, kind: "text", capturedAt: first.createdAt, version: 1)
    precondition(ShareCardDocument.record(record).copyText == first.text)
    precondition(ShareCardStyle.allCases.count == 6 && ShareCardFormat.allCases.count == 3)
    precondition(ShareCardFormat.story.height == 1920)
    print("Share selection, exact text and privacy checks passed")
  }
}
