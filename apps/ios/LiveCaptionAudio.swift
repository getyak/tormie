import AVFoundation
import Foundation
#if os(iOS) || os(macOS)
import Speech

@available(iOS 26.0, macOS 26.0, *)
enum FinishedVoiceRecording: Equatable {
  case ready(duration: Double, text: String?)
  case noWords
  case needsReview

  static let minimumDurationWithoutText = 5
  static let transcriptProvider = "apple-on-device"
  static let discardedNotice = "No speech captured. Recording skipped."
  static let reviewNotice = "Speech couldn’t be checked. The original is saved on this device."
  @MainActor private static var preparingModel = false

  @MainActor static func prepareOnDeviceModel() {
    guard !preparingModel else { return }
    preparingModel = true
    Task {
      defer { preparingModel = false }
      guard preferredLocale(from: await DictationTranscriber.installedLocales) == nil,
        let locale = preferredLocale(from: await DictationTranscriber.supportedLocales) else { return }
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
          if samples.contains(where: { abs($0) > 0.0001 }) { hasSignal = true; break }
        }
      }
      guard hasSignal else { return .noWords }
      file.framePosition = 0
      guard let result = try await recognize(file) else { return .needsReview }
      guard let words = usableWords(result) else { return .noWords }
      return .ready(duration: duration, text: words)
    } catch { return .needsReview }
  }

  private static func usableWords(_ value: String) -> String? {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.rangeOfCharacter(from: .alphanumerics) == nil ? nil : trimmed
  }

  private static func preferredLocale(from locales: [Locale]) -> Locale? {
    for language in Locale.preferredLanguages {
      let preferred = Locale(identifier: language)
      if let match = locales.first(where: { $0.identifier(.bcp47) == preferred.identifier(.bcp47) })
        ?? locales.first(where: { $0.language.languageCode == preferred.language.languageCode }) { return match }
    }
    return nil
  }

  static func draftTranscript(_ url: URL) async throws -> String? {
    let file = try AVAudioFile(forReading: url)
    guard let result = try await transcribeOnDevice(file, preset: .longDictation, timeout: nil) else { return nil }
    return usableWords(result)
  }

  private static func transcribeOnDevice(_ file: AVAudioFile) async throws -> String? {
    try await transcribeOnDevice(file, preset: .shortDictation, timeout: .seconds(5))
  }

  private static func transcribeOnDevice(_ file: AVAudioFile, preset: DictationTranscriber.Preset,
    timeout: Duration?) async throws -> String? {
    guard let locale = preferredLocale(from: await DictationTranscriber.installedLocales) else { return nil }
    let transcriber = DictationTranscriber(locale: locale, preset: preset)
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    return try await withThrowingTaskGroup(of: String.self) { group in
      group.addTask {
        try await withTaskCancellationHandler {
          async let words: String = {
            var text = ""
            for try await result in transcriber.results where result.isFinal { text += String(result.text.characters) }
            return text
          }()
          do { try await analyzer.start(inputAudioFile: file, finishAfterFile: true) }
          catch { await analyzer.cancelAndFinishNow(); throw error }
          return try await words
        } onCancel: { Task { await analyzer.cancelAndFinishNow() } }
      }
      if let timeout {
        group.addTask {
          try await Task.sleep(for: timeout)
          throw CancellationError()
        }
      }
      defer { group.cancelAll() }
      return try await group.next()
    }
  }
}
#endif

// One microphone stream feeds the preserved original and optional bounded
// Doubao preview. The audio callback never performs UI work or waits for a network.
final class VoiceAudioSink: @unchecked Sendable {
  private let lock = NSLock()
  private var file: AVAudioFile?
  private var captions: LivePCMQueue?
  private var converter: AVAudioConverter?
  private var writeFailed = false
  private var measuredLevel = 0.0
  var level: Double { lock.withLock { measuredLevel } }
  var failed: Bool { lock.withLock { writeFailed } }
  init(file: AVAudioFile) { self.file = file }
  func append(_ buffer: AVAudioPCMBuffer) {
    lock.withLock {
      if let samples = buffer.floatChannelData?.pointee, buffer.frameLength > 0 {
        let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
        var energy = 0.0
        for index in 0..<Int(buffer.frameLength) { let sample = Double(samples[index * stride]); energy += sample * sample }
        let decibels = 20 * log10(max(0.0000001, sqrt(energy / Double(buffer.frameLength))))
        measuredLevel = decibels.isFinite ? min(1, max(0, (decibels + 55) / 55)) : 0
      }
      do { try file?.write(from: buffer) } catch { writeFailed = true; captions?.close() }
      guard !writeFailed else { return }
      if let captions, let converter, !captions.isClosed,
        let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat,
          frameCapacity: AVAudioFrameCount(ceil(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate)) + 32) {
        var supplied = false
        var conversionError: NSError?
        let status = converter.convert(to: output, error: &conversionError) { _, inputStatus in
          if supplied { inputStatus.pointee = .noDataNow; return nil }
          supplied = true; inputStatus.pointee = .haveData; return buffer
        }
        if status == .error || conversionError != nil { captions.close() }
        else if let samples = output.int16ChannelData?.pointee, output.frameLength > 0 {
          captions.append(Data(bytes: samples, count: Int(output.frameLength) * 2))
        }
      }
    }
  }
  func setCaptions(_ buffer: LivePCMQueue, format: AVAudioFormat) -> Bool {
    lock.withLock {
      guard file != nil, let output = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
        let next = AVAudioConverter(from: format, to: output) else { buffer.close(); return false }
      captions = buffer; converter = next; return true
    }
  }
  func endCaptions() { lock.withLock { captions?.close(); captions = nil; converter = nil } }
  func close() { lock.withLock { captions?.close(); captions = nil; converter = nil; file = nil } }
}
