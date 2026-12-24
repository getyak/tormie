import SwiftUI
import WidgetKit
import AppIntents

private extension Color {
  static let fern = Color(red: 0.28, green: 0.54, blue: 0.42)
}

private extension SystemCaptureMode {
  var symbol: String {
    switch self {
    case .voice: "waveform"
    case .write: "square.and.pencil"
    case .search: "magnifyingglass"
    case .attachment: "paperclip"
    }
  }
  var label: LocalizedStringKey {
    switch self {
    case .voice: "Record voice"
    case .write: "Write"
    case .search: "Search"
    case .attachment: "Attach"
    }
  }
}

struct CaptureConfiguration: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Quick Capture"
  @Parameter(title: "First action", default: .voice) var first: SystemCaptureMode
}
struct CaptureWidgetEntry: TimelineEntry { let date: Date; let first: SystemCaptureMode }
struct CaptureWidgetProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> CaptureWidgetEntry { .init(date: .now, first: .voice) }
  func snapshot(for configuration: CaptureConfiguration, in context: Context) async -> CaptureWidgetEntry {
    .init(date: .now, first: configuration.first)
  }
  func timeline(for configuration: CaptureConfiguration, in context: Context) async -> Timeline<CaptureWidgetEntry> {
    Timeline(entries: [await snapshot(for: configuration, in: context)], policy: .never)
  }
}
struct CaptureWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let first: SystemCaptureMode
  var body: some View {
    let modes = [first] + [SystemCaptureMode.write, .voice, .attachment, .search].filter { $0 != first }
    Group {
      if family == .accessoryCircular {
        Image(systemName: first.symbol).font(.title2).accessibilityLabel(Text(first.label)).widgetURL(first.url)
      } else if family == .accessoryRectangular {
        Label(first.label, systemImage: first.symbol).font(.headline).widgetURL(first.url)
      } else {
        HStack(spacing: 18) {
          column(modes[0], modes[1])
          if family == .systemMedium {
            column(modes[2], modes[3])
          }
        }
      }
    }.tint(.primary).containerBackground(.background, for: .widget)
  }
  private func column(_ top: SystemCaptureMode, _ bottom: SystemCaptureMode) -> some View {
    VStack(spacing: 6) {
      item(top)
      item(bottom)
    }
  }
  private func item(_ mode: SystemCaptureMode) -> some View {
    Link(destination: mode.url) {
      HStack(spacing: 8) {
        Image(systemName: mode.symbol).font(.body.weight(.medium))
          .foregroundStyle(mode == first ? Color.fern : Color.primary)
          .frame(width: 30, height: 30)
          .background(mode == first ? Color.fern.opacity(0.14) : Color.primary.opacity(0.055), in: Circle())
          .widgetAccentable(mode == first)
        Text(mode.label).foregroundStyle(.primary).font(.subheadline.weight(.medium)).lineLimit(2).minimumScaleFactor(0.8)
      }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading).contentShape(Rectangle())
    }
  }
}
struct TormieCaptureWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "com.tormie.capture", intent: CaptureConfiguration.self, provider: CaptureWidgetProvider()) {
      CaptureWidgetView(first: $0.first)
    }
    .configurationDisplayName("Quick Capture").description("Choose the action you use most.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
  }
}

enum UpdateFocus: String, AppEnum {
  case plans, replies
  static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Show")
  static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.plans: "Next plan", .replies: "Unread replies"]
}
struct UpdateConfiguration: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Agent updates"
  @Parameter(title: "Show", default: .plans) var focus: UpdateFocus
}
struct UpdateEntry: TimelineEntry {
  let date: Date
  let focus: UpdateFocus
  let glance: AgentGlance?
}
struct UpdateProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> UpdateEntry { .init(date: .now, focus: .plans, glance: nil) }
  func snapshot(for configuration: UpdateConfiguration, in context: Context) async -> UpdateEntry {
    .init(date: .now, focus: configuration.focus, glance: try? SystemCaptureJournal.live().readGlance())
  }
  func timeline(for configuration: UpdateConfiguration, in context: Context) async -> Timeline<UpdateEntry> {
    let entry = await snapshot(for: configuration, in: context)
    let dates = entry.focus == .plans ? Set(entry.glance?.upcoming(at: entry.date).map(\.date) ?? []).sorted() : []
    let changes = dates.map { UpdateEntry(date: $0, focus: entry.focus, glance: entry.glance) }
    return Timeline(entries: [entry] + changes, policy: .after(entry.date.addingTimeInterval(3600)))
  }
}
struct UpdateView: View {
  @Environment(\.widgetFamily) private var family
  let entry: UpdateEntry
  private var plans: [AgentGlance.Plan] { entry.glance?.upcoming(at: entry.date) ?? [] }
  private var schedule: Bool { entry.focus == .plans }
  private var destination: AgentDestination? { schedule ? plans.first?.destination : entry.glance?.latestReply }
  private var compact: Bool { family == .accessoryRectangular }
  var body: some View {
    VStack(alignment: .leading, spacing: compact ? 3 : 6) {
      Label(schedule ? LocalizedStringKey("Next plan") : "Unread replies", systemImage: schedule ? "calendar" : "bubble.left")
        .font(.caption.weight(.semibold)).foregroundStyle(compact ? Color.primary : .fern).widgetAccentable()
      if !compact { Spacer(minLength: 0) }
      if schedule, let plan = plans.first {
        HStack(spacing: 5) {
          if compact { Text(plan.date, format: .dateTime.month().day()).font(.caption) }
          Text(plan.date, style: .time).font(compact ? .headline : .title.weight(.medium)).monospacedDigit()
        }
        if !compact {
          Text(plan.date, format: .dateTime.weekday().month().day()).font(.subheadline).foregroundStyle(.secondary)
          if let title = plan.title { Text(title).font(.subheadline.weight(.medium)).lineLimit(2).privacySensitive() }
        }
      } else if !schedule, let glance = entry.glance, glance.unread > 0 {
        Text(glance.unread, format: .number).font(compact ? .headline : .largeTitle.weight(.medium)).monospacedDigit()
        if !compact, let date = glance.replyDate {
          HStack(spacing: 4) {
            Text("Latest")
            if Calendar.current.isDate(date, inSameDayAs: entry.date) { Text(date, style: .time) }
            else { Text(date, format: .dateTime.month().day()) }
          }.font(.subheadline).foregroundStyle(.secondary)
        }
      } else {
        Text(entry.glance == nil ? LocalizedStringKey("Open Tormie") : schedule ? "No upcoming plans" : "All caught up")
          .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
      }
    }
    .lineLimit(1).minimumScaleFactor(0.76)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .privacySensitive()
    .widgetURL(destination?.url ?? (schedule ? URL(string: "tormie://plans") : nil))
    .containerBackground(.background, for: .widget)
  }
}
struct AgentUpdatesWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: AgentGlance.widgetKind, intent: UpdateConfiguration.self, provider: UpdateProvider()) {
      UpdateView(entry: $0)
    }
    .configurationDisplayName("Agent updates").description("See the next scheduled plan or records with unread replies.")
    .supportedFamilies([.systemSmall, .accessoryRectangular])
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
struct TormieSearchControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "com.tormie.capture.search") {
      ControlWidgetButton(action: OpenCaptureIntent(mode: .search)) { Label("Search Records", systemImage: "magnifyingglass") }
    }.displayName("Search Records")
  }
}
@main struct TormieWidgets: WidgetBundle {
  var body: some Widget {
    TormieCaptureWidget()
    AgentUpdatesWidget()
    TormieWriteControl()
    TormieVoiceControl()
    TormieSearchControl()
    RecordingLiveActivity()
    AgentLiveActivity()
  }
}
