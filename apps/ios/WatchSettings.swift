import SwiftUI

struct WatchSettings: View {
  @Environment(\.interfaceLanguage) private var language
  let store: WorkspaceStore
  @State private var bridge = WatchPhoneBridge.shared
  var body: some View {
    let paired = bridge.connectionState != .unpaired && bridge.connectionState != .unsupported
    Section {
      LabeledContent(language.text(.iosWatchConnection), value: bridge.connectionState.localizedTitle(language: language))
        .accessibilityIdentifier("watch-connection-status")
      if paired {
        Text(language.text(.iosWatchLiveTextNote))
          .font(.footnote).foregroundStyle(.secondary)
      }
      if bridge.connectionState == .offline || bridge.connectionState == .needsAttention || bridge.pendingCount > 0 {
        Button(language.text(.iosWatchRetryConnection), systemImage: "arrow.clockwise") { bridge.retryConnection() }
          .accessibilityIdentifier("watch-retry-connection")
      }
      if paired && store.config?.voice?.liveCaptions != true {
        Text(language.text(.iosWatchLiveUnavailable))
          .font(.footnote).foregroundStyle(.secondary)
      }
      if bridge.pendingCount > 0 { Text(language.text(.iosWatchRecordingsWaiting).replacingOccurrences(of: "{count}", with: "\(bridge.pendingCount)")).font(.footnote).foregroundStyle(.secondary) }
      if let notice = bridge.notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
      if let error = bridge.error { Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary) }
    } header: {
      Text("Apple Watch")
    } footer: {
      Text(bridge.connectionState.localizedGuidance(language: language))
    }.onAppear { bridge.refreshConnection() }
  }
}
