import AppKit
import SwiftUI

/// A macOS ImageRenderer of the production SwiftUI capture content. It checks
/// font fallback and constrained layouts, not watchOS runtime/device behavior.
@main @MainActor struct WatchGallery {
  static func main() throws {
    guard CommandLine.arguments.count == 2 else { fatalError("Pass the output directory") }
    _ = NSApplication.shared
    let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let cases: [(String, WatchFaceState)] = [
      ("Ready", .init(mode: .ready, liveText: true)),
      ("Live text · synthetic", .init(mode: .recording, elapsed: 42, level: 0.62, liveText: true,
        caption: "今天路过公园时想到，周末带家人一起散步。Keep this original. 🌿", captionPhase: .live)),
      ("Connection interrupted", .init(mode: .recording, elapsed: 87, level: 0.32, liveText: true,
        caption: "The idea is already safe in the original audio.", captionPhase: .paused)),
      ("Saved locally", .init(mode: .saved, elapsed: 42, savedScope: "Saved on Watch", savedText: .queued)),
      ("Interrupted original", .init(mode: .interrupted, elapsed: 28, savedText: .off)),
      ("Recovery", .init(mode: .recovery)),
    ]
    var cards: [AnyView] = []
    for (index, sample) in cases.enumerated() {
      let face = WatchCaptureFace(state: sample.1).nativeSnapshot.frame(width: 198, height: 236)
        .environment(\.colorScheme, .dark)
      try render(face, to: output.appendingPathComponent("\(index)-capture.png"))
      guard let captured = NSImage(contentsOf: output.appendingPathComponent("\(index)-capture.png")) else { fatalError("Missing capture") }
      cards.append(AnyView(VStack(spacing: 12) {
        Text(sample.0).font(.system(size: 12)).foregroundStyle(.secondary)
        Image(nsImage: captured).resizable().frame(width: 198, height: 236).clipShape(RoundedRectangle(cornerRadius: 28))
      }))
    }
    let board = VStack(alignment: .leading, spacing: 24) {
      Text("Tormie · native capture content").font(.title2.weight(.semibold))
      Text("Synthetic content · macOS SwiftUI preview · not a Watch Simulator or device screenshot")
        .font(.caption).foregroundStyle(.secondary)
      HStack(alignment: .top, spacing: 24) { ForEach(0..<3) { cards[$0] } }
      HStack(alignment: .top, spacing: 24) { ForEach(3..<6) { cards[$0] } }
    }.padding(30).background(Color(white: 0.93)).environment(\.colorScheme, .light)
    try render(board, to: output.appendingPathComponent("overview.png"))
    let small = WatchCaptureFace(state: cases[1].1).nativeSnapshot.frame(width: 176, height: 205).environment(\.colorScheme, .dark)
    try render(small, to: output.appendingPathComponent("compact-live.png"))
    let large = WatchCaptureFace(state: cases[2].1).nativeSnapshot.frame(width: 198, height: 236)
      .environment(\.dynamicTypeSize, .accessibility2).environment(\.colorScheme, .dark)
    try render(large, to: output.appendingPathComponent("accessibility-paused.png"))
    print("Native SwiftUI gallery rendered with system fonts; runtime and touch behavior remain separate checks.")
  }
  private static func render<V: View>(_ view: V, to path: URL) throws {
    let renderer = ImageRenderer(content: view); renderer.scale = 2
    guard let image = renderer.nsImage, let tiff = image.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff), let png = bitmap.representation(using: .png, properties: [:]) else { fatalError("Render failed") }
    try png.write(to: path)
  }
}
