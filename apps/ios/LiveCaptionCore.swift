import Foundation

enum LiveCaptionError: Error { case unavailable, invalidResponse, backlog }

enum LiveCaptionWindow {
  /// A partial is a replacement for the current phrase. Only a final phrase
  /// advances the stable prefix (including the recognizer's own spacing).
  struct Dictation {
    private(set) var confirmed = ""
    private(set) var latest = ""
    mutating func update(_ words: String, final: Bool) -> String {
      latest = confirmed + words
      if final { confirmed = latest }
      return latest
    }
  }

  static func continued(prefix: String, stream: String) -> String {
    if prefix.isEmpty { return stream }
    if stream.isEmpty { return prefix }
    return prefix + "\n" + stream
  }
  static func preview(_ text: String) -> String {
    let tail = text.suffix(240)
    return (tail.startIndex == text.startIndex ? "" : "…") + tail
  }
}

/// One bounded queue between the audio tap and network task. Overflow disables
/// preview instead of blocking the microphone or keeping an unlimited backlog.
final class LivePCMQueue: @unchecked Sendable {
  static let packetBytes = 6400 // 200 ms, 16 kHz mono signed 16-bit PCM.
  private let lock = NSLock()
  private var bytes = Data()
  private let capacity: Int
  private var bytesBeforeSending: Int
  private var ended = false
  private var sealed = false
  private var overflow = false
  var isClosed: Bool { lock.withLock { ended } }
  var canFinish: Bool { lock.withLock { !ended && bytesBeforeSending == 0 } }
  var isDrained: Bool { lock.withLock { sealed && bytes.isEmpty } }
  var overflowed: Bool { lock.withLock { overflow } }
  var catchingUp: Bool { lock.withLock { capacity > 96000 && bytesBeforeSending == 0 && bytes.count >= Self.packetBytes * 2 } }
  init(initialDelaySeconds: Int = 0, capacitySeconds: Int = 3) {
    bytesBeforeSending = initialDelaySeconds * 32000
    capacity = max(1, min(12, capacitySeconds)) * 32000 + bytesBeforeSending
  }
  func append(_ data: Data) {
    lock.withLock {
      guard !ended, !sealed else { return }
      guard data.count % 2 == 0, bytes.count + data.count <= capacity else {
        overflow = true; ended = true; bytes.removeAll(); return
      }
      bytes.append(data)
      bytesBeforeSending = max(0, bytesBeforeSending - data.count)
    }
  }
  func take() -> Data? {
    lock.withLock {
      guard !ended, bytesBeforeSending == 0, bytes.count >= Self.packetBytes || (sealed && !bytes.isEmpty) else { return nil }
      let packet = Data(bytes.prefix(Self.packetBytes)); bytes.removeFirst(packet.count); return packet
    }
  }
  /// Local dictation may finish reading a short last packet. Never bypass the
  /// initial delay of a network queue or change the immediate cancel path.
  func finishInput() { lock.withLock { sealed = true } }
  func close() { lock.withLock { ended = true; bytes.removeAll() } }
}

struct LiveCaptionMessage: Decodable, Sendable {
  var type: String
  var final: Bool?
  var provider: String?
  var text: String?
  static func read(_ bytes: Data) throws -> Self {
    guard bytes.count <= 65536 else { throw LiveCaptionError.invalidResponse }
    let value = try JSONDecoder().decode(Self.self, from: bytes)
    guard ["ready", "caption", "error"].contains(value.type),
      value.type == "error" || value.provider == "doubao",
      value.type != "caption" || value.text != nil else { throw LiveCaptionError.invalidResponse }
    return value
  }
}

actor LiveCaptionSession {
  nonisolated let socket: URLSessionWebSocketTask
  nonisolated let buffer: LivePCMQueue
  private var ready = false
  private var sentFinish = false
  private var finalText: String?
  // The original is already closed locally. A missing terminal frame is a
  // recoverable stream failure, never permission to promote the last partial.
  func finishTranscript() async -> String? {
    if let finalText, !Task.isCancelled { return finalText }
    guard buffer.canFinish else { cancel(); return nil }
    buffer.finishInput()
    let deadline = ContinuousClock.now + .seconds(4)
    while finalText == nil && !buffer.isClosed && !Task.isCancelled && ContinuousClock.now < deadline {
      try? await Task.sleep(for: .milliseconds(25))
    }
    cancel()
    return Task.isCancelled ? nil : finalText
  }
  init(socket: URLSessionWebSocketTask, buffer: LivePCMQueue) { self.socket = socket; self.buffer = buffer }
  nonisolated func cancel() { buffer.close(); socket.cancel(with: .goingAway, reason: nil) }
  func run(onReady: (@Sendable () -> Void)? = nil, onCaption: @escaping @Sendable (String) async -> Void) async throws {
    socket.maximumMessageSize = 65536
    socket.resume()
    let sender = Task { try await sendAudio() }
    defer { sender.cancel(); cancel() }
    try await withTaskCancellationHandler {
      while !Task.isCancelled, !buffer.isClosed {
        let message = try await socket.receive()
        let bytes: Data
        switch message {
        case .data(let data): bytes = data
        case .string(let text): bytes = Data(text.utf8)
        @unknown default: throw LiveCaptionError.invalidResponse
        }
        let value = try LiveCaptionMessage.read(bytes)
        if value.type == "ready" { ready = true; onReady?() }
        else if value.type == "caption", ready, let text = value.text {
          if value.final == true {
            guard sentFinish, buffer.isDrained, !buffer.isClosed,
              !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw LiveCaptionError.invalidResponse }
            finalText = text
            await onCaption(text)
            return
          }
          await onCaption(text)
        }
        else { throw LiveCaptionError.unavailable }
      }
      if buffer.overflowed { throw LiveCaptionError.backlog }
    } onCancel: { self.cancel() }
  }
  private func sendAudio() async throws {
    defer { if !sentFinish { cancel() } }
    while !Task.isCancelled, !buffer.isClosed {
      if ready, let packet = buffer.take() { try await socket.send(.data(packet)) }
      if ready && buffer.isDrained && !buffer.isClosed {
        sentFinish = true
        do { try await socket.send(.string(#"{"type":"finish"}"#)) }
        catch { cancel(); throw error }
        return
      }
      try await Task.sleep(for: .milliseconds(buffer.catchingUp && ready ? 40 : 200))
    }
    if buffer.overflowed { throw LiveCaptionError.backlog }
  }
}

/// Only a foreground start with current workspace permission can choose Doubao.
/// An installed dictation model cannot identify the language of incoming speech.
enum RecordingCaptionSource: String {
  case doubao, device, off

  // System shortcuts can show a local preview by default while offline. That
  // fallback is distinct from a user's explicit on-device-only selection.
  func deviceOnly(explicitDevicePreference: Bool?) -> Bool {
    self == .device && explicitDevicePreference == true
  }

  static func initial(authorized: Bool, cloudPreference: Bool?, devicePreference: Bool?) -> Self {
    if authorized && cloudPreference != false { return .doubao }
    return devicePreference == true ? .device : .off
  }
}

/// Each stream sends the complete hypothesis for its own segment. Keep earlier
/// segments across pauses without appending every intermediate correction.
struct RecordingCaptionText {
  private(set) var words = ""
  private var prefix = ""
  private var active: UUID?

  mutating func begin() -> UUID {
    let id = UUID()
    prefix = words
    active = id
    return id
  }
  mutating func end() { active = nil }
  mutating func receive(_ text: String, from id: UUID) {
    guard id == active, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    words = LiveCaptionWindow.continued(prefix: prefix, stream: text)
  }
}
