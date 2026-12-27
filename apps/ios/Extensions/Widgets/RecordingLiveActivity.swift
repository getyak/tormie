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
            Text(LocalizedStringKey(display.title)).font(.subheadline.weight(.semibold)).foregroundStyle(.white)
            Text(LocalizedStringKey(display.detail)).font(.caption).foregroundStyle(.white.opacity(0.68))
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
            Text(LocalizedStringKey(display.title)).font(.subheadline.weight(.semibold)).lineLimit(1)
          }.padding(.leading, 5)
        }
        DynamicIslandExpandedRegion(.trailing) {
          display.elapsed.font(.title3.weight(.medium)).frame(width: 68, alignment: .trailing).padding(.trailing, 5)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 8) {
            Text(LocalizedStringKey(display.detail)).font(.caption).foregroundStyle(.white.opacity(0.68))
              .frame(maxWidth: .infinity, alignment: .leading)
            if display.canFinish { display.finishButton }
          }.padding(.horizontal, 5).padding(.top, 5)
        }
      } compactLeading: {
        display.mark.accessibilityLabel(Text(LocalizedStringKey(display.title)))
      } compactTrailing: {
        display.elapsed.font(.caption2.weight(.semibold)).frame(width: 44, alignment: .trailing)
      } minimal: {
        display.mark.accessibilityLabel(Text(LocalizedStringKey(display.title)))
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
  private var isWriting: Bool { context.state.destination == .writing }
  private var attaching: Bool { isChat || isWriting }
  var url: URL { SystemRecordingLink.url(id: context.attributes.sessionID) }
  var canFinish: Bool { phase == "recording" || phase == "paused" }
  var title: String {
    switch phase {
    case "recording": "Recording"
    case "paused": "Paused"
    case "saving": attaching ? "Attaching" : "Saving"
    case "saved": attaching ? "Attached" : "Saved"
    case "discarded": "Recording skipped"
    case "preparing": "Starting"
    default: "Recording ended"
    }
  }
  var detail: String {
    switch phase {
    case "saved": isWriting ? "Note draft" : isChat ? "Chat draft" : "Notes · On this device"
    case "discarded": "No speech captured"
    case "stale", "draft": "Open Tormie to check the original"
    default: isWriting ? "Adds to note draft" : isChat ? "Adds to Chat draft" : "Saves to Notes"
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
      Label(attaching ? LocalizedStringKey("Finish & Attach") : "Finish & Save", systemImage: "stop.fill")
        .font(.subheadline.weight(.semibold))
        .frame(maxWidth: .infinity, minHeight: 44)
        .foregroundStyle(.white)
        .background(.white.opacity(0.15), in: .capsule)
        .contentShape(.capsule)
    }
    .buttonStyle(.plain)
  }
}

struct AgentActivityLine: View {
  let state: AgentActivityAttributes.ContentState
  let stale: Bool
  var scheduled: Bool { state.phase == .scheduled }
  var symbol: String { scheduled ? "calendar" : state.phase == .ready ? "bubble.left.fill" : "ellipsis.bubble" }
  var title: LocalizedStringKey {
    if stale { return scheduled ? "Scheduled time" : "Check for a reply" }
    switch state.phase {
    case .scheduled: return "Next plan"
    case .working: return "Preparing a reply"
    case .ready: return "Reply ready"
    }
  }
  var mark: some View {
    Image(systemName: symbol).foregroundStyle(Color(red: 0.65, green: 0.86, blue: 0.74))
      .contentTransition(.symbolEffect(.replace)).accessibilityLabel(Text(title))
  }
  @ViewBuilder var detail: some View {
    if scheduled && !stale {
      Text(timerInterval: state.date.addingTimeInterval(-300)...state.date, countsDown: true, showsHours: false)
        .monospacedDigit().multilineTextAlignment(.trailing).frame(width: 58)
    } else if scheduled || state.phase == .ready {
      Text(state.date, style: .time).monospacedDigit()
    }
  }
  var body: some View {
    HStack(spacing: 12) {
      mark.accessibilityHidden(true)
      Text(title).font(.headline)
      Spacer(minLength: 2)
      detail.font(.body.weight(.medium))
    }.foregroundStyle(.white).padding(18)
  }
}

struct AgentLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: AgentActivityAttributes.self) { context in
      AgentActivityLine(state: context.state, stale: context.isStale)
        .activityBackgroundTint(Color(red: 0.11, green: 0.15, blue: 0.13))
        .widgetURL(context.attributes.destination.url)
    } dynamicIsland: { context in
      let line = AgentActivityLine(state: context.state, stale: context.isStale)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { line.mark.padding(.leading, 6) }
        DynamicIslandExpandedRegion(.trailing) { line.detail.padding(.trailing, 6) }
        DynamicIslandExpandedRegion(.bottom) {
          HStack {
            Text(line.title).font(.headline)
            Spacer()
            if line.scheduled && !context.isStale { Text(context.state.date, style: .time).foregroundStyle(.secondary) }
          }.padding(.horizontal, 6).padding(.vertical, 4)
        }
      } compactLeading: {
        line.mark
      } compactTrailing: {
        if line.scheduled && !context.isStale {
          Text(timerInterval: context.state.date.addingTimeInterval(-300)...context.state.date, countsDown: true, showsHours: false)
            .font(.caption2.monospacedDigit()).frame(width: 36)
        } else if context.state.phase == .ready {
          Image(systemName: "checkmark").font(.caption)
        }
      } minimal: {
        line.mark
      }.widgetURL(context.attributes.destination.url)
    }
  }
}
