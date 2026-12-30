import AVFoundation
import SwiftUI
import UIKit

@MainActor private final class CallAudio {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private var input: LiveCallInput?
  private var attached = false
  private var active = false
  private let microphoneLease = UUID()
  private var pending = 0
  private var generation = 0
  private var previousHaptics = false

  var hasSignal: Bool { input?.hasSignal == true && receiving }
  var playbackDrained: Bool { pending == 0 }
  var receiving: Bool { engine.isRunning && input?.receiving == true }

  private func installInput() throws {
    let mic = engine.inputNode
    let format = mic.outputFormat(forBus: 0)
    guard let source = LiveCallInput(format) else { throw LiveCaptionError.unavailable }
    if attached { mic.removeTap(onBus: 0) }
    input = source
    mic.installTap(onBus: 0, bufferSize: 960, format: format) { buffer, _ in source.capture(buffer) }
    attached = true
  }

  func start() async throws {
    guard CaptureMicrophoneGate.acquire(microphoneLease) else { throw LiveCaptionError.unavailable }
    defer { if !active { CaptureMicrophoneGate.release(microphoneLease) } }
    NotificationCenter.default.post(name: .tormiePauseChatAudio, object: nil)
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
    try session.setActive(true)
    previousHaptics = session.allowHapticsAndSystemSoundsDuringRecording
    try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
    active = true
    #if !targetEnvironment(simulator)
    try engine.inputNode.setVoiceProcessingEnabled(true)
    engine.inputNode.isVoiceProcessingAGCEnabled = true
    #endif
    guard let playback = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1),
          engine.outputNode.outputFormat(forBus: 0).channelCount > 0 else { throw LiveCaptionError.unavailable }
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playback)
    try await startInput()
  }

  func restartInput() async throws {
    guard active, attached else { throw LiveCaptionError.unavailable }
    input?.setEnabled(false)
    generation += 1
    player.stop()
    pending = 0
    engine.stop()
    try await startInput()
  }

  private func startInput() async throws {
    try installInput()
    engine.prepare()
    try engine.start()
    // Voice processing can reconfigure the built-in mic immediately after
    // start() succeeds. Verify a live tap before opening the provider socket.
    // The input stays disabled and discards samples until the ready event.
    var restarts = 0
    for _ in 0..<20 {
      try await Task.sleep(for: .milliseconds(80))
      try Task.checkCancellation()
      guard active else { throw LiveCaptionError.unavailable }
      if !engine.isRunning {
        guard restarts < 2 else { throw LiveCaptionError.unavailable }
        restarts += 1
        try installInput()
        engine.prepare()
        try engine.start()
      } else if receiving {
        player.play()
        return
      }
    }
    throw LiveCaptionError.unavailable
  }
  func enable(_ value: Bool) { input?.setEnabled(value) }
  func next() throws -> Data? { try input?.read() }

  func connected() {
    // Local UI cue. It never enters the network send queue.
    let frames = 4080
    var pcm = Data(count: frames * 2)
    pcm.withUnsafeMutableBytes { bytes in
      for i in 0..<frames {
        let t = Double(i) / 24000
        let envelope = sin(.pi * Double(i) / Double(frames))
        let phase = 2 * Double.pi * (560 * t + 1110 * t * t)
        let sample = Int16(5100 * envelope * envelope * sin(phase))
        bytes.storeBytes(of: sample, toByteOffset: i * 2, as: Int16.self)
      }
    }
    _ = try? play(pcm)
    UINotificationFeedbackGenerator().notificationOccurred(.success)
  }

  func duck(_ active: Bool) {
    player.volume = active ? 0.08 : 1
  }

  func interrupt() {
    guard active, attached, engine.isRunning else { return }
    generation += 1
    player.stop()
    pending = 0
    player.play()
  }
  func play(_ pcm: Data) throws -> Float {
    guard engine.isRunning, !pcm.isEmpty, pcm.count <= 9600, pcm.count.isMultiple(of: 2),
          let buffer = AVAudioPCMBuffer(pcmFormat: player.outputFormat(forBus: 0),
            frameCapacity: AVAudioFrameCount(pcm.count/2)), let destination = buffer.floatChannelData?[0]
    else { throw LiveCaptionError.unavailable }
    let frames = pcm.count/2
    buffer.frameLength = AVAudioFrameCount(frames)
    var peak: Float = 0
    pcm.withUnsafeBytes { raw in
      for i in 0..<frames {
        let value = Float(raw.loadUnaligned(fromByteOffset: i*2, as: Int16.self))/32768
        destination[i] = value; peak = max(peak, abs(value))
      }
    }
    // Reset stale playback after a network stall. Never queue seconds of old speech.
    if pending + frames > 12000 {
      interrupt()
    }
    if !player.isPlaying { player.play() }
    let token = generation
    pending += frames
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      Task { @MainActor in
        guard let self, token == self.generation else { return }
        self.pending -= frames
      }
    }
    return peak
  }
  func stop() {
    guard active else { return }
    active = false
    input?.setEnabled(false)
    if attached { engine.inputNode.removeTap(onBus: 0); player.stop(); attached = false }
    generation += 1
    engine.stop()
    input = nil
    try? AVAudioSession.sharedInstance().setAllowHapticsAndSystemSoundsDuringRecording(previousHaptics)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    CaptureMicrophoneGate.release(microphoneLease)
  }
}

// Measures the same 40 ms PCM blocks that go to the relay. No audio or text is
// retained here. Local activity and a provider transcription are distinct.
struct CallSignal {
  enum State: Equatable { case connected, listening, input, waiting, quiet, unrecognized, delayed }
  private(set) var level: Float = 0
  private(set) var lastInput: TimeInterval = -.infinity
  private var lastReply: TimeInterval = -.infinity
  private var lastCaption: TimeInterval = -.infinity
  private var activityStart: TimeInterval?
  private var start: TimeInterval = 0
  private var attack = 0
  private var floor: Float = 0.0009
  var ducking = CallPlaybackDucking()
  private(set) var lowerPlayback = false

  mutating func reset(at now: TimeInterval) {
    self = CallSignal()
    start = now
  }

  mutating func process(_ pcm: Data, playing: Bool, at now: TimeInterval) {
    guard pcm.count >= 2, pcm.count.isMultiple(of: 2) else { return }
    var power: Float = 0
    pcm.withUnsafeBytes { bytes in
      for i in stride(from: 0, to: bytes.count, by: 2) {
        let value = Float(bytes.loadUnaligned(fromByteOffset: i, as: Int16.self)) / 32768
        power += value * value
      }
    }
    let rms = sqrt(power / Float(pcm.count / 2))
    let threshold = max(0.0012, min(0.012, floor * 2.6))
    lowerPlayback = ducking.update(rms: rms, threshold: threshold, playing: playing, at: now)
    if rms < threshold {
      floor += (rms - floor) * (rms < floor ? 0.22 : 0.025)
    }
    level = max(level * 0.68, min(1, sqrt(max(0, rms - floor * 0.65) * 16)))
    attack = rms >= threshold ? min(3, attack + 1) : 0
    if attack >= 2 {
      if activityStart == nil { activityStart = now }
      lastInput = now
    }
  }

  mutating func caption(at now: TimeInterval) { lastCaption = now }
  mutating func replied(at now: TimeInterval) {
    lastReply = now
    activityStart = nil
  }

  func state(at now: TimeInterval) -> State {
    let end = max(lastInput, lastCaption)
    // A noisy room can keep the energy detector high indefinitely. Only
    // provider progress can postpone the stalled-recognition hint.
    if let activityStart, now - max(activityStart, lastCaption) >= 7 {
      return lastCaption > lastReply ? .delayed : .unrecognized
    }
    if lastInput > lastReply && now - lastInput < 0.46 { return .input }
    if end > lastReply {
      if now - end > 5 {
        return lastCaption > lastReply ? .delayed : .unrecognized
      }
      return .waiting
    }
    if !end.isFinite && !lastReply.isFinite && now - start < 1.35 { return .connected }
    if now - max(start, lastReply) >= 5 { return .quiet }
    return .listening
  }
}


private struct CallLine: Identifiable {
  var id: Int
  var mine: Bool
  var text: String
}

@MainActor @Observable private final class CallModel {
  enum Phase { case setup, permission, checkingMic, testingMic, connecting, active, ending, result }
  var phase: Phase = .setup
  var keep = false
  var recent = false
  var slow = false
  var muted = false
  var captions = true
  var changingMute = false
  var useSeed = false
  var tools = false
  var toolStatus: InterfaceMessage?
  var voice = "marin"
  var lines: [CallLine] = []
  var marks = Set<Int>()
  var review = ""
  var saved = false
  var spoke = false
  private var lowered = false
  private func lowerPlayback(_ value: Bool) {
    guard lowered != value else { return }
    lowered = value
    audio?.duck(value)
  }
  var inputState = CallSignal.State.connected
  var meter = [Float](repeating: 0, count: 23)
  var restarting = false
  var route = ""
  var volumeOff = false
  @ObservationIgnored private var signal = CallSignal()
  @ObservationIgnored private var nextMeter: TimeInterval = 0
  @ObservationIgnored private var lastDeviceCheck: TimeInterval = -.infinity
  var inputLevel: Float { meter.last ?? 0 }
  var canRestart: Bool {
    phase == .active && toolStatus != .callToolRunning && !spoke && !muted && !changingMute && !restarting &&
      (inputState == .quiet || inputState == .unrecognized)
  }

  private func resetSignal() {
    lowerPlayback(false)
    signal.reset(at: ProcessInfo.processInfo.systemUptime)
    inputState = .connected
    meter = [Float](repeating: 0, count: 23)
    nextMeter = 0
  }

  private func updateSignal(at now: TimeInterval) {
    if now - lastDeviceCheck >= 0.75 {
      let session = AVAudioSession.sharedInstance()
      let ports = session.currentRoute
      let devices = [ports.inputs.first?.portName, ports.outputs.first?.portName].compactMap { $0 }
      route = devices.first == devices.last ? (devices.first ?? "") : devices.joined(separator: " · ")
      volumeOff = session.outputVolume < 0.01
      lastDeviceCheck = now
    }
    guard now >= nextMeter, !muted, !restarting else { return }
    nextMeter = now + 0.075
    let next = signal.state(at: now)
    if inputState != next { inputState = next }
    meter.removeFirst()
    meter.append(signal.level)
  }
  var copied = false
  var seconds = 0
  var maximum = 600
  var outcome = InterfaceMessage.callEnded
  var showResultDetail = false
  var level: Float = 0
  var usingAudio: Bool { audio != nil && phase != .ending && phase != .result }
  var lastMine: Int? { lines.last(where: { $0.mine })?.id }
  var title: InterfaceMessage {
    switch phase {
    case .setup: .callIntro
    case .permission: .callPermission
    case .checkingMic: .callMicCheck
    case .testingMic: .callMicTest
    case .connecting: .callConnecting
    case .active:
      if restarting { .callRetrying }
      else if lowered || (!muted && inputState == .input && !spoke) { .callInput }
      else if spoke { .callSpeaking }
      else if muted { .callMuted }
      else if toolStatus == .callToolRunning { .callToolRunning }
      else {
        switch inputState {
        case .connected: .callConnected
        case .input: .callInput
        case .waiting: .callWaiting
        case .quiet: .callQuiet
        case .unrecognized: .callUnrecognized
        case .delayed: .callDelayed
        case .listening: .callListening
        }
      }
    case .ending: .callEnding
    case .result: outcome
    }
  }

  @ObservationIgnored private var audio: CallAudio?
  @ObservationIgnored private var socket: URLSessionWebSocketTask?
  @ObservationIgnored private var task: Task<Void, Never>?
  @ObservationIgnored private var sender: Task<Void, Never>?
  @ObservationIgnored private var deadline: Task<Void, Never>?
  @ObservationIgnored private var controls: [String] = []
  @ObservationIgnored private var lastSpeech = -Double.infinity
  @ObservationIgnored private var heard = 0.0
  @ObservationIgnored private var began = 0.0
  @ObservationIgnored private var current: () -> Bool = { false }

  func start(_ store: WorkspaceStore, conversation: String) {
    guard phase == .setup, let owner = store.identity, let client = store.client,
          conversation == store.voiceCallConversation else { return }
    let seed = useSeed
    let delegate = seed && tools
    let selected = seed ? "doubao-seeduplex-3.0" : "gpt-live-1.2"
    let presentation = store.conversationPresentationKey
    current = { [weak store] in
      store?.identity == owner && store?.conversationPresentationKey == presentation &&
        store?.voiceCallConversation == conversation &&
        (seed ? store?.config?.capabilities.liveSeeduplex : store?.config?.capabilities.liveCalls) == true
    }
    phase = .permission
    task = Task {
      do {
        async let privacyRequest = client.processingPrivacy()
        await store.refreshCallAvailability()
        guard current(), !Task.isCancelled else { return }
        if delegate && store.config?.capabilities.liveSeeduplexTools != true { return finish(.callCheckFailed) }
        guard store.callAccess == .confirmed else { return finish(.callCheckFailed) }
        let privacy = try await privacyRequest
        guard current(), !Task.isCancelled else { return }
        guard privacy.aiProcessing, privacy.voiceTranscription else { return finish(.callConsent) }
        let permitted = await AVAudioApplication.requestRecordPermission()
        guard current(), !Task.isCancelled else { return }
        guard permitted else { return finish(.callMic) }
        phase = .checkingMic
        guard !AVAudioApplication.shared.isInputMuted else { return finish(.callInputMuted) }
        let graph = CallAudio()
        audio = graph
        try await graph.start()
        for tick in 0..<60 {
          guard !Task.isCancelled, current(), audio === graph else { graph.stop(); return }
          if graph.hasSignal { break }
          guard !AVAudioApplication.shared.isInputMuted else { return finish(.callInputMuted) }
          if tick == 8 {
            // Give a reconfigured device one fresh capture graph before asking
            // for a local sound check. No server or provider socket exists yet.
            try await graph.restartInput()
            phase = .testingMic
          }
          try await Task.sleep(for: .milliseconds(100))
        }
        guard !Task.isCancelled, current(), audio === graph else { graph.stop(); return }
        guard !AVAudioApplication.shared.isInputMuted else { return finish(.callInputMuted) }
        guard graph.hasSignal else { return finish(.callNoMicSignal) }
        phase = .connecting
        let ws = try client.voiceCallSocket(owner: owner)
        socket = ws; ws.maximumMessageSize = 65536
        ws.resume()
        limit(19)
        var frame: [String: Any] = ["type":"start","conversation_id":conversation,
          "disclosure":seed ? "volcengine-seeduplex-v1" : "openai-live-v1",
          "voice":seed ? "vv" : voice,"keep":keep,"recent":!seed && recent,"patience":slow ? "low" : "medium"]
        if seed { frame["model"] = selected }
        if delegate {
          frame["disclosure"] = "volcengine-seeduplex-tools-v1"
          frame["time_zone"] = TimeZone.current.identifier
        }
        let payload = try JSONSerialization.data(withJSONObject: frame)
        try await ws.send(.string(String(decoding: payload, as: UTF8.self)))
        while current(), !Task.isCancelled {
          let message = try await ws.receive()
          guard current(), !Task.isCancelled, ws === socket else { return }
          heard = ProcessInfo.processInfo.systemUptime
          switch message {
          case .data(let data):
            // Do not feed a stopped player during the short mic restart.
            // Leave any following packets in the WebSocket's receive queue.
            while restarting && phase == .active && current() {
              try await Task.sleep(for: .milliseconds(20))
            }
            guard !Task.isCancelled, current(), ws === socket else { return }
            if phase == .active {
              let peak = try graph.play(data)
              let now = ProcessInfo.processInfo.systemUptime
              if peak > 0.021 {
                lastSpeech = now
                signal.replied(at: now)
              }
              spoke = now - lastSpeech < 0.35
              level = min(1, sqrt(peak*3))
            }
          case .string(let string):
            guard let value = try JSONSerialization.jsonObject(with: Data(string.utf8)) as? [String: Any] else {
              throw LiveCaptionError.invalidResponse
            }
            switch value["type"] as? String {
            case "ready":
              guard phase == .connecting, value["model"] as? String == selected,
                    value["sample_rate"] as? Int == 24000, let duration = value["max_seconds"] as? Int,
                    (1...600).contains(duration) else { throw LiveCaptionError.invalidResponse }
              guard !AVAudioApplication.shared.isInputMuted else { return finish(.callInputMuted) }
              guard graph.receiving else { return finish(.callMic) }
              guard graph.hasSignal else { return finish(.callNoMicSignal) }
              phase = .active; maximum = duration; began = ProcessInfo.processInfo.systemUptime
              resetSignal()
              graph.connected()
              graph.enable(true)
              limit(duration + 5)
              sender = Task { await self.sendAudio(ws, graph) }
            case "interrupt":
              if phase == .active && !restarting {
                graph.interrupt()
                signal.ducking = CallPlaybackDucking()
                lowerPlayback(false)
                spoke = false; lastSpeech = 0; level = 0
              }
            case "muted":
              guard let value = value["value"] as? Bool, changingMute else { throw LiveCaptionError.invalidResponse }
              muted = value
              resetSignal()
              graph.enable(!muted)
              changingMute = false
            case "tool":
              guard delegate, phase == .active else { continue }
              switch value["status"] as? String {
              case "running": toolStatus = .callToolRunning
              case "complete": toolStatus = .callToolDone
              case "pending": toolStatus = .callToolPending
              case "review": toolStatus = .callToolReview
              default: toolStatus = .callToolFailed
              }
              if toolStatus != .callToolRunning {
                signal.replied(at: ProcessInfo.processInfo.systemUptime)
                Task { await store.synchronize(waitForWrites: false) }
              }
            case "caption":
              if let id = value["id"] as? Int, let speaker = value["speaker"] as? String,
                 let text = value["text"] as? String, !text.isEmpty {
                let line = CallLine(id: id, mine: speaker == "user", text: text)
                if line.mine { signal.caption(at: ProcessInfo.processInfo.systemUptime) }
                if let index = lines.firstIndex(where: { $0.id == id }) { lines[index] = line }
                else { lines.append(line) }
              }
            case "ended":
              seconds = value["seconds"] as? Int ?? seconds
              saved = value["message_id"] != nil
              switch value["reason"] as? String {
              case "ended": finish(.callEnded)
              case "call_limit": finish(.callLimit)
              case "call_revoked", "ai_consent_required", "voice_consent_required": finish(.callConsent)
              case "call_busy": finish(.callBusy)
              case "call_model_access": finish(.callModelAccess)
              case "call_model_quota": finish(.callModelQuota)
              case "call_unavailable": finish(.callUnavailable)
              case "call_context": finish(.callContext)
              case "call_unsaved": finish(.callUnsaved)
              default: finish(.callLost)
              }
              if saved || toolStatus != nil, current() { Task { await store.synchronize(waitForWrites: false) } }
              return
            default: break
            }
          @unknown default: throw LiveCaptionError.invalidResponse
          }
        }
      } catch {
        if !Task.isCancelled {
          let preparing = phase == .permission || phase == .checkingMic || phase == .testingMic
          finish(preparing ? .callMic : .callLost)
        }
      }
    }
  }
  private func sendAudio(_ ws: URLSessionWebSocketTask, _ graph: CallAudio) async {
    do {
      while !Task.isCancelled, current(), phase == .active, ws === socket {
        let now = ProcessInfo.processInfo.systemUptime
        seconds = Int(now - began)
        // Some providers finish on a voiced frame with no trailing silence.
        if (spoke || level > 0), graph.playbackDrained, now - lastSpeech >= 0.35 {
          spoke = false
          level = 0
        }
        if restarting {
          do { try await graph.restartInput() }
          catch {
            if !Task.isCancelled, phase == .active { finish(.callMic) }
            return
          }
          guard !Task.isCancelled, current(), phase == .active, socket === ws else { return }
          resetSignal()
          graph.enable(!muted)
          restarting = false
          continue
        }
        updateSignal(at: now)
        if !controls.isEmpty { try await ws.send(.string(controls.removeFirst())) }
        else {
          guard graph.receiving else { return finish(.callMic) }
          let next: Data?
          do { next = muted ? nil : try graph.next() }
          catch { return finish(.callMic) }
          if let next {
            signal.process(next, playing: useSeed && (spoke || !graph.playbackDrained), at: now)
            lowerPlayback(signal.lowerPlayback)
            try await ws.send(.data(next))
          }
          else { try await Task.sleep(for: .milliseconds(12)) }
        }
      }
    } catch {
      if !Task.isCancelled { finish(.callLost) }
    }
  }
  func toggleMute() {
    guard phase == .active, !changingMute, !restarting else { return }
    changingMute = true
    let value = !muted
    if value { muted = true; audio?.enable(false); resetSignal() }
    controls.append(value ? #"{"type":"mute","value":true}"# : #"{"type":"mute","value":false}"#)
  }
  func end() {
    guard phase == .active, let socket else { return }
    phase = .ending
    audio?.stop()
    // The phase change stops the capture loop. Cancelling an in-flight send
    // could tear down the socket before the server acknowledges the last turn.
    let pending = sender
    limit(6)
    Task {
      await pending?.value
      guard phase == .ending, socket === self.socket, current() else { return }
      do { try await socket.send(.string(#"{"type":"end"}"#)) }
      catch { if phase == .ending { finish(keep ? .callUnsaved : .callLost) } }
    }
  }
  private func limit(_ seconds: Int) {
    deadline?.cancel()
    deadline = Task {
      for _ in 0..<seconds {
        try? await Task.sleep(for: .seconds(1))
        if Task.isCancelled { return }
        if phase == .active && ProcessInfo.processInfo.systemUptime - heard > 15 { break }
      }
      if !Task.isCancelled { finish(phase == .ending && keep ? .callUnsaved : .callLost) }
    }
  }
  func cancel() {
    task?.cancel(); task = nil
    sender?.cancel(); sender = nil
    deadline?.cancel(); deadline = nil
    audio?.stop(); audio = nil
    socket?.cancel(with: .normalClosure, reason: nil); socket = nil
  }
  func finish(_ reason: InterfaceMessage) {
    guard phase != .result else { return }
    let missingReceipt = keep && began > 0 && !saved && (reason == .callLost || reason == .callUnavailable)
    showResultDetail = began > 0 && reason != .callUnsaved && !missingReceipt
    review = lines.filter { marks.contains($0.id) }.map(\.text).joined(separator: "\n")
    phase = .result
    outcome = missingReceipt ? .callUnsaved : reason
    cancel()
  }
}

// Scoped to the signed-in workspace. Consent for context and retention is never persisted.
struct VoiceCallPreferences {
  static let voices = ["marin", "bailin", "tanyang", "gleam"]
  let prefix: String
  let hasSeed: Bool
  let hasLive: Bool

  init(owner: WorkspaceIdentity, config: ServiceConfig?) {
    prefix = "tormie.voice.calls." + owner.storageKey + "."
    hasSeed = config?.capabilities.liveSeeduplex == true
    hasLive = config?.capabilities.liveCalls == true
  }

  var seed: Bool {
    hasSeed && (!hasLive || UserDefaults.standard.string(forKey: prefix + "model") != "openai")
  }
  var voice: String {
    let stored = UserDefaults.standard.string(forKey: prefix + "voice") ?? ""
    return Self.voices.contains(stored) ? stored : "marin"
  }
  var tools: Bool { UserDefaults.standard.bool(forKey: prefix + "tools") }
  var slow: Bool {
    UserDefaults.standard.object(forKey: prefix + "slow") as? Bool ?? false
  }
}

struct VoiceCallAccess: View {
  let store: WorkspaceStore
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    if store.callAccess == .checking || store.callAccess == .pending {
      ProgressView(language.text(.callChecking))
    } else {
      Text(language.text(store.callAccess == .confirmed && !store.hasCallModels
        ? .callNotEnabled : .callCheckFailed))
      if let email = store.session?.user.email {
        Text(email).font(.footnote).foregroundStyle(.secondary).privacySensitive()
      }
      Button(language.text(.callRetry)) {
        Task { await store.refreshCallAvailability() }
      }.accessibilityIdentifier("call-access-retry")
    }
  }
}

struct VoiceCallEntry: View {
  let store: WorkspaceStore
  let switchToTormie: () -> Void
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @State private var entered = false

  var body: some View {
    Group {
      if let conversation = store.voiceCallConversation, entered || store.callAccess == .confirmed {
        LiveVoiceCall(store: store, conversation: conversation).onAppear { entered = true }
      } else if entered {
        Color.clear.onAppear { dismiss() }
      } else {
        NavigationStack {
          Form {
            if store.callAccess == .confirmed, store.hasCallModels, store.selectedConversationAgentID != "tormie" {
              Section {
                Text(language.text(.callNeedsTormie))
                Button(language.text(.callSwitchTormie), action: switchToTormie)
                  .accessibilityIdentifier("call-switch-tormie")
              }
            } else {
              Section { VoiceCallAccess(store: store) }
            }
          }
          .navigationTitle(language.text(.callTitle))
          .navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              Button(language.text(.callCancel)) { dismiss() }
            }
          }
        }.tint(settingsTint)
      }
    }
    .task {
      if store.voiceCallConversation == nil || store.callAccess != .confirmed {
        await store.refreshCallAvailability()
      }
    }
    .onChange(of: store.connectionOwnerEpoch) { _, _ in dismiss() }
  }
}

struct VoiceCallSettings: View {
  let store: WorkspaceStore
  let owner: WorkspaceIdentity
  @Environment(\.interfaceLanguage) private var language
  @AppStorage private var provider: String
  @AppStorage private var voice: String
  @AppStorage private var slow: Bool
  @AppStorage private var tools: Bool

  init(store: WorkspaceStore, owner: WorkspaceIdentity) {
    self.store = store
    self.owner = owner
    let prefs = VoiceCallPreferences(owner: owner, config: store.config)
    _provider = AppStorage(wrappedValue: prefs.seed ? "seed" : "openai", prefs.prefix + "model")
    _voice = AppStorage(wrappedValue: prefs.voice, prefs.prefix + "voice")
    _tools = AppStorage(wrappedValue: prefs.tools, prefs.prefix + "tools")
    _slow = AppStorage(wrappedValue: prefs.slow, prefs.prefix + "slow")
  }

  var body: some View {
    let prefs = VoiceCallPreferences(owner: owner, config: store.config)
    let seed = prefs.hasSeed && (!prefs.hasLive || provider != "openai")
    let name = seed ? language.text(.callSeed) : "GPT-Live 1.2"
    Section {
      if prefs.hasSeed && prefs.hasLive {
        SettingsChoice(title: language.text(.callModel), value: name, selection: $provider) {
          Text(language.text(.callSeed)).tag("seed")
          Text("GPT-Live 1.2").tag("openai")
        }.accessibilityIdentifier("live-call-model")
      } else {
        LabeledContent(language.text(.callModel), value: name)
      }
      if seed {
        LabeledContent(language.text(.callVoice), value: language.text(.callDefaultVoice))
        if store.config?.capabilities.liveSeeduplexTools == true {
          Toggle(language.text(.callTools), isOn: $tools).accessibilityIdentifier("voice-call-tools")
          Text(language.text(.callToolsHint)).font(.footnote).foregroundStyle(.secondary)
        }
      } else {
        SettingsChoice(title: language.text(.callVoice), value: (VoiceCallPreferences.voices.contains(voice) ? voice : "marin").capitalized, selection: $voice) {
          ForEach(VoiceCallPreferences.voices, id: \.self) { Text($0.capitalized).tag($0) }
        }.accessibilityIdentifier("live-call-voice")
      }
      Toggle(language.text(.callLow), isOn: $slow)
        .accessibilityIdentifier("live-call-patience")
    } header: {
      Text(language.text(.callDefaults))
    } footer: {
      Text(language.text(.callDefaultsNote))
    }
  }
}

struct LiveVoiceCall: View {
  let store: WorkspaceStore
  let conversation: String
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scene
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var model = CallModel()
  @State private var editingPreferences = false

  private func applyPreferences() {
    guard model.phase == .setup, let owner = store.identity else { return }
    let prefs = VoiceCallPreferences(owner: owner, config: store.config)
    if prefs.seed != model.useSeed {
      model.keep = false
      model.recent = false
    }
    model.useSeed = prefs.seed
    model.voice = prefs.voice
    model.slow = prefs.slow
    model.tools = prefs.seed && store.config?.capabilities.liveSeeduplexTools == true && prefs.tools
  }

  private var timerText: String {
    let left = max(0, model.maximum - model.seconds)
    let remaining = model.phase == .active && left <= 30
    let time = remaining ? left : model.seconds
    return (remaining ? language.text(.callRemaining) + " " : "") + String(format: "%d:%02d", time/60, time%60)
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 20) {
          TormieCompanion(state: model.phase == .active ? .listening : .idle, size: 104)
            .padding(22)
            .background(liveGreen.opacity(0.09), in: Circle())
            .background {
              if model.phase == .active && !model.muted {
                Circle().stroke(liveGreen.opacity(0.23), lineWidth: 2)
                  .scaleEffect(reduceMotion ? 1 : 1.02 + CGFloat(energy) * 0.19)
              }
            }
            .scaleEffect(reduceMotion || model.phase != .active ? 1 : 1 + CGFloat(energy) * 0.065)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: energy)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.28), value: model.phase == .active)
          VStack(spacing: 6) {
            Text(language.text(model.title)).font(.title2.weight(.semibold))
              .multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
            if model.phase == .setup { Text(language.text(.callHint)).foregroundStyle(.secondary) }
            if model.phase == .testingMic {
              Text(language.text(.callMicTestHint)).font(.footnote).foregroundStyle(.secondary)
            }
            if model.phase == .active || model.showResultDetail {
              Text(timerText).monospacedDigit().foregroundStyle(.secondary)
            }
            if model.phase == .active && model.muted && model.spoke {
              Text(language.text(.callMuted)).foregroundStyle(.secondary)
            }
          }
          switch model.phase {
          case .setup: setup
          case .active:
            feedback
            transcript
          case .result: result
          default: ProgressView()
          }
        }.padding(20)
      }
      .background(conversationCanvas)
      .navigationTitle(language.text(.callTitle))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if model.phase != .active && model.phase != .ending {
          ToolbarItem(placement: .cancellationAction) {
            Button(language.text(model.phase == .result ? .callDone : .callCancel)) {
              model.cancel(); dismiss()
            }
          }
        }
      }
      .safeAreaInset(edge: .bottom) {
        if model.phase == .active { controls }
      }
    }
    .interactiveDismissDisabled(model.phase == .active || model.phase == .ending)
    .onAppear { applyPreferences() }
    .sheet(isPresented: $editingPreferences, onDismiss: applyPreferences) {
      if let owner = store.identity {
        NavigationStack {
          Form { VoiceCallSettings(store: store, owner: owner) }
            .navigationTitle(language.text(.callDefaults))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .confirmationAction) {
                Button(language.text(.callDone)) { editingPreferences = false }
              }
            }
        }.tint(settingsTint)
      }
    }
    .onChange(of: store.config?.capabilities.liveCalls) { _, _ in model.cancel(); dismiss() }
    .onChange(of: store.config?.capabilities.liveSeeduplex) { _, _ in model.cancel(); dismiss() }
    .onDisappear { model.cancel() }
    .onChange(of: store.voiceCallConversation) { _, id in
      if id != conversation { model.cancel(); dismiss() }
    }
    .onChange(of: store.identity) { _, _ in model.cancel(); dismiss() }
    .onChange(of: store.conversationPresentationKey) { _, _ in model.cancel(); dismiss() }
    .onChange(of: scene) { _, phase in
      if phase == .background { model.cancel(); dismiss() }
    }
    .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
      if model.usingAudio { model.finish(.callMic) }
    }
    .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { note in
      if let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
         reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue,
         model.usingAudio { model.finish(.callMic) }
    }
  }

  private var setup: some View {
    @Bindable var call = model
    return VStack(spacing: 14) {
      Divider()
      Button { editingPreferences = true } label: {
        HStack(spacing: 10) {
          Image(systemName: "waveform")
          Text(call.useSeed ? language.text(.callSeed) : "GPT-Live 1.2 · " + call.voice.capitalized)
            .multilineTextAlignment(.leading)
          Spacer()
          Image(systemName: "slider.horizontal.3")
        }.frame(minHeight: 44).contentShape(Rectangle())
      }.accessibilityIdentifier("live-call-preferences")
        .accessibilityHint(language.text(.callSeedOptions))
      Divider()
      if call.useSeed && store.config?.capabilities.liveSeeduplexTools == true {
        Toggle(language.text(.callTools), isOn: $call.tools)
          .accessibilityIdentifier("live-call-tools")
      }
      if !call.useSeed { Toggle(language.text(.callRecent), isOn: $call.recent) }
      Toggle(language.text(.callKeep), isOn: $call.keep)
      Text(language.text(call.useSeed ? (call.tools ? .callToolsPrivacy : .callSeedPrivacy) : .callPrivacy)).font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
      Button { call.start(store, conversation: conversation) } label: {
        Label(language.text(call.useSeed && call.tools ? .callToolsStart : .callStart), systemImage: "phone.fill")
          .foregroundStyle(conversationCanvas)
          .font(.headline).frame(maxWidth: .infinity, minHeight: 40)
      }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).accessibilityIdentifier("live-call-start")
    }.tint(liveGreen)
  }

  private var energy: Float {
    model.spoke ? model.level : (model.muted ? 0 : model.inputLevel)
  }

  private var feedback: some View {
    VStack(spacing: 8) {
      if !model.muted {
        HStack(spacing: 4) {
          Image(systemName: "mic.fill").font(.caption).padding(.trailing, 4)
          ForEach(model.meter.indices, id: \.self) { i in
            Capsule().frame(width: 3, height: 4 + 26 * CGFloat(model.meter[i]))
              .opacity(0.36 + 0.64 * Double(model.meter[i]))
          }
        }
        .frame(height: 30)
        .foregroundStyle(liveGreen)
        .animation(reduceMotion ? nil : .linear(duration: 0.075), value: model.meter)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(language.text(.callMicLevel))
        .accessibilityValue(Text(model.inputLevel, format: .percent.precision(.fractionLength(0))))
        .accessibilityIdentifier("live-call-input-level")
      }
      if model.volumeOff {
        Label(language.text(.callVolumeOff), systemImage: "speaker.slash.fill")
      } else if model.inputState == .connected && !model.muted && !model.spoke {
        Text(language.text(.callSpeakNow))
      } else {
        Text(model.route).lineLimit(2)
      }
      if let status = model.toolStatus, model.title != .callToolRunning {
        Label(language.text(status), systemImage: "bubble.left")
          .accessibilityIdentifier("live-call-tool-status")
      }
      if model.canRestart {
        Button(language.text(.callRetryInput)) { if model.canRestart { model.restarting = true } }
          .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(liveGreen)
          .accessibilityIdentifier("live-call-restart-input")
      } else if model.inputState == .delayed && !model.muted && !model.spoke && !model.restarting {
        Text(language.text(.callTryAgain))
      }
    }
    .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
  }

  @ViewBuilder private var transcript: some View {
    if model.captions {
      ScrollViewReader { reader in
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 12) {
            ForEach(model.lines) { line in
              VStack(alignment: .leading, spacing: 3) {
                Text(line.mine ? language.text(.callMe) : "Tormie").font(.caption.weight(.semibold)).foregroundStyle(liveGreen)
                Text(verbatim: line.text).textSelection(.enabled)
              }.frame(maxWidth: .infinity, alignment: .leading).id(line.id)
            }
          }
        }.frame(height: 182)
          .onChange(of: model.lines.last?.text) { _, _ in
            if let id = model.lines.last?.id { reader.scrollTo(id, anchor: .bottom) }
          }
      }
    }
    if !model.marks.isEmpty { Text(language.text(.callMarked)).font(.footnote).foregroundStyle(.secondary) }
  }

  private var controls: some View {
    HStack(spacing: 12) {
      Button { model.toggleMute() } label: {
        Image(systemName: model.muted ? "mic.slash.fill" : "mic.fill").frame(width: 50, height: 50)
          .background(model.muted ? Color.red.opacity(0.17) : liveGreen.opacity(0.1), in: Circle())
      }.accessibilityLabel(language.text(model.muted ? .callUnmute : .callMute))
        .disabled(model.changingMute || model.restarting).keyboardShortcut("m", modifiers: []).accessibilityIdentifier("live-call-mute")
      Button { model.captions.toggle() } label: {
        Image(systemName: model.captions ? "captions.bubble.fill" : "captions.bubble").frame(width: 50, height: 50)
          .background(liveGreen.opacity(0.1), in: Circle())
      }.accessibilityLabel(language.text(.callCaptions)).keyboardShortcut("c", modifiers: [])
      Button {
        if let id = model.lastMine { model.marks.insert(id) }
      } label: {
        Image(systemName: model.marks.contains(model.lastMine ?? -1) ? "bookmark.fill" : "bookmark")
          .frame(width: 50, height: 50).background(liveGreen.opacity(0.1), in: Circle())
      }.accessibilityLabel(language.text(.callBookmark)).keyboardShortcut("b", modifiers: [])
        .disabled(model.lastMine == nil || model.marks.contains(model.lastMine ?? -1))
      Button { model.end() } label: {
        Image(systemName: "phone.down.fill").frame(width: 68, height: 50).foregroundStyle(.white).background(.red, in: Capsule())
      }.accessibilityLabel(language.text(.callEnd)).keyboardShortcut(.cancelAction).accessibilityIdentifier("live-call-end")
    }.font(.title3).tint(liveGreen).padding(.vertical, 16).frame(maxWidth: .infinity).background(.ultraThinMaterial)
  }

  private var result: some View {
    @Bindable var call = model
    return VStack(spacing: 16) {
      if let status = call.toolStatus {
        Label(language.text(status == .callToolRunning ? .callToolPending : status), systemImage: "bubble.left")
          .foregroundStyle(.secondary)
      }
      if call.outcome == .callNoMicSignal {
        Text(language.text(.callNoMicHelp)).foregroundStyle(.secondary)
      }
      if call.showResultDetail {
        Text(language.text(call.saved ? .callSaved : .callTemporary)).foregroundStyle(.secondary)
      }
      if !call.marks.isEmpty {
        Text(language.text(.callReview)).font(.subheadline)
        TextEditor(text: $call.review).frame(minHeight: 120)
          .onChange(of: call.review) { _, _ in call.copied = false }
        Button(language.text(call.copied ? .callCopied : .callCopy)) {
          UIPasteboard.general.string = call.review; call.copied = true
        }.buttonStyle(.bordered)
      }
      if call.marks.isEmpty && (call.outcome == .callLost || call.outcome == .callMic ||
        call.outcome == .callNoMicSignal || call.outcome == .callInputMuted || call.outcome == .callEnded) {
        Button(language.text(.callReconnect)) {
          model = CallModel()
          applyPreferences()
        }
        .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(liveGreen)
        .accessibilityIdentifier("live-call-reconnect")
      }
      Button { dismiss() } label: {
        Text(language.text(.callDone)).foregroundStyle(conversationCanvas)
      }.buttonStyle(.borderedProminent)
    }.tint(liveGreen)
  }
}
