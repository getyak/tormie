import AVFoundation
import Foundation

@main struct LiveCaptionAudioTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ text: String) { checks += 1; if !value { fatalError(text) } }
    var ducking = CallPlaybackDucking()
    func level(_ rms: Float, _ frame: Int, playing: Bool = true) -> Bool {
      ducking.update(rms: rms, threshold: 0.002, playing: playing, at: Double(frame) * 0.04)
    }
    for i in 0..<12 { check(!level(0.04, i), "Continuous bleed is not an interruption") }
    for i in 12..<16 { _ = level(0, i) }
    check(!level(0.05, 16), "A brief tap does not lower playback")
    check(!level(0, 17), "An isolated click is ignored")
    check(!level(0.05, 18) && level(0.05, 19), "Two local frames lower playback before server confirmation")
    check(level(0, 24) && !level(0, 32), "Bridge short pauses and restore after a false alarm")
    for i in 33..<39 { _ = level(0, i) }
    for i in 39..<97 { _ = level(0.05, i) }
    check(level(0.05, 97), "Keep speech lowered through a slow interruption acknowledgment")
    for i in 98..<106 { _ = level(0.05, i) }
    check(!level(0.05, 106), "Persistent noise cannot mute the player indefinitely")
    for i in 107..<114 { _ = level(0, i, playing: false) }
    check(!level(0.04, 114) && level(0.04, 115), "Speech can interrupt the beginning of a reply")
    check(!level(0.04, 116, playing: false), "The next reply starts at normal volume")
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-caption-audio-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let url = root.appendingPathComponent("SYNTHETIC-original.m4a")
    let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!
    var original: AVAudioFile? = try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC,
      AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1], commonFormat: .pcmFormatFloat32, interleaved: false)
    let writer = VoiceAudioSink(file: original!)
    if #unavailable(iOS 18, macOS 15) { original = nil }
    let queue = LivePCMQueue()
    check(writer.setCaptions(queue, format: format), "One resampler accepts the original microphone format")
    let device = LivePCMQueue(capacitySeconds: 12)
    check(writer.setDevicePreview(device, format: format), "A device preview shares the same tap and converter")
    let input = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
    input.frameLength = 1024
    for index in 0..<1024 { input.floatChannelData![0][index] = Float(sin(Double(index) * 2 * .pi * 500 / 48000) * 0.25) }
    let call = LiveCallInput(format)!
    let silent = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
    silent.frameLength = 1024
    silent.floatChannelData![0].update(repeating: 0, count: 1024)
    for _ in 0..<30 { call.capture(silent) }
    check(call.receiving && !call.hasSignal, "A live tap delivering digital silence cannot start a call")
    call.capture(input)
    call.capture(input)
    for _ in 0..<4 { call.capture(silent) }
    check(!call.hasSignal, "Two short bursts and a resampler tail do not pass the microphone check")
    for _ in 0..<3 { call.capture(input) }
    check(call.hasSignal, "A sustained microphone signal passes the local check")
    call.setEnabled(true)
    let preflight = try call.read()
    check(preflight == nil, "The network cannot read any preflight audio")
    for _ in 0..<5 { call.capture(input) }
    let sent = try call.read()
    check(sent?.count == 1920 && sent!.contains { $0 != 0 }, "Calls send 40 ms of signed 24 kHz PCM")
    call.setEnabled(false)
    for _ in 0..<3 { call.capture(input) }
    call.setEnabled(true)
    let muted = try call.read()
    check(muted == nil, "Unmute discards captured and queued speech")
    var packets = 0, nonzero = false
    for _ in 0..<48 {
      writer.append(input)
      while let packet = queue.take() {
        check(device.take() == packet, "Independent queues receive identical microphone PCM")
        packets += 1; nonzero = nonzero || packet.contains { $0 != 0 }
      }
    }
    check(packets >= 4 && packets <= 6 && nonzero, "48 kHz audio becomes real signed 16 kHz PCM, with bounded 200 ms batching")
    check(writer.level > 0 && writer.level <= 1, "Input metering reflects the synthetic signal")
    // A slow preview must never stop writing the durable original.
    for _ in 0..<200 { writer.append(input) }
    check(queue.overflowed, "A stalled network reaches the preview's explicit memory bound")
    check(!device.overflowed && device.take() != nil, "A slow cloud stream cannot starve device recognition")
    check(!writer.failed, "Preview overflow does not report an original-file failure")
    writer.endCaptions()
    check(writer.close(), "A clean original remains eligible for the requested handoff")
    check(device.isClosed && device.take() == nil, "Sealing the original clears unsent device preview buffers")
    check(!writer.setCaptions(LivePCMQueue(), format: format), "A closed original writer cannot restart cloud preview")
    let duration = try await AVURLAsset(url: url).load(.duration).seconds
    check(duration > 5 && duration < 5.6, "The complete original survives after caption overflow")
    if #available(iOS 18, macOS 15, *) {
      check(original != nil && !writer.close(),
        "The recording is readable before the last writer reference leaves scope, and a second close is inert")
    }
    original = nil
    var startup = VoiceInputProgress(at: 10)
    check(startup.receiving(0, at: 13.99), "Allow the first hardware buffer to arrive")
    check(!startup.receiving(0, at: 14), "An engine without buffers does not record forever")
    let partial = root.appendingPathComponent("SYNTHETIC-before-route-change.m4a")
    let beforeChange = VoiceAudioSink(file: try AVAudioFile(forWriting: partial, settings: [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1
    ], commonFormat: .pcmFormatFloat32, interleaved: false))
    let live = LivePCMQueue(), preview = LivePCMQueue()
    check(beforeChange.setDevicePreview(preview, format: format) && beforeChange.setCaptions(live, format: format),
      "Both previews accept the same original format")
    let quiet = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
    quiet.frameLength = 1024
    quiet.floatChannelData![0].update(repeating: 0, count: 1024)
    var progress = VoiceInputProgress(at: 1)
    for batch in 1...8 {
      for _ in 0..<6 { beforeChange.append(quiet) }
      check(progress.receiving(beforeChange.writtenFrames, at: Double(batch + 1)), "Silence still writes frames")
    }
    let count = beforeChange.writtenFrames
    check(count == 49152 && beforeChange.level == 0, "The quiet original was written in full")
    check(!progress.receiving(count, at: 13), "A stationary writer stops a running timer")
    progress = VoiceInputProgress(at: 120, frames: count)
    check(progress.receiving(count, at: 123) && !progress.receiving(count, at: 124),
      "An intentional pause does not consume the next input deadline")
    let otherRate = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    let changed = AVAudioPCMBuffer(pcmFormat: otherRate, frameCapacity: 1024)!
    changed.frameLength = 1024
    beforeChange.append(changed)
    check(beforeChange.failed && preview.isClosed && live.isClosed, "A new sample rate stops both preview paths")
    beforeChange.append(input)
    check(beforeChange.writtenFrames == count, "Late buffers cannot splice a second take into the original")
    check(!beforeChange.close(), "Finish before the next timer tick cannot admit a truncated recording")
    let partialDuration = try await AVURLAsset(url: partial).load(.duration).seconds
    check(partialDuration > 0.95 && partialDuration < 1.2, "The earlier frames still decode at their original speed")
    for name in ["empty", "interrupted"] {
      let local = root.appendingPathComponent("SYNTHETIC-" + name + ".m4a")
      let take = VoiceAudioSink(file: try AVAudioFile(forWriting: local, settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1
      ], commonFormat: .pcmFormatFloat32, interleaved: false))
      if name == "interrupted" {
        for _ in 0..<256 { take.append(input) }
        take.interrupt()
      }
      check(!take.close(), "An empty or interrupted take stays local even if Finish arrives before the monitor")
    }
    if #available(iOS 26.0, macOS 26.0, *) {
      check(FinishedVoiceRecording.dictationHint(keyboard: "en-US", interface: "zh-Hans") == "zh-Hans",
        "An English keyboard on a Chinese interface cannot force English dictation")
      check(FinishedVoiceRecording.dictationHint(keyboard: "zh-Hant", interface: "en") == "zh-Hant",
        "A Chinese keyboard selects Chinese even with English UI")
      check(FinishedVoiceRecording.dictationHint(keyboard: "emoji", interface: "ja") == "ja",
        "Emoji has no dictation language")
      let english = Locale(identifier: "en-US"), simplified = Locale(identifier: "zh-CN")
      let traditional = Locale(identifier: "zh-TW")
      let installed = [english, traditional, simplified]
      check(FinishedVoiceRecording.preferredLocale(from: installed, language: "zh-Hans") == simplified,
        "Simplified Chinese dictation does not use the first installed English or Traditional model")
      check(FinishedVoiceRecording.preferredLocale(from: installed, language: "zh-Hant") == traditional,
        "Traditional Chinese input selects the matching script")
      check(FinishedVoiceRecording.preferredLocale(from: [english], language: "zh-Hans") == nil,
        "Missing Chinese assets cannot fall back to a wrong-language silence decision")
      check(FinishedVoiceRecording.preferredLocale(from: installed, language: "en-GB") == english,
        "Regional variants can use an installed model for their language")
      func recording(frames: AVAudioFrameCount, signal: Float, name: String) throws -> URL {
        let target = root.appendingPathComponent(name + ".wav")
        let file = try AVAudioFile(forWriting: target, settings: format.settings)
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames)!
        buffer.frameLength = frames
        for index in 0..<Int(frames) { buffer.floatChannelData![0][index] = index.isMultiple(of: 2) ? signal : -signal }
        try file.write(from: buffer)
        return target
      }
      let shortSilence = try recording(frames: 47999, signal: 0, name: "short-silence")
      let boundary = try recording(frames: 240000, signal: 0, name: "five-seconds")
      let shortSound = try recording(frames: 96000, signal: 0.05, name: "short-signal")
      let quiet = try recording(frames: 192000, signal: 0.00006, name: "quiet-unavailable")
      let under = try recording(frames: 239520, signal: 0.01, name: "under-five")
      let over = try recording(frames: 240480, signal: 0.01, name: "over-five")
      let keptBytes = try Data(contentsOf: quiet)
      check(await FinishedVoiceRecording.inspect(quiet) { _ in nil } == .needsReview,
        "K-02 a low-gain four-second recording survives unavailable speech detection")
      let afterCheck = try Data(contentsOf: quiet)
      check(afterCheck == keptBytes, "K-02 local inspection keeps the original bytes")
      check(await FinishedVoiceRecording.inspect(under) { _ in nil } == .needsReview,
        "K-04 4.99 seconds of audio remains available when the model is unavailable")
      check(await FinishedVoiceRecording.inspect(over) { _ in fatalError("Long recordings bypass short checks") }
        == .ready(duration: 5.01, text: nil), "K-04 5.01 seconds qualifies without on-device text")
      let cancelled = await Task {
        await FinishedVoiceRecording.inspect(shortSound) { _ in
          withUnsafeCurrentTask { $0?.cancel() }
          return ""
        }
      }.value
      check(cancelled == .needsReview, "K-02 cancellation racing an empty callback cannot discard speech")
      check(await FinishedVoiceRecording.inspect(shortSilence) { _ in fatalError("Silence needs no recognition") } == .noWords,
        "A short empty recording is rejected before upload")
      check(await FinishedVoiceRecording.inspect(boundary) { _ in fatalError("Five seconds qualifies for the ordinary outbox") }
        == .ready(duration: 5, text: nil), "The recording cutoff is strictly less than five seconds")
      check(await FinishedVoiceRecording.inspect(shortSound) { _ in " 静静的一句话\n " }
        == .ready(duration: 2, text: "静静的一句话"), "On-device words can admit short audio without live text")
      check(await FinishedVoiceRecording.inspect(shortSound) { _ in " \n… " } == .noWords,
        "A successful recognition with no words does not admit a short recording")
      let disagreement = await FinishedVoiceRecording.inspect(shortSound) { _ in "…" }
      check(disagreement.preservingCaptions(final: "明早买票", preview: "") == .needsReview,
        "K-01 a final from the live stream protects a short take from another recognizer's empty result")
      check(disagreement.preservingCaptions(final: nil, preview: "Buy tickets") == .needsReview,
        "K-01 a partial chat caption protects the original without admitting it for upload")
      check(disagreement.preservingCaptions(final: nil, preview: " \n ") == .noWords,
        "K-03 a blank preview alone does not keep a confirmed empty recording")
      check(FinishedVoiceRecording.ready(duration: 5, text: nil).preservingCaptions(final: "Words", preview: nil)
        == .ready(duration: 5, text: nil), "K-04 a protected recording keeps its ordinary admission")
      var phrase = LiveCaptionWindow.Dictation()
      _ = phrase.update("明天上午", final: false)
      _ = phrase.update("明天上午去公园散步", final: false)
      check(await FinishedVoiceRecording.inspect(shortSound) { _ in phrase.latest }
        == .ready(duration: 2, text: "明天上午去公园散步"),
        "A clean short utterance with only interim revisions keeps the last one, once")
      check(await FinishedVoiceRecording.inspect(shortSound) { _ in nil } == .needsReview,
        "An unavailable on-device model leaves the short original for review")
      check(await FinishedVoiceRecording.inspect(shortSound) { _ in throw CancellationError() } == .needsReview,
        "An interrupted recognizer does not discard audio")
      check(await FinishedVoiceRecording.inspect(root.appendingPathComponent("missing.wav")) == .needsReview,
        "A file error is different from a recording with no words")
    }
    print("\(checks) caption audio checks, 0 failures")
  }
}
