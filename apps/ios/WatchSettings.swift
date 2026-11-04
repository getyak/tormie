import SwiftUI

struct WatchSettings: View {
  let store: WorkspaceStore
  @State private var bridge = WatchPhoneBridge.shared
  var body: some View {
    Section("Apple Watch") {
      LabeledContent("Connection", value: bridge.connected ? "Connected to this account" : "Not connected")
      Button(bridge.connected ? "Refresh Watch Connection" : "Connect Apple Watch", systemImage: "applewatch") { bridge.connect() }
        .accessibilityIdentifier("watch-connect")
      Toggle("Live text with Doubao", isOn: Binding(get: { bridge.liveTextAllowed }, set: { bridge.setLiveText($0) }))
        .disabled(store.config?.voice?.liveCaptions != true)
        .accessibilityIdentifier("watch-live-text")
      Text("When enabled, new Watch recordings send audio through iPhone for a live preview and a final transcript. Original audio stays separate. Recovered recordings are not transcribed automatically.")
        .font(.footnote).foregroundStyle(.secondary)
      Text("Install Tormie using the Watch app on iPhone, then connect. Previously retained recordings sync only with their original account. Offline capture works for seven days after account verification.")
        .font(.footnote).foregroundStyle(.secondary)
      if store.config?.voice?.liveCaptions != true {
        Text("Live text is unavailable from the current service. Watch can still save original audio.")
          .font(.footnote).foregroundStyle(.secondary)
      }
      if bridge.pendingCount > 0 { Text("\(bridge.pendingCount) Watch recordings waiting to sync").font(.footnote).foregroundStyle(.secondary) }
      if let notice = bridge.notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
      if let error = bridge.error { Text(error).font(.footnote).foregroundStyle(.secondary) }
    }
  }
}
