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
    case .journal: ShareCardTypography(left: 112, right: 112, top: 120, leading: 1.55, fonts: ["AvenirNext-Regular"], minimumHeight: 720, topEdge: 8)
    case .typewriter: ShareCardTypography(left: 104, right: 104, leading: 1.7, sizes: [62, 54, 48], fonts: ["Menlo-Regular"])
    }
  }
  var footerComposition: String {
    switch self {
    case .editorial, .midnight, .terracotta: "center"
    case .botanical, .journal, .typewriter: "left"
    default: "split"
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
  var minimumHeight: Double = 1080
  var topEdge: Double = 0
  var width: Double { 1080 - left - right }
}
enum ShareCardFormat: String, CaseIterable, Identifiable, Sendable {
  case auto, portrait, square, story
  var id: String { rawValue }
  var height: Int { switch self { case .auto: 12000; case .portrait: 1350; case .square: 1080; case .story: 1920 } }
  var title: String { switch self { case .auto: "Fit content"; case .portrait: "Portrait · 4:5"; case .square: "Square · 1:1"; case .story: "Story · 9:16" } }
}
enum ShareCardAction: Equatable {
  case shareImages, saveImages, copyText, openThreads(URL)
}

enum ShareCardDestination: String, CaseIterable, Identifiable {
  case system, xiaohongshu, wechat, threads, jike
  var id: Self { self }
  var title: String {
    switch self {
    case .system: "Any App"
    case .xiaohongshu: "小红书"
    case .wechat: "WeChat"
    case .threads: "Threads"
    case .jike: "即刻"
    }
  }

  func format(_ selected: ShareCardFormat) -> ShareCardFormat {
    selected == .auto && self != .system ? .portrait : selected
  }

  func action(for document: ShareCardDocument, includesPhotos: Bool) -> ShareCardAction {
    switch self {
    case .system, .wechat: return .shareImages
    case .xiaohongshu: return .saveImages
    case .threads, .jike:
      let text = document.copyText
      guard !includesPhotos, document.hasWords, text.utf16.count <= 500 else {
        return self == .threads ? .shareImages : .saveImages
      }
      if self == .jike { return .copyText }
      var composer = URLComponents()
      composer.scheme = "https"
      composer.host = "www.threads.com"
      composer.path = "/intent/post"
      composer.queryItems = [URLQueryItem(name: "text", value: text)]
      // A raw plus in a query value can be decoded as a space.
      composer.percentEncodedQuery = composer.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
      return composer.url.map(ShareCardAction.openThreads) ?? .shareImages
    }
  }
}

struct ShareCardOptions: Equatable, Sendable {
  var style: ShareCardStyle = .paper
  var font: ShareCardFont = .theme
  var alignment: ShareCardAlignment = .left
  var format: ShareCardFormat = .auto
  var textSize: Double = 0
  var showsDate = true
  var showsTime = false
  var showsLocation = false
  var showsCount = false
  var showsSignature = true
  var includesImages = true
  var showsNotes = false
  var showsDays = false
  var showsName = false
  var displayName = ""
  var visibleName: String { showsName ? String(displayName.replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\t", with: " ").trimmingCharacters(in: .whitespacesAndNewlines).prefix(40)) : "" }
  static func recommended(for document: ShareCardDocument) -> Self {
    var options = Self()
    options.showsNotes = document.isNote; options.showsDays = document.isNote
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
    showsName || showsNotes || showsDays ? 300 : showsSignature || showsDate || showsTime || showsCount || showsLocation ? 180 : 96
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
  var locationLabel: String? = nil
  var isLocalRecord = false
  var journeyStats: ServiceShareStats? = nil
  var languageCode: String = "en"
  var isNote: Bool { title == "Note" || title == "Derived transcript" }
  var copyText: String {
    blocks.map { block in block.author.map { $0 + "\n" + block.text } ?? block.text }.joined(separator: "\n\n")
  }
  var weChatQuote: String {
    blocks.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.map { block in
      let text = block.author.map { $0 + "\n" + block.text } ?? block.text
      return text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
        .map { "> " + $0 }.joined(separator: "\n")
    }.joined(separator: "\n\n")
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
    if options.showsLocation, let locationLabel { parts.append(locationLabel) }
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
      locationLabel: record.meta?.captureContext?.savedLocationLabel, isLocalRecord: record.version == 0)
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

extension ServiceShareStats {
  func journey(_ options: ShareCardOptions, timeZone: TimeZone = .current) -> String {
    guard total >= 0, total <= 9_007_199_254_740_991 else { return "" }
    let formatter = NumberFormatter(); formatter.locale = Locale(identifier: "en_US"); formatter.numberStyle = .decimal
    func number(_ value: Int) -> String { formatter.string(from: NSNumber(value: value)) ?? "\(value)" }
    var parts: [String] = []
    if options.showsNotes { parts.append("\(number(total)) \(total == 1 ? "NOTE" : "NOTES")") }
    if options.showsDays, total > 0, let first = firstCapturedAt.flatMap(RecordTimestamp.date),
      let end = RecordTimestamp.date(asOf), first <= end {
      var calendar = Calendar(identifier: .gregorian); calendar.timeZone = timeZone
      if let elapsed = calendar.dateComponents([.day], from: calendar.startOfDay(for: first), to: calendar.startOfDay(for: end)).day {
        let days = elapsed + 1
        parts.append("\(number(days)) \(days == 1 ? "DAY" : "DAYS")")
      }
    }
    return parts.joined(separator: " · ")
  }
}
