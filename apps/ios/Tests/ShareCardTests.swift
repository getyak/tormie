import Foundation

@main struct ShareCardTests {
  static func main() {
    let hidden = "PRIVATE SOURCE NEVER SELECTED"
    let source = SourceReference(recordID: UUID().uuidString, version: 1, quote: hidden)
    let first = ServiceMessage(id: "one", role: "user", text: "  Synthetic words\n👩🏽‍🚀 中文  ", createdAt: "2026-11-05T00:00:00Z")
    let second = ServiceMessage(id: "two", role: "assistant", text: "**Synthetic reply**", sources: [source], createdAt: first.createdAt)
    var authored = second; authored.agentID = UUID().uuidString; authored.agentName = "Original Beta"
    precondition(ShareCardDocument.messages([authored], selected: [authored.id]).blocks.first?.author == "Original Beta")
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
    // Both native and browser clients consume the same synthetic contract.
    let fixtureURL = URL(fileURLWithPath: #filePath).absoluteURL.deletingLastPathComponent()
      .appendingPathComponent("../../../tests/fixtures/share-contract.json").standardized
    let fixture = try! JSONSerialization.jsonObject(with: Data(contentsOf: fixtureURL)) as! [String: Any]
    let rows = (fixture["messages"] as! [[String: Any]]).map {
      ServiceMessage(id: $0["id"] as! String, role: $0["role"] as! String,
        text: $0["text"] as! String, createdAt: $0["created_at"] as? String ?? "")
    }
    let chosen = ShareCardDocument.messages(rows, selected: Set(fixture["selected"] as! [String]))
    precondition(chosen.copyText == fixture["expectedText"] as! String)
    precondition(ShareCardStyle.allCases.map(\.rawValue) == fixture["styles"] as! [String])
    for format in fixture["formats"] as! [[String: Any]] {
      precondition(ShareCardFormat(rawValue: format["id"] as! String)?.height == format["height"] as? Int)
    }
    print("Share selection, exact text, privacy and shared fixture checks passed")
  }
}
