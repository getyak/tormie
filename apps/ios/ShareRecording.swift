import UIKit
import AVFoundation

/// A private copy owned by one studio. Reading a note never instantiates this type.
final class ShareRecording: @unchecked Sendable {
  let url: URL
  let duration: Double
  init(url: URL) throws {
    self.url = url
    let file = try AVAudioFile(forReading: url)
    duration = Double(file.length) / file.processingFormat.sampleRate
    guard duration.isFinite && duration > 0 else { throw ShareCardError.export }
  }
  deinit { try? FileManager.default.removeItem(at: url) }

  func waveform(from: Double, to: Double) throws -> [CGFloat] {
    let file = try AVAudioFile(forReading: url)
    let rate = file.processingFormat.sampleRate
    let count = Int((to - from) * rate)
    guard from >= 0, to <= duration, to-from <= 30.001, count > 0,
      let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 8192) else { throw ShareCardError.export }
    file.framePosition = AVAudioFramePosition(from * rate)
    var bins = [CGFloat](repeating: 0, count: 84), cursor = 0
    while cursor < count {
      try Task.checkCancellation()
      try file.read(into: buffer, frameCount: AVAudioFrameCount(min(8192, count-cursor)))
      guard buffer.frameLength > 0, let samples = buffer.floatChannelData else { break }
      for channel in 0..<Int(buffer.format.channelCount) {
        for i in 0..<Int(buffer.frameLength) {
          let index = (cursor+i)*bins.count/count
          bins[index] = max(bins[index],CGFloat(abs(samples[channel][i])))
        }
      }
      cursor += Int(buffer.frameLength)
    }
    guard cursor > 0 else { throw ShareCardError.export }
    let peak = max(0.02, bins.max() ?? 0)
    return bins.map { sqrt($0/peak) }
  }

  func movie(image: UIImage, from: Double, to: Double, output: URL) async throws {
    guard from >= 0, to <= duration, to > from, to - from <= 30.001 else { throw ShareCardError.export }
    let still = output.deletingLastPathComponent().appendingPathComponent("proof.mov")
    defer { try? FileManager.default.removeItem(at: still) }
    let span = CMTime(seconds: to-from, preferredTimescale: 60000)
    let writer = try AVAssetWriter(url: still, fileType: .mov)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 720, AVVideoHeightKey: 900])
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: 720, kCVPixelBufferHeightKey as String: 900])
    writer.add(input)
    guard writer.startWriting() else { throw ShareCardError.export }
    writer.startSession(atSourceTime: .zero)
    var pixels: CVPixelBuffer?
    guard let pool = adaptor.pixelBufferPool,
      CVPixelBufferPoolCreatePixelBuffer(nil,pool,&pixels) == kCVReturnSuccess, let pixels else { throw ShareCardError.export }
    CVPixelBufferLockBaseAddress(pixels, [])
    let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pixels), width: 720, height: 900, bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(pixels), space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)
    guard let ctx, let cg = image.cgImage else { CVPixelBufferUnlockBaseAddress(pixels, []); throw ShareCardError.export }
    ctx.setFillColor(UIColor.black.cgColor); ctx.fill(CGRect(x: 0, y: 0, width: 720, height: 900))
    let factor = min(720/image.size.width,900/image.size.height)
    let w = factor*image.size.width, h = factor*image.size.height
    ctx.draw(cg,in: CGRect(x: (720-w)/2, y: (900-h)/2, width: w, height: h))
    CVPixelBufferUnlockBaseAddress(pixels, [])
    guard adaptor.append(pixels,withPresentationTime: .zero) else { throw ShareCardError.export }
    writer.endSession(atSourceTime: span); input.markAsFinished()
    await writer.finishWriting()
    guard writer.status == .completed else { throw ShareCardError.export }
    try Task.checkCancellation()
    let composition = AVMutableComposition()
    let sound = AVURLAsset(url: url), video = AVURLAsset(url: still)
    guard let videoTrack = try await video.loadTracks(withMediaType: .video).first,
      let audioTrack = try await sound.loadTracks(withMediaType: .audio).first,
      let visual = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
      let original = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { throw ShareCardError.export }
    try visual.insertTimeRange(CMTimeRange(start: .zero, duration: span), of: videoTrack, at: .zero)
    let selected = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 60000), duration: span)
    try original.insertTimeRange(selected, of: audioTrack, at: .zero)
    guard let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else { throw ShareCardError.export }
    session.metadata = []
    try await session.export(to: output, as: .mp4)
  }
}

/// Schedule only the approved sample frames. A delayed UI callback cannot play beyond the out point.
@MainActor final class ShareAudition {
  private let engine = AVAudioEngine()
  private let node = AVAudioPlayerNode()
  private let file: AVAudioFile
  init(_ recording: ShareRecording) throws {
    file = try AVAudioFile(forReading: recording.url)
    engine.attach(node)
    engine.connect(node, to: engine.mainMixerNode, format: file.processingFormat)
  }
  func play(start: Double,end: Double,completion: @escaping @MainActor @Sendable () -> Void) throws {
    let rate = file.processingFormat.sampleRate
    let first = AVAudioFramePosition(ceil(start*rate)), last = min(file.length,AVAudioFramePosition(floor(end*rate)))
    guard first >= 0, last > first, end-start <= 30.001 else { throw ShareCardError.export }
    try engine.start()
    node.scheduleSegment(file,startingFrame:first,frameCount:AVAudioFrameCount(last-first),at:nil,
      completionCallbackType:.dataPlayedBack) { _ in Task { @MainActor in completion() } }
    node.play()
  }
  func stop() { node.stop();engine.stop() }
}
