import AVFoundation
import Foundation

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
