import Foundation

struct CaptureImportSession {
  private var active: UUID?
  mutating func begin() -> UUID { let id = UUID(); active = id; return id }
  mutating func cancel() { active = nil }
  func accepts(_ id: UUID) -> Bool { active == id }
}

enum CaptureShortcut: String, CaseIterable, Identifiable {
  case write, voice, add, video, conversation, search
  var id: String { rawValue }
  var title: String {
    switch self {
    case .write: "Write a record"
    case .voice: "Voice recording"
    case .add: "Add attachment"
    case .video: "Video diary"
    case .conversation: "Conversation"
    case .search: "Search records"
    }
  }
  var symbol: String {
    switch self {
    case .write: "keyboard"
    case .voice: "mic"
    case .add: "plus"
    case .video: "video"
    case .conversation: "bubble.left.and.bubble.right"
    case .search: "magnifyingglass"
    }
  }
}
enum CaptureShortcuts {
  static let key = "tormie.native.capture-shortcuts.v1"
  static let defaults: [CaptureShortcut] = [.write, .voice, .add]
  static func decode(_ raw: String) -> [CaptureShortcut] {
    let values = raw.split(separator: ",").compactMap { CaptureShortcut(rawValue: String($0)) }
    guard raw.split(separator: ",").count == 3, values.count == 3, Set(values).count == 3 else { return defaults }
    return values
  }
  static func encode(_ values: [CaptureShortcut]) -> String {
    decode(values.map(\.rawValue).joined(separator: ",")).map(\.rawValue).joined(separator: ",")
  }
  static func replacing(_ slot: Int, with next: CaptureShortcut, in values: [CaptureShortcut]) -> [CaptureShortcut] {
    var result = decode(encode(values))
    guard result.indices.contains(slot) else { return result }
    if let previous = result.firstIndex(of: next) { result[previous] = result[slot] }
    result[slot] = next
    return result
  }
}

/// Aspect-fit geometry; a portrait may use less width rather than lose its edges.
struct MediaDisplaySize: Equatable {
  let width: Double
  let height: Double
  static func fit(pixelWidth: Double, pixelHeight: Double, availableWidth: Double, maximumHeight: Double) -> Self {
    let width = availableWidth.isFinite && availableWidth > 0 ? availableWidth : 240
    let height = maximumHeight.isFinite && maximumHeight > 0 ? maximumHeight : 240
    guard pixelWidth.isFinite, pixelHeight.isFinite, pixelWidth > 0, pixelHeight > 0 else {
      return Self(width: width, height: min(height, width * 0.75))
    }
    let ratio = pixelWidth / pixelHeight
    guard ratio.isFinite, ratio > 0 else { return Self(width: width, height: min(height, width * 0.75)) }
    let fittedWidth = min(width, height * ratio)
    return Self(width: fittedWidth, height: min(height, fittedWidth / ratio))
  }
}

struct VoicePressIntent {
  enum Action { case none, start, finish, cancel }
  private(set) var cancelArmed = false
  private var beganAt: Double?
  mutating func begin(active: Bool, at time: Double) -> Action {
    beganAt = nil; cancelArmed = false
    guard time.isFinite else { return .none }
    if active { return .cancel }
    beganAt = time
    return .start
  }
  func isHeld(at time: Double) -> Bool {
    guard let beganAt, time.isFinite else { return false }
    return time - beganAt >= 0.28
  }
  mutating func move(x: Double, y: Double) {
    guard beganAt != nil else { return }
    guard x.isFinite, y.isFinite else { cancelArmed = true; return }
    // A deliberate return, rather than finger tremor at the threshold, changes
    // the outcome and its haptic cue back to keeping the original.
    if cancelArmed { cancelArmed = y <= -32 || abs(x) >= 84 }
    else { cancelArmed = y <= -48 || abs(x) > 100 }
  }
  mutating func end(at time: Double) -> Action {
    guard let beganAt else { return .none }
    defer { self.beganAt = nil; cancelArmed = false }
    guard time.isFinite, time >= beganAt, !cancelArmed else { return .cancel }
    return time - beganAt >= 0.28 ? .finish : .none
  }
  mutating func interrupt() -> Action {
    let active = beganAt != nil
    beganAt = nil; cancelArmed = false
    return active ? .cancel : .none
  }
}
