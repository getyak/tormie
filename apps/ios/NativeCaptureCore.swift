import Foundation

extension Notification.Name {
  static let tormiePauseChatAudio = Notification.Name("tormie.pause-chat-audio")
}

/// Ownership changes with a tap, before asynchronous loading or seeking.
/// A late callback from a previous source cannot acquire the output.
@MainActor final class VoicePlaybackFocus {
  private var owner: UUID?
  private var stopOwner: (() -> Void)?
  func claim(_ id: UUID, stop: @escaping () -> Void) {
    guard owner != id else { return }
    let previous = stopOwner
    owner = id
    stopOwner = stop
    previous?()
  }
  func owns(_ id: UUID) -> Bool { owner == id }
  func release(_ id: UUID) {
    guard owner == id else { return }
    owner = nil
    stopOwner = nil
  }
}

struct VoiceGestureProgress: Equatable {
  var cancel = 0.0
  var lock = 0.0
}

/// The permission await is not a continuing touch. Releasing or rebinding
/// invalidates its authority even if the operating system later grants access.
struct VoiceStartAttempt {
  private var id: UUID?
  private var ownerKey: String?
  mutating func begin(ownerKey: String) -> UUID {
    let next = UUID(); id = next; self.ownerKey = ownerKey; return next
  }
  func accepts(_ candidate: UUID, ownerKey: String) -> Bool {
    id == candidate && self.ownerKey == ownerKey
  }
  mutating func invalidate() { id = nil; ownerKey = nil }
}

enum ChatComposerPrimary {
  case voice, send
  static func resolve(text: String, hasReference: Bool, hasMedia: Bool, canRecord: Bool) -> Self {
    !text.isEmpty || hasReference || hasMedia || !canRecord ? .send : .voice
  }
}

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
  func title(_ language: InterfaceLanguage) -> String {
    switch self {
    case .write: language.text(.iosCaptureShortcutWrite)
    case .voice: language.text(.iosCaptureShortcutVoice)
    case .add: language.text(.iosCaptureShortcutAdd)
    case .video: language.text(.iosCaptureShortcutVideo)
    case .conversation: language.text(.iosCaptureShortcutConversation)
    case .search: language.text(.iosCaptureShortcutSearch)
    }
  }
  var barLabel: String {
    switch self {
    case .write: "Write"
    case .voice: "Voice"
    case .add: "Attach"
    case .video: "Video"
    case .conversation: "Chat"
    case .search: "Search"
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
  enum Action { case none, start, finish, cancel, lock, shortcut }
  enum Activation { case touchDown, hold }
  private(set) var cancelArmed = false
  private(set) var progress = VoiceGestureProgress()
  private var beganAt: Double?
  private var started = false
  private var locked = false
  private var abandoned = false
  mutating func begin(active: Bool, at time: Double, activation: Activation = .touchDown) -> Action {
    reset()
    guard time.isFinite else { return .none }
    if active { return .finish }
    beganAt = time
    started = activation == .touchDown
    return started ? .start : .none
  }
  func isHeld(at time: Double) -> Bool {
    guard let beganAt, time.isFinite, !abandoned else { return false }
    return time - beganAt >= 0.28
  }
  mutating func recognizeHold(at time: Double) -> Action {
    guard !started, isHeld(at: time) else { return .none }
    started = true
    return .start
  }
  mutating func move(x: Double, y: Double) -> Action {
    guard beganAt != nil, !locked else { return .none }
    guard x.isFinite, y.isFinite else { cancelArmed = true; abandoned = true; return .none }
    guard started else {
      if abs(x) > 12 || abs(y) > 12 { abandoned = true }
      return .none
    }
    progress = VoiceGestureProgress(cancel: min(1, max(0, -x / 88)), lock: abs(y) > abs(x) ? min(1, max(0, -y / 72)) : 0)
    if cancelArmed { cancelArmed = x <= -64 }
    else { cancelArmed = x <= -88 }
    if !cancelArmed, y <= -72, abs(y) > abs(x) {
      locked = true
      return .lock
    }
    return .none
  }
  mutating func end(at time: Double) -> Action {
    guard let beganAt else { return .none }
    defer { reset() }
    guard started else { return abandoned ? .none : .shortcut }
    if locked { return .none }
    guard time.isFinite, time >= beganAt, !cancelArmed, !abandoned else { return .cancel }
    return time - beganAt >= 0.28 ? .finish : .lock
  }
  mutating func interrupt() -> Action {
    let shouldCancel = started && !locked
    reset()
    return shouldCancel ? .cancel : .none
  }
  private mutating func reset() {
    beganAt = nil; started = false; locked = false; abandoned = false; cancelArmed = false; progress = VoiceGestureProgress()
  }
}
