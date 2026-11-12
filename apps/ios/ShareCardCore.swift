import Foundation

enum ShareCardStyle: String, CaseIterable, Identifiable, Sendable {
  case paper, editorial, botanical, midnight, terracotta, postcard
  var id: String { rawValue }
  var title: String { switch self { case .botanical: "Marker"; case .terracotta: "Clay"; default: rawValue.capitalized } }
  var serif: Bool { self == .editorial || self == .terracotta }
}
enum ShareCardFormat: String, CaseIterable, Identifiable, Sendable {
  case auto, portrait, square, story
  var id: String { rawValue }
  var height: Int { switch self { case .auto: 1440; case .portrait: 1350; case .square: 1080; case .story: 1920 } }
  var title: String { switch self { case .auto: "Fit content"; case .portrait: "Portrait · 4:5"; case .square: "Square · 1:1"; case .story: "Story · 9:16" } }
}
struct ShareCardOptions: Equatable, Sendable {
  var style: ShareCardStyle = .paper
  var format: ShareCardFormat = .auto
  var textSize: Double = 0
  var showsDate = false
  var showsSignature = true
  var showsDownload = true
  var includesImages = true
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
  var images: [ServiceAsset] = []
  var copyText: String {
    blocks.map { block in block.author.map { $0 + "\n" + block.text } ?? block.text }.joined(separator: "\n\n")
  }
  var hasContent: Bool { hasWords || !images.isEmpty }
  var automaticTextSize: Double { let count = copyText.count; return count <= 56 ? 64 : count <= 180 ? 56 : 48 }
  static let downloadURL = "https://tormie.com/download/"
  var hasWords: Bool { blocks.contains { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }
  static func record(_ record: ServiceRecord) -> Self {
    Self(title: record.bodyIsDerivedTranscript ? "Derived transcript" : "Note",
      blocks: [ShareCardBlock(text: record.text)], date: record.capturedAt, images: (record.assets ?? []).filter { $0.mimeType?.hasPrefix("image/") == true })
  }
  static func messages(_ messages: [ServiceMessage], selected: Set<String>) -> Self {
    let chosen = messages.filter { selected.contains($0.id) && ["user", "assistant"].contains($0.role) }
    return Self(title: "Conversation", blocks: chosen.map {
      // Only the selected message body: no source snapshots, filenames or Memory.
      ShareCardBlock(text: $0.text, author: $0.role == "user" ? "You" : "Tormie")
    }, date: chosen.first?.createdAt)
  }
}
