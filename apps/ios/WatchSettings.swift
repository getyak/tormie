import SwiftUI

struct WatchSettings: View {
  let store: WorkspaceStore
  @State private var bridge = WatchPhoneBridge.shared
  var body: some View {
    Section("Apple Watch") {
      LabeledContent("Connection", value: bridge.connectionState.title)
        .accessibilityIdentifier("watch-connection-status")
      Text(bridge.connectionState.guidance)
        .font(.footnote).foregroundStyle(.secondary)
      Text("Live text is on automatically. New Watch recordings use Doubao through iPhone for live words and a final transcript. Original audio stays separate. Recovered recordings are not transcribed automatically.")
        .font(.footnote).foregroundStyle(.secondary)
      if bridge.connectionState == .offline || bridge.connectionState == .needsAttention || bridge.pendingCount > 0 {
        Button("Retry connection and sync", systemImage: "arrow.clockwise") { bridge.retryConnection() }
          .accessibilityIdentifier("watch-retry-connection")
      }
      if store.config?.voice?.liveCaptions != true {
        Text("Live text is unavailable from the current service. Watch can still save original audio.")
          .font(.footnote).foregroundStyle(.secondary)
      }
      if bridge.pendingCount > 0 { Text("\(bridge.pendingCount) Watch recordings waiting to sync").font(.footnote).foregroundStyle(.secondary) }
      if let notice = bridge.notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
      if let error = bridge.error { Text(error).font(.footnote).foregroundStyle(.secondary) }
    }.onAppear { bridge.refreshConnection() }
  }
}
