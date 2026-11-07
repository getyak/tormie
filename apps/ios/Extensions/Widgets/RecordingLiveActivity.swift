import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

struct RecordingLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
      VStack(alignment: .leading, spacing: 10) {
        HStack { Label(label(context), systemImage: "mic").font(.headline); Spacer(); elapsed(context) }
        Text(context.isStale ? "Open Tormie to check your recording." : "Original audio").font(.caption).foregroundStyle(.secondary)
        if context.state.phase == "recording", !context.isStale {
          Button(intent: FinishSystemRecordingIntent(sessionID: context.attributes.sessionID)) { Text("Finish & Save").frame(maxWidth: .infinity, minHeight: 44) }
            .buttonStyle(.borderedProminent).tint(.primary)
        }
      }.padding(14).widgetURL(SystemRecordingLink.url(id: context.attributes.sessionID))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Label(label(context), systemImage: "mic").font(.headline) }
        DynamicIslandExpandedRegion(.trailing) { elapsed(context) }
        DynamicIslandExpandedRegion(.bottom) {
          if context.state.phase == "recording", !context.isStale {
            Button(intent: FinishSystemRecordingIntent(sessionID: context.attributes.sessionID)) {
              Text("Finish & Save").frame(maxWidth: .infinity, minHeight: 44)
            }.buttonStyle(.bordered)
          } else { Text(label(context)).font(.caption) }
        }
      } compactLeading: { Image(systemName: context.isStale ? "mic.slash" : "mic").accessibilityLabel(label(context))
      } compactTrailing: { elapsed(context).font(.caption.monospacedDigit())
      } minimal: { Image(systemName: context.isStale ? "mic.slash" : "mic").accessibilityLabel(label(context)) }
        .widgetURL(SystemRecordingLink.url(id: context.attributes.sessionID))
    }
  }
  private func label(_ context: ActivityViewContext<RecordingActivityAttributes>) -> String {
    if context.isStale { return "Check Recording" }
    switch context.state.phase {
    case "recording": return "Recording"
    case "preparing": return "Starting microphone"
    case "saved": return "Saved on This Device"
    default: return "Recording Stopped"
    }
  }
  @ViewBuilder private func elapsed(_ context: ActivityViewContext<RecordingActivityAttributes>) -> some View {
    if context.state.phase == "recording", !context.isStale {
      Text(context.state.startedAt, style: .timer).monospacedDigit().fixedSize()
    } else { Image(systemName: context.state.phase == "saved" ? "checkmark" : "mic.slash") }
  }
}
