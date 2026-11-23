import Foundation

enum ShareCardStyle: String, CaseIterable, Identifiable, Sendable {
  case paper, editorial, botanical, midnight, terracotta, postcard, journal, typewriter
  var id: String { rawValue }
  var title: String { switch self { case .editorial: "Book"; case .botanical: "Marker"; case .midnight: "Night"; case .terracotta: "Letter"; case .postcard: "Field notes"; case .journal: "Margin"; default: rawValue.capitalized } }
  var typography: ShareCardTypography {
    switch self {
    case .paper: ShareCardTypography(left: 128, right: 128, top: 140, leading: 1.55, sizes: [72, 60, 50])
    case .editorial: ShareCardTypography(left: 140, right: 140, top: 152, leading: 1.7, sizes: [68, 58, 50], fonts: ["TormieBook-Regular"])
    case .botanical: ShareCardTypography(leading: 1.7)
    case .midnight: ShareCardTypography(left: 140, right: 140, top: 152, leading: 1.7, fonts: ["TormieBook-Regular"])
    case .terracotta: ShareCardTypography(left: 132, right: 132, top: 140, leading: 1.7, sizes: [72, 64, 54], fonts: ["TormieCursive-Regular", "TormieLetter-Regular"])
    case .postcard: ShareCardTypography(left: 72, right: 72, top: 72, leading: 1.72, fonts: ["TormieCursive-Regular", "TormieLetter-Regular"], photoHeight: 1160)
    case .journal: ShareCardTypography(left: 160, leading: 1.85, fonts: ["AvenirNext-Regular"])
    case .typewriter: ShareCardTypography(left: 104, right: 104, leading: 1.7, sizes: [62, 54, 48], fonts: ["Menlo-Regular"])
    }
  }
  var serif: Bool { self == .editorial || self == .terracotta }
}
struct ShareCardTypography: Sendable {
  var left: Double = 90
  var right: Double = 90
  var top: Double = 96
  var leading: Double = 1.65
  var sizes: [Double] = [64, 56, 48]
  var fonts: [String] = []
  var photoHeight: Double = 1040
  var width: Double { 1080 - left - right }
}
enum ShareCardFormat: String, CaseIterable, Identifiable, Sendable {
  case auto, portrait, square, story
  var id: String { rawValue }
  var height: Int { switch self { case .auto: 12000; case .portrait: 1350; case .square: 1080; case .story: 1920 } }
  var title: String { switch self { case .auto: "Fit content"; case .portrait: "Portrait · 4:5"; case .square: "Square · 1:1"; case .story: "Story · 9:16" } }
}
struct ShareCardOptions: Equatable, Sendable {
  var style: ShareCardStyle = .paper
  var font: ShareCardFont = .theme
  var alignment: ShareCardAlignment = .left
  var format: ShareCardFormat = .auto
  var textSize: Double = 0
  var showsDate = true
  var showsTime = false
  var showsCount = false
  var showsSignature = true
  var includesImages = true
  static func recommended(for document: ShareCardDocument) -> Self {
    var options = Self()
    if document.images.isEmpty, document.blocks.count == 1,
      document.blocks.first?.author == nil, document.copyText.count <= 180 {
      options.style = .editorial
    }
    return options
  }
  func resolvedTextSize(for document: ShareCardDocument) -> Double {
    textSize > 0 ? textSize : style.typography.sizes[document.copyText.count <= 56 ? 0 : document.copyText.count <= 180 ? 1 : 2]
  }
  var footerHeight: Double {
    showsSignature || showsDate || showsTime || showsCount ? 180 : 96
  }
  var typography: ShareCardTypography {
    var metrics = style.typography
    switch font {
    case .theme: break
    case .serif: metrics.fonts = ["TormieBook-Regular"]
    case .sans: metrics.fonts = []
    case .mono: metrics.fonts = ["Menlo-Regular"]
    case .cursive: metrics.fonts = ["TormieCursive-Regular", "TormieLetter-Regular"]
    }
    return metrics
  }
}
enum ShareCardFont: String, CaseIterable, Identifiable, Sendable {
  case theme, serif, sans, mono, cursive
  var id: String { rawValue }
  var title: String { switch self { case .theme: "Theme default"; case .sans: "Sans serif"; default: rawValue.capitalized } }
}
enum ShareCardAlignment: String, CaseIterable, Identifiable, Sendable {
  case left, center, right
  var id: String { rawValue }
  var title: String { rawValue.capitalized }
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
  var isLocalRecord = false
  var copyText: String {
    blocks.map { block in block.author.map { $0 + "\n" + block.text } ?? block.text }.joined(separator: "\n\n")
  }
  var hasContent: Bool { hasWords || !images.isEmpty }
  func metadata(_ options: ShareCardOptions) -> String {
    var parts: [String] = []
    if let date = date.flatMap(RecordTimestamp.date) {
      if options.showsDate {
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: "en_US"); formatter.dateFormat = "MMM d, yyyy"
        parts.append(formatter.string(from: date))
      }
      if options.showsTime {
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: "en_GB"); formatter.dateFormat = "HH:mm"
        parts.append(formatter.string(from: date))
      }
    }
    if options.showsCount {
      let count = title == "Conversation" ? blocks.count : 1
      let noun = switch title {
      case "Conversation": "message"
      case "Library entry": "entry"
      default: "record"
      }
      parts.append("\(count) \(noun)\(count == 1 ? "" : "s")")
    }
    return parts.joined(separator: "   ")
  }
  var automaticTextSize: Double { ShareCardOptions().resolvedTextSize(for: self) }
  var hasWords: Bool { blocks.contains { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }
  static func record(_ record: ServiceRecord) -> Self {
    Self(title: record.bodyIsDerivedTranscript ? "Derived transcript" : "Note",
      blocks: [ShareCardBlock(text: record.text)], date: record.capturedAt,
      images: (record.assets ?? []).filter { $0.mimeType?.lowercased().hasPrefix("image/") == true },
      isLocalRecord: record.version == 0)
  }
  static func libraryEntry(_ entry: LibraryEntry) -> Self {
    Self(title: "Library entry", blocks: [ShareCardBlock(text: entry.summary)])
  }
  static func messages(_ messages: [ServiceMessage], selected: Set<String>) -> Self {
    let chosen = messages.filter { selected.contains($0.id) && ["user", "assistant"].contains($0.role) }
    return Self(title: "Conversation", blocks: chosen.map {
      // Only the selected message body: no source snapshots, filenames or Memory.
      ShareCardBlock(text: $0.text, author: $0.role == "user" ? "You" : ($0.agentName ?? ($0.agentID == nil || $0.agentID == "tormie" ? "Tormie" : "Agent")))
    }, date: chosen.first?.createdAt)
  }
}
