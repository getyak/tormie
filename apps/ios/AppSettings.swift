import SwiftUI
import UIKit

let settingsTint = Color(uiColor: UIColor { traits in
  traits.userInterfaceStyle == .dark
    ? UIColor(red: 0.65, green: 0.80, blue: 0.69, alpha: 1)
    : UIColor(red: 0.216, green: 0.353, blue: 0.294, alpha: 1)
})

/// Retiring the whole navigation stack also retires secure fields and open reviews.
struct LiveSettings: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      SettingsHome(store: store, close: { dismiss() })
    }.id(store.connectionOwnerEpoch)
      .environment(\.closeSettings, { dismiss() })
      .tint(settingsTint)
  }
}

private struct SettingsHome: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var close: () -> Void
  var body: some View {
    List {
      Section {
        NavigationLink { AccountSettings(store: store, close: close) } label: {
          SettingsRow(language.text(.iosAccount), detail: store.session?.user.email ?? language.text(.iosSecurity), symbol: "person.crop.circle")
        }.accessibilityIdentifier("settings-account")
      }
      Section(language.text(.iosPersonal)) {
        NavigationLink { InterfaceLanguagePicker() } label: {
          SettingsRow(language.text(.languageUi), detail: language.name, symbol: "globe")
        }.accessibilityIdentifier("settings-interface-language")
        NavigationLink { AISettings(store: store) } label: {
          SettingsRow(language.text(.iosAi), detail: language.text(.iosAiDetail), symbol: "sparkles")
        }.accessibilityIdentifier("settings-ai")
        if store.config?.capabilities.unifiedCapabilities == true {
          NavigationLink { AccountConnectionsLibraryView(store: store) } label: {
            SettingsRow(language.text(.iosConnected), detail: language.text(.iosServiceDetail), symbol: "link")
          }.accessibilityIdentifier("settings-connect-apps")
        } else if store.config?.capabilities.mcpConnections == true {
          NavigationLink { AgentConnectionsView(store: store) } label: {
            SettingsRow(language.text(.iosServices), detail: language.text(.iosMcp), symbol: "link")
          }.accessibilityIdentifier("settings-connect-apps")
        }
        NavigationLink { CaptureSettings(store: store) } label: {
          SettingsRow(language.text(.iosCapture), detail: language.text(.iosCaptureDetail), symbol: "mic")
        }.accessibilityIdentifier("settings-capture")
      }
      Section(language.text(.iosApp)) {
        NavigationLink { DevicesSyncSettings(store: store) } label: {
          SettingsRow(language.text(.iosDevices), detail: language.text(.iosDeviceDetail), symbol: "iphone.and.arrow.forward")
        }.accessibilityIdentifier("settings-devices")
        NavigationLink { PrivacyAccountSettings(store: store, showsDone: false) } label: {
          SettingsRow(language.text(.iosPrivacy), detail: language.text(.iosPrivacyDetail), symbol: "hand.raised")
        }.accessibilityIdentifier("settings-privacy")
        NavigationLink { HelpSettings(store: store, close: close) } label: {
          SettingsRow(language.text(.iosHelp), detail: language.text(.iosHelpDetail), symbol: "questionmark.circle")
        }.accessibilityIdentifier("settings-help")
      }
    }.listStyle(.insetGrouped)
      .navigationTitle(language.text(.navSettings)).navigationBarTitleDisplayMode(.large)
      .accessibilityIdentifier("settings-home")
      .settingsDone()
  }
}

struct SettingsRow: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .title3) private var symbolWidth = 28.0
  let title: String
  let detail: String
  let symbol: String
  init(_ title: String, detail: String, symbol: String) {
    self.title = title; self.detail = detail; self.symbol = symbol
  }
  var body: some View {
    HStack(alignment: .center, spacing: 14) {
      if !typeSize.isAccessibilitySize {
        Image(systemName: symbol).font(.title3).foregroundStyle(settingsTint)
          .frame(width: symbolWidth).accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 4) {
        Text(title).font(.body).foregroundStyle(.primary)
          .fixedSize(horizontal: false, vertical: true)
        Text(detail).font(.caption).foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
      }
    }.padding(.vertical, 5).frame(minHeight: 44)
      .accessibilityElement(children: .combine)
  }
}

struct SettingsScope: View {
  let title: String
  let detail: String
  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: 5) {
        Text(title).font(.subheadline.weight(.medium))
        Text(detail).font(.footnote).foregroundStyle(.secondary)
      }.padding(.vertical, 3)
    }
  }
}

struct AISettings: View {
  @Bindable var store: WorkspaceStore
  var body: some View {
    Form {
      SettingsScope(title: "Choose how Tormie helps", detail: "Reply preferences, data processing and Agent access are separate choices.")
      Section {
        Toggle("Brief AI reply after saving", isOn: $store.aiAfterCapture)
          .disabled(!store.aiProcessingAllowed && !store.aiAfterCapture)
          .onChange(of: store.aiAfterCapture) { _, value in
            UserDefaults.standard.set(value, forKey: "tormie.live.capture-ai")
          }.accessibilityIdentifier("settings-capture-ai")
        if !store.aiProcessingAllowed {
          NavigationLink { PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false) } label: {
            Label("Review AI processing", systemImage: "hand.raised")
          }
          Text(store.aiAfterCapture
            ? "Your reply preference is on, but replies are paused until AI processing is allowed. You can turn this preference off here."
            : store.processingPrivacy == nil ? "Processing permission has not been checked. Review it before enabling replies." : "Allow AI processing before enabling replies.")
            .font(.footnote).foregroundStyle(.secondary)
        }
      } header: { Text("After you save · This iPhone") } footer: {
        Text("Applies to new captures on this device. Your original is saved first. Queued captures keep their saved choice; imports never request a reply automatically.")
      }
      if store.config?.capabilities.unifiedCapabilities == true {
        Section {
          NavigationLink { ConnectAgentPicker(store: store) } label: {
            SettingsRow("Agent access", detail: "Choose an Agent, then review its notes, tools and Skills", symbol: "person.crop.circle.badge.checkmark")
          }.accessibilityIdentifier("settings-agent-access")
          NavigationLink { CapabilitySettingsView(store: store) } label: {
            SettingsRow("Shared setup", detail: "Defaults for Agents that choose to use them", symbol: "square.stack")
          }.accessibilityIdentifier("settings-capabilities")
        } header: { Text("Tools, notes & Skills") } footer: {
          Text("Connecting an app does not grant Agent access. Selecting a Skill does not grant its required tools. Review automatic calls separately for each tool.")
        }
      } else {
        Section {
          NavigationLink { AgentNoteAccessView(store: store, agentID: "tormie") } label: {
            SettingsRow("Tormie’s note access", detail: "Review this Agent’s note scope and read tools", symbol: "doc.text.magnifyingglass")
          }
        } footer: { Text("These choices belong to this Agent. They do not change account processing consent.") }
      }
      Section {
        NavigationLink { PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false) } label: {
          SettingsRow("Providers & processing", detail: "Review providers and account-wide consent", symbol: "hand.raised")
        }.accessibilityIdentifier("settings-processing")
      } footer: { Text("Turning processing on permits the disclosed provider to process data. It does not grant access to your whole note library or enable external tools.") }
    }.navigationTitle("AI & permissions").navigationBarTitleDisplayMode(.inline).settingsDone()
  }
}

struct CaptureSettings: View {
  @Bindable var store: WorkspaceStore
  var body: some View {
    Form {
      SettingsScope(title: "Capture on this iPhone", detail: "Arrange your recording shortcuts here. AI replies and account processing permissions are managed separately.")
      CaptureShortcutSettings()
      Section {
        Toggle("Transcribe new voice recordings", isOn: $store.transcribeNewVoice)
          .disabled(!store.canQueueVoiceTranscription && !store.transcribeNewVoice)
          .onChange(of: store.transcribeNewVoice) { _, value in
            UserDefaults.standard.set(value, forKey: "tormie.voice.transcribe")
          }.accessibilityIdentifier("settings-voice-transcription")
        if !store.canTranscribeVoice {
          Text("Transcription requires account consent and a supported voice provider. Original audio can still be saved.")
            .font(.footnote).foregroundStyle(.secondary)
        }
      } header: { Text("New voice recordings · This iPhone") } footer: {
        Text("Uses the existing transcription choice for new recordings and chat voice sends. Saved or queued originals keep their own choice. Watch recording behavior is shown in Devices & sync.")
      }
      SystemCaptureSettings(store: store)
      RecordReminderSettings(store: store)
      Section {
        NavigationLink { PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false) } label: {
          SettingsRow("Audio transcription", detail: "Provider and account-wide processing consent", symbol: "waveform")
        }.accessibilityIdentifier("capture-processing")
        NavigationLink { AISettings(store: store) } label: {
          SettingsRow("Replies after saving", detail: "Choose whether new captures request a brief reply", symbol: "bubble.left")
        }
      } footer: { Text("Original audio, transcripts and AI replies remain separate. Opening settings does not request transcription or AI work.") }
    }.navigationTitle("Capture & voice").navigationBarTitleDisplayMode(.inline).settingsDone()
      .accessibilityIdentifier("capture-settings")
  }
}

struct DevicesSyncSettings: View {
  @Bindable var store: WorkspaceStore
  var body: some View {
    Form {
      Section {
        NavigationLink { DeviceSettings(store: store) } label: {
          SettingsRow("Signed-in devices", detail: "Account sessions and recent sign-ins", symbol: "desktopcomputer.and.iphone")
        }.accessibilityIdentifier("settings-device-sessions")
      } footer: { Text("Signing out another device affects that session. This iPhone stays signed in.") }
      Section {
        LabeledContent("Notes waiting on this iPhone", value: String(store.pending.count))
        LabeledContent("Messages waiting on this iPhone", value: String(store.pendingMessages.count))
        Button {
          Task { await store.refresh() }
        } label: {
          HStack(spacing: 10) {
            if store.refreshing { ProgressView() }
            Text(store.refreshing ? "Syncing…" : "Sync now")
          }
        }.disabled(store.refreshing || store.session == nil).accessibilityIdentifier("settings-sync")
        if let issue = store.syncIssue {
          Label("Sync will retry", systemImage: "arrow.triangle.2.circlepath").foregroundStyle(.secondary)
          DisclosureGroup("Sync details") {
            Text(issue).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
          }
        } else if let date = store.lastSuccessfulSync {
          LabeledContent("Last checked") {
            // The system relative style renders 0 secs, which reads like a debug value.
            TimelineView(.periodic(from: date, by: 30)) { timeline in
              Text(timeline.date.timeIntervalSince(date) < 60 ? "Just now" : date.formatted(.relative(presentation: .numeric)))
            }
          }
        }
      } header: { Text("Sync · This iPhone") }

      WatchSettings(store: store)
    }.navigationTitle("Devices & sync").navigationBarTitleDisplayMode(.inline).settingsDone()
      .accessibilityIdentifier("devices-sync-settings")
  }
}

struct HelpSettings: View {
  @Bindable var store: WorkspaceStore
  var close: () -> Void
  var body: some View {
    Form {
      if store.config?.capabilities.onboarding == true {
        Section {
          Button(store.onboarding.busy ? "Opening guide…" : "Open Tormie’s guide") {
            let epoch = store.connectionOwnerEpoch, guide = store.onboarding
            Task {
              guard epoch != nil, store.connectionOwnerEpoch == epoch else { return }
              let opened = await guide.restart()
              guard store.connectionOwnerEpoch == epoch else { return }
              if opened { close() }
            }
          }.disabled(store.onboarding.busy || store.onboarding.loading || store.onboarding.progress == nil)
          if store.onboarding.loading { ProgressView("Loading guide…") }
          if let error = store.onboarding.error { Text(error).font(.footnote).foregroundStyle(.secondary) }
          if store.onboarding.progress == nil && !store.onboarding.loading {
            Button("Retry guide") {
              let epoch = store.connectionOwnerEpoch, guide = store.onboarding
              Task {
                guard epoch != nil, store.connectionOwnerEpoch == epoch else { return }
                await guide.load(available: true, resolveEntry: false)
              }
            }.accessibilityIdentifier("settings-retry-guide")
          }
        } header: { Text("Getting started") } footer: { Text("Return to the conversation guide. Your records and connections stay in place.") }
      }
      Section("Help") {
        Link(destination: URL(string: "https://tormie.com/support/")!) { Label("Contact support", systemImage: "questionmark.circle") }
        Link(destination: URL(string: "https://tormie.com/app-privacy/")!) { Label("Privacy policy", systemImage: "hand.raised") }
      }
      Section("About Tormie") {
        LabeledContent("Version", value: version)
        LabeledContent("Service", value: URL(string: store.serverAddress)?.host ?? "Not available")
          .textSelection(.enabled)
      }
    }.navigationTitle("Help & about").navigationBarTitleDisplayMode(.inline).settingsDone()
      .task(id: store.connectionOwnerEpoch) {
        guard store.connectionOwnerEpoch != nil, store.config?.capabilities.onboarding == true,
          store.onboarding.progress == nil, !store.onboarding.loading else { return }
        await store.onboarding.load(available: true, resolveEntry: false)
      }
  }
  private var version: String {
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "Not available"
    guard let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String else { return version }
    return version + " (" + build + ")"
  }
}

extension EnvironmentValues {
  @Entry var interfaceLanguage = InterfaceLanguage.resolve("system")
  @Entry var interfacePreference: Binding<String> = .constant("system")
}

struct WorkspaceLanguage: ViewModifier {
  @AppStorage private var choice: String
  @Environment(\.locale) private var systemLocale
  init(owner: String) {
    _choice = AppStorage(wrappedValue: "system", "tormie.interface.v1." + owner)
  }
  func body(content: Content) -> some View {
    let _ = systemLocale
    content.environment(\.interfaceLanguage, .resolve(choice))
      .environment(\.interfacePreference, $choice)
  }
}

private struct InterfaceLanguagePicker: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.interfacePreference) private var preference
  @State private var previous: String?

  var body: some View {
    List {
      Section {
        option("system", language.text(.languageSystem) + " · " + InterfaceLanguage.resolve("system").name)
        ForEach(InterfaceLanguage.allCases, id: \.rawValue) { item in
          option(item.rawValue, item.name)
        }
      } footer: { Text(language.text(.languagePreview)) }
      if let previous {
        Button(InterfaceLanguage.resolve(previous).text(.languageBack)) {
          preference.wrappedValue = previous
          self.previous = nil
        }
      }
    }.navigationTitle(language.text(.languageUi)).navigationBarTitleDisplayMode(.inline)
  }

  private func option(_ code: String, _ label: String) -> some View {
    let selected = preference.wrappedValue == code
    return Button {
      guard !selected else { return }
      previous = preference.wrappedValue
      preference.wrappedValue = code
    } label: {
      HStack {
        Text(label).foregroundStyle(.primary)
        Spacer()
        if selected { Image(systemName: "checkmark") }
      }.contentShape(Rectangle())
    }.accessibilityAddTraits(selected ? .isSelected : [])
      .accessibilityIdentifier("interface-language-" + code)
  }
}
