import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

struct RecordingLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
      let display = RecordingActivityDisplay(context)
      VStack(alignment: .leading, spacing: 12) {
        HStack(alignment: .center, spacing: 10) {
          display.mark.frame(width: 24)
          VStack(alignment: .leading, spacing: 3) {
            Text(display.title).font(.subheadline.weight(.semibold)).foregroundStyle(.white)
            Text(display.detail).font(.caption).foregroundStyle(.white.opacity(0.68))
          }
          Spacer(minLength: 10)
          display.elapsed.font(.title2.weight(.medium)).frame(width: 78, alignment: .trailing)
        }
        if display.canFinish {
          display.finishButton
        }
      }
      .padding(.horizontal, 16).padding(.vertical, 12)
      .activityBackgroundTint(Color(red: 0.13, green: 0.15, blue: 0.14))
      .activitySystemActionForegroundColor(.white)
      .widgetURL(display.url)
    } dynamicIsland: { context in
      let display = RecordingActivityDisplay(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 7) {
            display.mark
            Text(display.title).font(.subheadline.weight(.semibold)).lineLimit(1)
          }.padding(.leading, 5)
        }
        DynamicIslandExpandedRegion(.trailing) {
          display.elapsed.font(.title3.weight(.medium)).frame(width: 68, alignment: .trailing).padding(.trailing, 5)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 8) {
            Text(display.detail).font(.caption).foregroundStyle(.white.opacity(0.68))
              .frame(maxWidth: .infinity, alignment: .leading)
            if display.canFinish { display.finishButton }
          }.padding(.horizontal, 5).padding(.top, 5)
        }
      } compactLeading: {
        display.mark.accessibilityLabel(display.title)
      } compactTrailing: {
        display.elapsed.font(.caption2.weight(.semibold)).frame(width: 44, alignment: .trailing)
      } minimal: {
        display.mark.accessibilityLabel(display.title)
      }
      .widgetURL(display.url)
    }
  }
}

private struct RecordingActivityDisplay {
  let context: ActivityViewContext<RecordingActivityAttributes>
  init(_ context: ActivityViewContext<RecordingActivityAttributes>) { self.context = context }

  private var phase: String { context.isStale ? "stale" : context.state.phase }
  private var isChat: Bool { context.state.destination == .chat }
  var url: URL { SystemRecordingLink.url(id: context.attributes.sessionID) }
  var canFinish: Bool { phase == "recording" || phase == "paused" }
  var title: String {
    switch phase {
    case "recording": "Recording"
    case "paused": "Paused"
    case "saving": isChat ? "Attaching" : "Saving"
    case "saved": isChat ? "Attached" : "Saved"
    case "discarded": "Recording skipped"
    case "preparing": "Starting"
    default: "Recording ended"
    }
  }
  var detail: String {
    switch phase {
    case "saved": isChat ? "Chat draft" : "Notes · On this device"
    case "discarded": "No speech captured"
    case "stale", "draft": "Open Tormie to check the original"
    default: isChat ? "Adds to Chat draft" : "Saves to Notes"
    }
  }
  private var symbol: String {
    switch phase {
    case "recording": "waveform"
    case "paused": "pause.fill"
    case "saving", "preparing": "ellipsis"
    case "saved": "checkmark"
    default: "mic.slash"
    }
  }
  private var tint: Color {
    switch phase {
    case "recording": Color(red: 1, green: 0.52, blue: 0.45)
    case "paused": Color(red: 0.91, green: 0.73, blue: 0.51)
    case "saved": Color(red: 0.68, green: 0.83, blue: 0.73)
    default: Color.white.opacity(0.72)
    }
  }

  var mark: some View {
    Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(tint)
      .contentTransition(.symbolEffect(.replace))
  }

  @ViewBuilder var elapsed: some View {
    if phase == "recording" {
      let start = context.state.startedAt
      Text(timerInterval: start...start.addingTimeInterval(SystemRecordingState.maximumDuration), countsDown: false, showsHours: false)
        .monospacedDigit().contentTransition(.numericText(countsDown: false))
        .foregroundStyle(.white).lineLimit(1).multilineTextAlignment(.trailing)
    } else if let seconds = context.state.elapsed, seconds.isFinite {
      Text(Duration.seconds(Int(max(0, min(3600, seconds)))).formatted(.time(pattern: .minuteSecond)))
        .monospacedDigit().contentTransition(.numericText(countsDown: false))
        .foregroundStyle(.white.opacity(0.84)).lineLimit(1).fixedSize()
    }
  }

  var finishButton: some View {
    Button(intent: FinishSystemRecordingIntent(sessionID: context.attributes.sessionID)) {
      Label(isChat ? "Finish & Attach" : "Finish & Save", systemImage: "stop.fill")
        .font(.subheadline.weight(.semibold))
        .frame(maxWidth: .infinity, minHeight: 44)
        .foregroundStyle(.white)
        .background(.white.opacity(0.15), in: .capsule)
        .contentShape(.capsule)
    }
    .buttonStyle(.plain)
  }
}
