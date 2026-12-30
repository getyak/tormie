import AVFoundation
import Foundation
#if os(iOS) || os(macOS)
import Speech
import Observation

@available(iOS 26.0, macOS 26.0, *)
enum FinishedVoiceRecording: Equatable {
  case ready(duration: Double, text: String?)
  case noWords
  case needsReview

  static let minimumDurationWithoutText = 5
  static let transcriptProvider = "apple-on-device"
  static let discardedNotice = "No speech captured. Recording skipped."
  static let reviewNotice = "Speech couldn’t be checked. The original is saved on this device."
  // One recognizer cannot erase evidence of speech from another. Conflicting
  // results protect the original without admitting it to a delivery queue.
  func preservingCaptions(final: String?, preview: String?) -> Self {
    guard self == .noWords else { return self }
    for value in [final, preview] {
      if value?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false { return .needsReview }
    }
    return self
  }
  @MainActor private static var preparingModel = false

  @MainActor static func prepareOnDeviceModel(language: String? = nil) {
    guard !preparingModel else { return }
    preparingModel = true
    Task {
      defer { preparingModel = false }
      guard preferredLocale(from: await DictationTranscriber.installedLocales, language: language) == nil,
        let locale = preferredLocale(from: await DictationTranscriber.supportedLocales, language: language) else { return }
      let transcriber = DictationTranscriber(locale: locale, preset: .shortDictation)
      // The system downloads the language model. The original stays local.
      if let request = try? await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        try? await request.downloadAndInstall()
      }
    }
  }

  /// Check the sealed original before admitting a new recording to any upload queue.
  /// A recognizer or file error leaves the original available for local review.
  static func inspect(_ url: URL,
    recognize: (AVAudioFile) async throws -> String? = transcribeOnDevice) async -> Self {
    do {
      try Task.checkCancellation()
      let file = try AVAudioFile(forReading: url)
      let rate = file.processingFormat.sampleRate
      guard rate.isFinite, rate > 0, file.length >= 0 else { return .needsReview }
      let duration = Double(file.length) / rate
      guard duration < Double(minimumDurationWithoutText) else { return .ready(duration: duration, text: nil) }
      guard file.length > 0 else { return .noWords }
      guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) else { return .needsReview }
      var hasSignal = false
      while file.framePosition < file.length, !hasSignal {
        try Task.checkCancellation()
        try file.read(into: buffer)
        guard buffer.frameLength > 0, let channels = buffer.floatChannelData else { return .needsReview }
        for channel in 0..<Int(buffer.format.channelCount) {
          let samples = UnsafeBufferPointer(start: channels[channel], count: Int(buffer.frameLength))
          // Quiet speech and low input gain are not proof of silence. Only
          // digital silence skips the device check altogether.
          guard samples.allSatisfy(\.isFinite) else { return .needsReview }
          if samples.contains(where: { $0 != 0 }) { hasSignal = true; break }
        }
      }
      try Task.checkCancellation()
      guard hasSignal else { return .noWords }
      file.framePosition = 0
      guard let result = try await recognize(file) else { return .needsReview }
      try Task.checkCancellation()
      guard let words = usableWords(result) else { return .noWords }
      return .ready(duration: duration, text: words)
    } catch { return .needsReview }
  }

  private static func usableWords(_ value: String) -> String? {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.rangeOfCharacter(from: .alphanumerics) == nil ? nil : trimmed
  }

  static func dictationHint(keyboard: String?, interface: String) -> String {
    guard let keyboard, keyboard != "emoji", keyboard != "und", !keyboard.isEmpty else { return interface }
    // Bilingual keyboards can report English even when typing Chinese.
    if interface.hasPrefix("zh"), keyboard.hasPrefix("en") { return interface }
    return keyboard
  }

  // This hint applies only to Apple's single-language recognizer. An unrelated
  // installed language must not decide that a short recording contains no words.
  static func preferredLocale(from locales: [Locale], language: String? = nil) -> Locale? {
    for identifier in language.map({ [$0] }) ?? Locale.preferredLanguages {
      let preferred = Locale(identifier: identifier)
      let candidates = locales.filter { $0.language.languageCode == preferred.language.languageCode }
      if let match = candidates.first(where: { $0.identifier(.bcp47) == preferred.identifier(.bcp47) })
        ?? candidates.first(where: { $0.language.script == preferred.language.script })
        ?? candidates.first { return match }
    }
    return nil
  }

  static func inspect(_ url: URL, language: String?) async -> Self {
    await inspect(url) { file in try await transcribeOnDevice(file, language: language) }
  }
  private static func transcribeOnDevice(_ file: AVAudioFile) async throws -> String? {
    try await transcribeOnDevice(file, language: nil)
  }
  private static func transcribeOnDevice(_ file: AVAudioFile, language: String?) async throws -> String? {
    guard let locale = preferredLocale(from: await DictationTranscriber.installedLocales, language: language) else { return nil }
    let transcriber = DictationTranscriber(locale: locale, preset: .shortDictation)
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    return try await withThrowingTaskGroup(of: String.self) { group in
      group.addTask {
        try await withTaskCancellationHandler {
          async let words: String = {
            // Short Mandarin dictation may finish the file with just a volatile
            // phrase. Use the last revision only after clean end-of-stream.
            var phrases = LiveCaptionWindow.Dictation()
            for try await result in transcriber.results {
              _ = phrases.update(String(result.text.characters), final: result.isFinal)
            }
            try Task.checkCancellation()
            return phrases.latest
          }()
          do { try await analyzer.start(inputAudioFile: file, finishAfterFile: true) }
          catch { await analyzer.cancelAndFinishNow(); throw error }
          return try await words
        } onCancel: { Task { await analyzer.cancelAndFinishNow() } }
      }
      group.addTask {
        try await Task.sleep(for: .seconds(5))
        throw CancellationError()
      }
      defer { group.cancelAll() }
      return try await group.next()
    }
  }
}

/// Uses only installed dictation assets. This queue never grants a network
/// request and is independent of the five-second hold on the Doubao queue.
@available(iOS 26.0, macOS 26.0, *)
@MainActor @Observable final class DeviceCaptionPreview {
  private(set) var text = ""
  private(set) var unavailable = false
  @ObservationIgnored private var task: Task<Void, Never>?
  @ObservationIgnored private var input: LivePCMQueue?
  static var enabled: Bool {
    let defaults = UserDefaults.standard
    return defaults.object(forKey: "tormie.voice.device-preview") as? Bool
      ?? defaults.object(forKey: "tormie.voice.live-captions.doubao") as? Bool ?? true
  }
  func start(sink: VoiceAudioSink, format: AVAudioFormat, language: String? = nil) {
    stop()
    let queue = LivePCMQueue(capacitySeconds: 12)
    guard sink.setDevicePreview(queue, format: format) else { unavailable = true; return }
    input = queue
    task = Task { [weak self] in
      defer { queue.close() }
      do {
        try await DeviceDictation.run(queue, language: language) { [weak self] words in
          guard let self, self.input === queue, !Task.isCancelled else { return }
          self.text = words
        }
      } catch {
        guard let self, self.input === queue, !Task.isCancelled else { return }
        self.unavailable = true
      }
    }
  }
  func stop() {
    task?.cancel(); task = nil
    input?.close(); input = nil
    text = ""; unavailable = false
  }
  deinit { task?.cancel(); input?.close() }
}

@available(iOS 26.0, macOS 26.0, *)
enum DeviceDictation {
  static func run(_ queue: LivePCMQueue, language: String? = nil, onText: @escaping @MainActor @Sendable (String) -> Void) async throws {
    guard let locale = FinishedVoiceRecording.preferredLocale(from: await DictationTranscriber.installedLocales, language: language)
      else { throw LiveCaptionError.unavailable }
    let transcriber = DictationTranscriber(locale: locale, preset: .progressiveLongDictation)
    guard let source = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
      let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber], considering: source),
      let converter = AVAudioConverter(from: source, to: format) else { throw LiveCaptionError.unavailable }
    try Task.checkCancellation()
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    // Demand-driven conversion keeps the audio thread independent from model
    // startup. PCM is copied into its own buffer before the analyzer retains it.
    let inputs = AsyncThrowingStream<AnalyzerInput, Error>(unfolding: {
      while !queue.isClosed {
        try Task.checkCancellation()
        guard let packet = queue.take() else {
          if queue.isDrained { return nil }
          try await Task.sleep(for: .milliseconds(30)); continue
        }
        let frames = AVAudioFrameCount(packet.count / 2)
        guard let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: frames),
          let samples = input.int16ChannelData?.pointee else { throw LiveCaptionError.unavailable }
        input.frameLength = frames
        packet.copyBytes(to: UnsafeMutableRawBufferPointer(start: samples, count: packet.count))
        if source == format { return AnalyzerInput(buffer: input) }
        let capacity = AVAudioFrameCount(ceil(Double(frames) * format.sampleRate / source.sampleRate)) + 32
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { throw LiveCaptionError.unavailable }
        var supplied = false
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, state in
          if supplied { state.pointee = .noDataNow; return nil }
          supplied = true; state.pointee = .haveData; return input
        }
        guard status != .error, error == nil else { throw LiveCaptionError.unavailable }
        if output.frameLength > 0 { return AnalyzerInput(buffer: output) }
      }
      throw LiveCaptionError.unavailable
    })
    try await withTaskCancellationHandler {
      do {
        async let consume: Void = {
          var phrases = LiveCaptionWindow.Dictation()
          for try await result in transcriber.results {
            try Task.checkCancellation()
            let words = phrases.update(String(result.text.characters), final: result.isFinal)
            if !words.isEmpty { await onText(words) }
          }
        }()
        _ = try await analyzer.analyzeSequence(inputs)
        try await analyzer.finalizeAndFinishThroughEndOfInput()
        try await consume
      } catch {
        await analyzer.cancelAndFinishNow()
        throw error
      }
    } onCancel: { Task { await analyzer.cancelAndFinishNow() } }
  }
}
#endif

// The server confirms interruptions. While that confirmation travels, lower
// only this player's volume. Never stop the input tap or throw away audio on
// the basis of microphone energy alone. Each measurement spans 40 ms.
struct CallPlaybackDucking {
  private var quietFrames = 0
  private var loudFrames = 0
  private var started: TimeInterval?
  private var lastSpeech: TimeInterval = 0

  mutating func update(rms: Float, threshold: Float, playing: Bool, at now: TimeInterval) -> Bool {
    let loud = rms >= max(0.012, threshold * 1.6)
    if !playing {
      started = nil
      loudFrames = 0
    }
    if !loud {
      quietFrames = min(4, quietFrames + 1)
      loudFrames = 0
    } else if started != nil {
      lastSpeech = now
    } else if playing && quietFrames >= 4 {
      loudFrames += 1
      if loudFrames >= 2 {
        started = now
        lastSpeech = now
      }
    } else {
      quietFrames = 0
    }
    guard let started else { return false }
    // A false detection, including continuous noise, must recover without
    // waiting for the provider. Re-arm only after another quiet interval.
    // Allow for a two-second network acknowledgment on a busy connection.
    if now - lastSpeech >= 0.48 || now - started >= 2.5 {
      self = CallPlaybackDucking()
      return false
    }
    return true
  }
}

// The audio tap owns its converter. The UI never waits on network IO inside a
// tap, and a muted or stopped microphone cannot feed the next call.
final class LiveCallInput: @unchecked Sendable {
  private let lock = NSLock()
  private let converter: AVAudioConverter
  private var bytes = Data()
  private var enabled = false
  private var testingInput = true
  private var nonzeroBlocks = 0
  private var lastSignal: TimeInterval = -.infinity
  var hasSignal: Bool {
    lock.withLock { !failed && ProcessInfo.processInfo.systemUptime - lastSignal < 2 }
  }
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
      testingInput = false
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
      guard enabled || testingInput else { return }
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
      if testingInput {
        // Converter callbacks also arrive on devices delivering digital silence.
        // Do not retain this block or send any part of the microphone check.
        let block = UnsafeBufferPointer(start: samples, count: Int(output.frameLength))
        // The resampler can bleed the previous block into the leading
        // samples of a silent one. Check the settled half of each block.
        let signal = block.dropFirst(block.count / 2).contains { $0 != 0 }
        nonzeroBlocks = signal ? min(3, nonzeroBlocks + 1) : 0
        if nonzeroBlocks >= 3 { lastSignal = ProcessInfo.processInfo.systemUptime }
        return
      }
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

// The engine can keep reporting isRunning across a broken input route. Count
// writes, never amplitude. A quiet room still supplies frames. Pausing must
// not spend the grace period that belongs to a subsequent resume.
struct VoiceInputProgress {
  private var lastProgress: TimeInterval
  private var frames: UInt64
  init(at now: TimeInterval, frames: UInt64 = 0) {
    lastProgress = now
    self.frames = frames
  }
  mutating func receiving(_ written: UInt64, at now: TimeInterval) -> Bool {
    if written != frames { frames = written; lastProgress = now }
    return now - lastProgress < 4
  }
}

#if os(iOS)
// Bind notifications to one take. Events already copied to the main actor
// are checked against the owner's lease again before they can stop recording.
final class VoiceInputEvents {
  private var observers: [NSObjectProtocol] = []
  @MainActor init(writer: VoiceAudioSink, interrupt: @escaping @MainActor @Sendable (InterfaceMessage) -> Void) {
    let inputs = AVAudioSession.sharedInstance().currentRoute.inputs.map(\.uid)
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { event in
      guard (event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue else { return }
      writer.interrupt()
      Task { @MainActor in interrupt(.iosSysRecInterruptedAudio) }
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { event in
      let lost = (event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
      guard lost || (!inputs.isEmpty && AVAudioSession.sharedInstance().currentRoute.inputs.map(\.uid) != inputs) else { return }
      writer.interrupt()
      Task { @MainActor in interrupt(.iosRecInputChanged) }
    })
    for name in [AVAudioSession.mediaServicesWereLostNotification, AVAudioSession.mediaServicesWereResetNotification] {
      observers.append(center.addObserver(forName: name, object: nil, queue: nil) { _ in
        writer.interrupt()
        Task { @MainActor in interrupt(.iosSysRecAudioReset) }
      })
    }
  }
  deinit { for observer in observers { NotificationCenter.default.removeObserver(observer) } }
}
#endif

// One microphone stream feeds the preserved original and bounded previews.
// The audio callback never performs UI work or waits for a recognizer.
final class VoiceAudioSink: @unchecked Sendable {
  private let lock = NSLock()
  private var file: AVAudioFile?
  private var captions: LivePCMQueue?
  private var devicePreview: LivePCMQueue?
  private var converter: AVAudioConverter?
  private var writeFailed = false
  private var frames: UInt64 = 0
  var writtenFrames: UInt64 { lock.withLock { frames } }
  private var measuredLevel = 0.0
  var level: Double { lock.withLock { measuredLevel } }
  var failed: Bool { lock.withLock { writeFailed } }
  init(file: AVAudioFile) { self.file = file }
  #if os(iOS)
  @MainActor static func start(at url: URL, whileLocked: Bool = false) throws -> (AVAudioEngine, VoiceAudioSink) {
    let engine = AVAudioEngine()
    let input = engine.inputNode, format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else { throw WorkspaceError.storage }
    var settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: format.sampleRate,
      AVNumberOfChannelsKey: format.channelCount, AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
    ]
    // One hour at the system recorder's original 48 kb/s fits the 25 MiB
    // background capture journal, even on a 48 kHz microphone route.
    if whileLocked { settings[AVEncoderBitRateKey] = 48000 }
    let file = try AVAudioFile(forWriting: url, settings: settings,
      commonFormat: format.commonFormat, interleaved: format.isInterleaved)
    if whileLocked {
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: url.path)
    }
    let writer = VoiceAudioSink(file: file)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in writer.append(buffer) }
    engine.prepare()
    do { try engine.start() } catch { input.removeTap(onBus: 0); throw error }
    return (engine, writer)
  }
  #endif
  func append(_ buffer: AVAudioPCMBuffer) {
    lock.withLock {
      guard let file, !writeFailed, buffer.frameLength > 0 else { return }
      // Never pass incompatible buffers to AVAudioFile or the old converter.
      // A route change can alter rate, channel count or interleaving.
      guard accepts(buffer.format, for: file) else { failWrite(); return }
      if let samples = buffer.floatChannelData?.pointee, buffer.frameLength > 0 {
        let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
        var energy = 0.0
        for index in 0..<Int(buffer.frameLength) { let sample = Double(samples[index * stride]); energy += sample * sample }
        let decibels = 20 * log10(max(0.0000001, sqrt(energy / Double(buffer.frameLength))))
        measuredLevel = decibels.isFinite ? min(1, max(0, (decibels + 55) / 55)) : 0
      }
      do { try file.write(from: buffer); frames &+= UInt64(buffer.frameLength) }
      catch { failWrite(); return }
      if let converter, captions?.isClosed == false || devicePreview?.isClosed == false,
        let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat,
          frameCapacity: AVAudioFrameCount(ceil(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate)) + 32) {
        var supplied = false
        var conversionError: NSError?
        let status = converter.convert(to: output, error: &conversionError) { _, inputStatus in
          if supplied { inputStatus.pointee = .noDataNow; return nil }
          supplied = true; inputStatus.pointee = .haveData; return buffer
        }
        if status == .error || conversionError != nil { captions?.close(); devicePreview?.close() }
        else if let samples = output.int16ChannelData?.pointee, output.frameLength > 0 {
          let pcm = Data(bytes: samples, count: Int(output.frameLength) * 2)
          captions?.append(pcm); devicePreview?.append(pcm)
        }
      }
    }
  }
  private func accepts(_ format: AVAudioFormat, for file: AVAudioFile) -> Bool {
    let expected = file.processingFormat
    return format.commonFormat == expected.commonFormat && format.sampleRate == expected.sampleRate
      && format.channelCount == expected.channelCount && format.isInterleaved == expected.isInterleaved
  }
  private func failWrite() {
    writeFailed = true; measuredLevel = 0
    captions?.close(); devicePreview?.close()
  }
  func setCaptions(_ buffer: LivePCMQueue, format: AVAudioFormat) -> Bool {
    lock.withLock {
      // Never include samples buffered by the resampler before cloud consent.
      converter?.reset()
      guard prepareConverter(format) else { buffer.close(); return false }
      captions?.close(); captions = buffer; return true
    }
  }
  func setDevicePreview(_ buffer: LivePCMQueue, format: AVAudioFormat) -> Bool {
    lock.withLock {
      guard prepareConverter(format) else { buffer.close(); return false }
      devicePreview?.close(); devicePreview = buffer; return true
    }
  }
  private func prepareConverter(_ format: AVAudioFormat) -> Bool {
    guard let file, !writeFailed, accepts(format, for: file) else { return false }
    if let converter { return converter.inputFormat == format }
    guard let output = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false) else { return false }
    converter = AVAudioConverter(from: format, to: output)
    return converter != nil
  }
  // Stop the tap without destroying PCM still waiting to be sent.
  func detachCaptions() { lock.withLock { captions?.finishInput(); captions = nil } }
  func endCaptions() { lock.withLock { captions?.close(); captions = nil } }
  // Invalidate automatic delivery before dispatching the main-actor notice.
  // Touch-up and system intents can win the race against that notification.
  func interrupt() { lock.withLock { if file != nil { failWrite() } } }
  @discardableResult func close() -> Bool {
    lock.withLock {
      let complete = file != nil && !writeFailed && frames > 0
      captions?.close(); captions = nil
      devicePreview?.close(); devicePreview = nil
      // Finalize the container before publishing the size, even if another
      // reference to the writer survives this call.
      if #available(iOS 18, macOS 15, *) { file?.close() }
      converter = nil; file = nil
      return complete
    }
  }
}
