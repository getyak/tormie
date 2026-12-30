import AVFoundation
import SwiftUI
import UIKit

// The audio tap owns its converter. The UI never waits on network IO inside a
// tap, and a muted or stopped microphone cannot feed the next call.
private final class CallInput: @unchecked Sendable {
  private let lock = NSLock()
  private let converter: AVAudioConverter
  private var bytes = Data()
  private var enabled = false
  private var failed = false
  private var lastTap: TimeInterval?
  var receiving: Bool {
    lock.withLock {
      guard !failed, let lastTap else { return false }
      return ProcessInfo.processInfo.systemUptime - lastTap < 1
    }
  }
  init?(_ source: AVAudioFormat) {
    guard source.sampleRate > 0, source.channelCount > 0,
          let pcm = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 24000, channels: 1, interleaved: false),
          let converter = AVAudioConverter(from: source, to: pcm) else { return nil }
    self.converter = converter
  }
  func setEnabled(_ value: Bool) {
    lock.withLock {
      enabled = value
      bytes.removeAll(keepingCapacity: true)
      converter.reset()
    }
  }
  func capture(_ buffer: AVAudioPCMBuffer) {
    lock.withLock {
      guard buffer.frameLength > 0, !failed else { return }
      guard converter.inputFormat == buffer.format else { failed = true; return }
      lastTap = ProcessInfo.processInfo.systemUptime
      guard enabled else { return }
      guard bytes.count < 24000,
        let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat,
          frameCapacity: AVAudioFrameCount(ceil(Double(buffer.frameLength)*24000/buffer.format.sampleRate))+64)
      else { failed = true; return }
      var fed = false
      var error: NSError?
      let status = converter.convert(to: output, error: &error) { _, state in
        guard !fed else { state.pointee = .noDataNow; return nil }
        fed = true; state.pointee = .haveData; return buffer
      }
      guard error == nil, status != .error, let samples = output.int16ChannelData?[0] else { failed = true; return }
      bytes.append(Data(bytes: samples, count: Int(output.frameLength)*2))
    }
  }
  func read() throws -> Data? {
    try lock.withLock {
      guard !failed else { throw LiveCaptionError.unavailable }
      guard enabled, bytes.count >= 1920 else { return nil }
      defer { bytes.removeFirst(1920) }
      return Data(bytes.prefix(1920))
    }
  }
}

@MainActor private final class CallAudio {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private var input: CallInput?
  private var attached = false
  private var active = false
  private let microphoneLease = UUID()
  private var pending = 0
  private var generation = 0

  var playbackDrained: Bool { pending == 0 }
  var receiving: Bool { engine.isRunning && input?.receiving == true }

  private func installInput() throws {
    let mic = engine.inputNode
    let format = mic.outputFormat(forBus: 0)
    guard let source = CallInput(format) else { throw LiveCaptionError.unavailable }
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
    active = true
    #if !targetEnvironment(simulator)
    try engine.inputNode.setVoiceProcessingEnabled(true)
    #endif
    guard let playback = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1),
          engine.outputNode.outputFormat(forBus: 0).channelCount > 0 else { throw LiveCaptionError.unavailable }
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playback)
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

  func interrupt() {
    guard active, attached else { return }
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
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    CaptureMicrophoneGate.release(microphoneLease)
  }
}

private struct CallLine: Identifiable {
  var id: Int
  var mine: Bool
  var text: String
}

@MainActor @Observable private final class CallModel {
  enum Phase { case setup, permission, connecting, active, ending, result }
  var phase: Phase = .setup
  var keep = false
  var recent = false
  var slow = false
  var muted = false
  var captions = true
  var changingMute = false
  var useSeed = false
  var voice = "marin"
  var lines: [CallLine] = []
  var marks = Set<Int>()
  var review = ""
  var saved = false
  var spoke = false
  var copied = false
  var seconds = 0
  var maximum = 600
  var outcome = InterfaceMessage.callEnded
  var showResultDetail = false
  var level: Float = 0
  var usingAudio: Bool { audio != nil && (phase == .permission || phase == .connecting || phase == .active) }
  var lastMine: Int? { lines.last(where: { $0.mine })?.id }
  var title: InterfaceMessage {
    switch phase {
    case .setup: .callIntro
    case .permission: .callPermission
    case .connecting: .callConnecting
    case .active: spoke ? .callSpeaking : (muted ? .callMuted : .callListening)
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
        guard store.callAccess == .confirmed else { return finish(.callCheckFailed) }
        let privacy = try await privacyRequest
        guard current(), !Task.isCancelled else { return }
        guard privacy.aiProcessing, privacy.voiceTranscription else { return finish(.callConsent) }
        let permitted = await AVAudioApplication.requestRecordPermission()
        guard current(), !Task.isCancelled else { return }
        guard permitted else { return finish(.callMic) }
        let graph = CallAudio()
        audio = graph
        try await graph.start()
        guard !Task.isCancelled, current(), audio === graph else { graph.stop(); return }
        phase = .connecting
        let ws = try client.voiceCallSocket(owner: owner)
        socket = ws; ws.maximumMessageSize = 65536
        ws.resume()
        limit(19)
        var frame: [String: Any] = ["type":"start","conversation_id":conversation,
          "disclosure":seed ? "volcengine-seeduplex-v1" : "openai-live-v1",
          "voice":seed ? "vv" : voice,"keep":keep,"recent":!seed && recent,"patience":slow ? "low" : "medium"]
        if seed { frame["model"] = selected }
        let payload = try JSONSerialization.data(withJSONObject: frame)
        try await ws.send(.string(String(decoding: payload, as: UTF8.self)))
        while current(), !Task.isCancelled {
          let message = try await ws.receive()
          guard current(), !Task.isCancelled, ws === socket else { return }
          heard = ProcessInfo.processInfo.systemUptime
          switch message {
          case .data(let data):
            if phase == .active {
              let peak = try graph.play(data)
              let now = ProcessInfo.processInfo.systemUptime
              if peak > 0.021 { lastSpeech = now }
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
              guard graph.receiving else { return finish(.callMic) }
              phase = .active; maximum = duration; began = ProcessInfo.processInfo.systemUptime
              graph.enable(true); limit(duration + 5)
              sender = Task { await self.sendAudio(ws, graph) }
            case "interrupt":
              if phase == .active { graph.interrupt(); spoke = false; lastSpeech = 0; level = 0 }
            case "muted":
              guard let value = value["value"] as? Bool, changingMute else { throw LiveCaptionError.invalidResponse }
              muted = value
              graph.enable(!muted)
              changingMute = false
            case "caption":
              if let id = value["id"] as? Int, let speaker = value["speaker"] as? String,
                 let text = value["text"] as? String, !text.isEmpty {
                let line = CallLine(id: id, mine: speaker == "user", text: text)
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
              if saved, current() { Task { await store.synchronize(waitForWrites: false) } }
              return
            default: break
            }
          @unknown default: throw LiveCaptionError.invalidResponse
          }
        }
      } catch {
        if !Task.isCancelled { finish(phase == .permission ? .callMic : .callLost) }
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
        if !controls.isEmpty { try await ws.send(.string(controls.removeFirst())) }
        else {
          guard graph.receiving else { return finish(.callMic) }
          let next: Data?
          do { next = muted ? nil : try graph.next() }
          catch { return finish(.callMic) }
          if let next { try await ws.send(.data(next)) }
          else { try await Task.sleep(for: .milliseconds(12)) }
        }
      }
    } catch {
      if !Task.isCancelled { finish(.callLost) }
    }
  }
  func toggleMute() {
    guard phase == .active, !changingMute else { return }
    changingMute = true
    let value = !muted
    if value { muted = true; audio?.enable(false) }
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
  var slow: Bool {
    UserDefaults.standard.object(forKey: prefix + "slow") as? Bool ?? true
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

  init(store: WorkspaceStore, owner: WorkspaceIdentity) {
    self.store = store
    self.owner = owner
    let prefs = VoiceCallPreferences(owner: owner, config: store.config)
    _provider = AppStorage(wrappedValue: prefs.seed ? "seed" : "openai", prefs.prefix + "model")
    _voice = AppStorage(wrappedValue: prefs.voice, prefs.prefix + "voice")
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
            .scaleEffect(reduceMotion || model.phase != .active ? 1 : 1 + CGFloat(model.level)*0.07)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.1), value: model.level)
          VStack(spacing: 6) {
            Text(language.text(model.title)).font(.title2.weight(.semibold))
              .multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
            if model.phase == .setup { Text(language.text(.callHint)).foregroundStyle(.secondary) }
            if model.phase == .active || model.showResultDetail {
              Text(timerText).monospacedDigit().foregroundStyle(.secondary)
            }
            if model.phase == .active && model.muted && model.spoke {
              Text(language.text(.callMuted)).foregroundStyle(.secondary)
            }
          }
          switch model.phase {
          case .setup: setup
          case .active: transcript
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
      if !call.useSeed { Toggle(language.text(.callRecent), isOn: $call.recent) }
      Toggle(language.text(.callKeep), isOn: $call.keep)
      Text(language.text(call.useSeed ? .callSeedPrivacy : .callPrivacy)).font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
      Button { call.start(store, conversation: conversation) } label: {
        Label(language.text(.callStart), systemImage: "phone.fill")
          .foregroundStyle(conversationCanvas)
          .font(.headline).frame(maxWidth: .infinity, minHeight: 40)
      }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).accessibilityIdentifier("live-call-start")
    }.tint(liveGreen)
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
        .disabled(model.changingMute).keyboardShortcut("m", modifiers: []).accessibilityIdentifier("live-call-mute")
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
      Button { dismiss() } label: {
        Text(language.text(.callDone)).foregroundStyle(conversationCanvas)
      }.buttonStyle(.borderedProminent)
    }.tint(liveGreen)
  }
}
