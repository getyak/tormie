import AVFoundation
import SwiftUI
import WatchKit

// Simulator-only, synthetic entry. This file is excluded from the signed app.
@main struct WatchQAApp: App {
  @WKApplicationDelegateAdaptor(WatchQALifecycle.self) private var delegate
  init() {
    precondition(Bundle.main.bundleIdentifier?.hasPrefix("com.tormie.qa.watch390.run") == true)
    let journal = WatchJournal.live()
    try? FileManager.default.removeItem(at: journal.root)
    guard ProcessInfo.processInfo.arguments.contains("--seed") else { return }
    do {
      let owner = try SystemCaptureAccount(origin: "https://synthetic.example.invalid", userID: UUID(uuidString: "39000000-0000-4000-8000-000000000001")!)
      try journal.activate(WatchBinding(id: UUID(), account: owner, generation: UUID(), liveTextAllowed: false))
      if ProcessInfo.processInfo.arguments.contains("--sample") {
        let item = try journal.begin(liveText: false)
        let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)!
        let audio = try AVAudioFile(forWriting: journal.audioURL(item), settings: [
          AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16000,
          AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32000,
        ])
        let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16000)!
        pcm.frameLength = 16000
        for index in 0..<16000 { pcm.floatChannelData![0][index] = Float(sin(Double(index) * 440 * 2 * .pi / 16000) * 0.05) }
        try audio.write(from: pcm)
        // init returns and releases the writer before the launch delegate
        // exercises production recovery of this interrupted manifest.
      }
    } catch { fatalError("Synthetic Watch preparation failed: \(error)") }
  }
  var body: some Scene {
    WindowGroup {
      if ProcessInfo.processInfo.arguments.contains("--fixture") { WatchCaptionQAScene() }
      else { WatchRootView() }
    }
  }
}
@MainActor final class WatchQALifecycle: NSObject, WKApplicationDelegate {
  func applicationDidFinishLaunching() {
    // Exercise production crash recovery for the seeded original as well.
    WatchSession.shared.activate()
  }
}
struct WatchCaptionQAScene: View {
  @State private var state = WatchFaceState(mode: .ready, liveText: true)
  var body: some View {
    NavigationStack {
      WatchCaptureFace(state: state, primary: primary, retryText: { state.captionPhase = .listening })
        .navigationTitle("")
        .background {
          GeometryReader { geometry in
            Color.clear.onChange(of: state.mode == .recording, initial: true) { _, _ in
              let frame = geometry.frame(in: .global)
              let values: [String: Double] = ["width": geometry.size.width, "height": geometry.size.height,
                "top": geometry.safeAreaInsets.top, "bottom": geometry.safeAreaInsets.bottom,
                "minY": frame.minY, "maxY": frame.maxY]
              let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
              try? JSONSerialization.data(withJSONObject: values).write(to: folder.appendingPathComponent("watch-geometry-\(state.mode).json"))
            }
          }
        }
        .task(id: state.mode == .recording) {
          guard state.mode == .recording else { return }
          do {
            for amplitude in [0.12, 0.32, 0.59, 0.83] {
              try await Task.sleep(for: .milliseconds(100))
              state.elapsed += 0.1; state.level = amplitude
            }
            state.caption = "Keep the original audio."; state.captionPhase = .live
            for amplitude in [0.47, 0.34, 0.05, 0.24, 0.38] {
              try await Task.sleep(for: .milliseconds(100))
              state.elapsed += 0.1; state.level = amplitude
            }
            state.caption = "今天路过公园，想起周末和家人一起散步。Keep the original audio. 👨‍👩‍👧‍👦"
            if ProcessInfo.processInfo.arguments.contains("--paused") { state.captionPhase = .paused }
          } catch { }
        }
    }.environment(\.dynamicTypeSize, ProcessInfo.processInfo.arguments.contains("--large") ? .accessibility2 : .large)
  }
  private func primary() {
    if state.mode == .recording { state.mode = .saved; state.elapsed = 42; state.savedText = .queued }
    else { state.mode = .recording; state.elapsed = 42; state.level = 0.5; state.caption = ""; state.captionPhase = .connecting }
  }
}
