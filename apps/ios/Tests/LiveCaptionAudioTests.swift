import AVFoundation
import Foundation

@main struct LiveCaptionAudioTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ text: String) { checks += 1; if !value { fatalError(text) } }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-caption-audio-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let url = root.appendingPathComponent("SYNTHETIC-original.m4a")
    let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!
    var original: AVAudioFile? = try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC,
      AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1], commonFormat: .pcmFormatFloat32, interleaved: false)
    let writer = VoiceAudioSink(file: original!); original = nil
    let queue = LivePCMQueue()
    check(writer.setCaptions(queue, format: format), "One resampler accepts the original microphone format")
    let input = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
    input.frameLength = 1024
    for index in 0..<1024 { input.floatChannelData![0][index] = Float(sin(Double(index) * 2 * .pi * 500 / 48000) * 0.25) }
    var packets = 0, nonzero = false
    for _ in 0..<48 {
      writer.append(input)
      while let packet = queue.take() { packets += 1; nonzero = nonzero || packet.contains { $0 != 0 } }
    }
    check(packets >= 4 && packets <= 6 && nonzero, "48 kHz audio becomes real signed 16 kHz PCM, with bounded 200 ms batching")
    check(writer.level > 0 && writer.level <= 1, "Input metering reflects the synthetic signal")
    // A slow preview must never stop writing the durable original.
    for _ in 0..<200 { writer.append(input) }
    check(queue.overflowed, "A stalled network reaches the preview's explicit memory bound")
    check(!writer.failed, "Preview overflow does not report an original-file failure")
    writer.endCaptions(); writer.close()
    check(!writer.setCaptions(LivePCMQueue(), format: format), "A closed original writer cannot restart cloud preview")
    let duration = try await AVURLAsset(url: url).load(.duration).seconds
    check(duration > 5 && duration < 5.6, "The complete original survives after caption overflow")
    print("\(checks) caption audio checks, 0 failures")
  }
}
