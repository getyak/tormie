import Foundation

enum ShareCardStyle: String, CaseIterable, Identifiable, Sendable {
  case paper, editorial, botanical, midnight, terracotta, postcard
  var id: String { rawValue }
  var title: String { rawValue.capitalized }
  var serif: Bool { self == .editorial || self == .paper || self == .terracotta }
}
enum ShareCardFormat: String, CaseIterable, Identifiable, Sendable {
  case portrait, square, story
  var id: String { rawValue }
  var height: Int { switch self { case .portrait: 1350; case .square: 1080; case .story: 1920 } }
  var title: String { switch self { case .portrait: "Portrait · 4:5"; case .square: "Square · 1:1"; case .story: "Story · 9:16" } }
}
struct ShareCardOptions: Equatable, Sendable {
  var style: ShareCardStyle = .paper
  var format: ShareCardFormat = .portrait
  var textSize: Double = 44
  var showsDate = false
  var showsSignature = true
}
struct ShareCardBlock: Sendable {
  let text: String
  var author: String? = nil
}
struct ShareCardDocument: Identifiable, Sendable {
  let id = UUID()
  var title: String
  var blocks: [ShareCardBlock]
  var date: String?
  var copyText: String {
    blocks.map { block in block.author.map { $0 + "\n" + block.text } ?? block.text }.joined(separator: "\n\n")
  }
  var hasWords: Bool { blocks.contains { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }
  static func record(_ record: ServiceRecord) -> Self {
    Self(title: record.bodyIsDerivedTranscript ? "Derived transcript" : "Note",
      blocks: [ShareCardBlock(text: record.text)], date: record.capturedAt)
  }
  static func messages(_ messages: [ServiceMessage], selected: Set<String>) -> Self {
    let chosen = messages.filter { selected.contains($0.id) && ["user", "assistant"].contains($0.role) }
    return Self(title: "Conversation", blocks: chosen.map {
      // Only the selected message body: no source snapshots, filenames or Memory.
      ShareCardBlock(text: $0.text, author: $0.role == "user" ? "You" : ($0.agentName ?? ($0.agentID == nil || $0.agentID == "tormie" ? "Tormie" : "Agent")))
    }, date: chosen.first?.createdAt)
  }
}
