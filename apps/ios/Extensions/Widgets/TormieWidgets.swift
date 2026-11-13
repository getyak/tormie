import SwiftUI
import WidgetKit
import AppIntents

struct CaptureWidgetEntry: TimelineEntry { let date: Date }
struct CaptureWidgetProvider: TimelineProvider {
  func placeholder(in context: Context) -> CaptureWidgetEntry { .init(date: .now) }
  func getSnapshot(in context: Context, completion: @escaping (CaptureWidgetEntry) -> Void) { completion(.init(date: .now)) }
  func getTimeline(in context: Context, completion: @escaping (Timeline<CaptureWidgetEntry>) -> Void) { completion(Timeline(entries: [.init(date: .now)], policy: .never)) }
}
struct CaptureWidgetView: View {
  @Environment(\.widgetFamily) private var family
  var body: some View {
    Group {
      if family == .accessoryCircular {
        Link(destination: SystemCaptureMode.voice.url) { Image(systemName: "mic").accessibilityLabel("Record voice in Tormie") }
      } else if family == .accessoryRectangular {
        Link(destination: SystemCaptureMode.write.url) { Label("Write a Record", systemImage: "square.and.pencil").font(.headline) }
      } else {
        VStack(alignment: .leading, spacing: 12) {
          Text("Tormie").font(.headline)
          HStack(spacing: 16) { item(.voice, "Record Voice", "mic"); item(.write, "Write", "square.and.pencil") }
          if family == .systemMedium { HStack(spacing: 16) { item(.attachment, "Add", "paperclip"); item(.search, "Search", "magnifyingglass") } }
        }
      }
    }.containerBackground(.fill.tertiary, for: .widget)
  }
  private func item(_ mode: SystemCaptureMode, _ title: String, _ symbol: String) -> some View {
    Link(destination: mode.url) { Label(title, systemImage: symbol).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6) }
  }
}
struct TormieCaptureWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "com.tormie.capture", provider: CaptureWidgetProvider()) { _ in CaptureWidgetView() }
      .configurationDisplayName("Quick Capture").description("Start an original without opening your library.")
      .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
  }
}
struct TormieWriteControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "com.tormie.capture.write") {
      ControlWidgetButton(action: OpenCaptureIntent(mode: .write)) { Label("Write a Record", systemImage: "square.and.pencil") }
    }.displayName("Write a Record").description("Open a separate original editor in Tormie.")
  }
}
struct TormieVoiceControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "com.tormie.capture.voice") {
      ControlWidgetButton(action: StartSystemRecordingIntent()) { Label("Record Voice", systemImage: "mic") }
    }.displayName("Record Voice").description("Record original audio with a visible Live Activity.")
  }
}
@main struct TormieWidgets: WidgetBundle {
  var body: some Widget { TormieCaptureWidget(); TormieWriteControl(); TormieVoiceControl(); RecordingLiveActivity() }
}
