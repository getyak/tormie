import SwiftUI
import UIKit

let settingsTint = Color(uiColor: UIColor { traits in
  traits.userInterfaceStyle == .dark
    ? UIColor(red: 0.65, green: 0.80, blue: 0.69, alpha: 1)
    : UIColor(red: 0.216, green: 0.353, blue: 0.294, alpha: 1)
})

/// Present the current value in the row. The native picker owns the checkmark,
/// accessible selection state and the scrollable list of choices.
struct SettingsChoice<Options: View>: View {
  let title: String
  let value: String
  @Binding var selection: String
  @ViewBuilder let options: () -> Options
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    LabeledContent {
      Menu {
        Picker(title, selection: $selection, content: options).pickerStyle(.inline)
      } label: {
        HStack(spacing: 8) {
          Text(value).multilineTextAlignment(.trailing)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
          Image(systemName: "chevron.down").font(.caption.weight(.medium)).accessibilityHidden(true)
        }
        .foregroundStyle(settingsTint)
        .frame(minHeight: 44).contentShape(Rectangle())
      }
      .menuOrder(.fixed)
      .accessibilityLabel(title)
      .accessibilityValue(value)
    } label: {
      Text(title)
    }
  }
}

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
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var close: () -> Void
  var body: some View {
    List {
      Section {
        NavigationLink { AccountSettings(store: store, close: close) } label: {
          HStack(spacing: 14) {
            if !typeSize.isAccessibilitySize {
              Image(systemName: "person.fill").font(.title2).foregroundStyle(settingsTint)
                .frame(width: 48, height: 48).background(settingsTint.opacity(0.11), in: Circle())
                .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
              Text(language.text(.iosAccount)).font(.headline)
              Text(store.session?.user.email ?? language.text(.iosSecurity))
                .font(.subheadline).foregroundStyle(liveReadingAnnotation).privacySensitive()
                .fixedSize(horizontal: false, vertical: true)
            }
          }.padding(.vertical, 6)
        }.accessibilityIdentifier("settings-account")
      }
      Section(language.text(.iosPersonal)) {
        NavigationLink { InterfaceLanguagePicker() } label: {
          LabeledContent {
            Text(language.name)
          } label: {
            SettingsRow(language.text(.languageUi), symbol: "globe")
          }
        }.accessibilityIdentifier("settings-interface-language")
        NavigationLink { AutomationSettings(store: store) } label: {
          SettingsRow(language.text(.settingsCapture), symbol: "clock.arrow.circlepath")
        }.accessibilityIdentifier("settings-automations")
        NavigationLink { AISettings(store: store) } label: {
          SettingsRow(language.text(.iosAi), symbol: "sparkles")
            .accessibilityHint(language.text(.iosAiDetail))
        }.accessibilityIdentifier("settings-ai")
        if store.config?.capabilities.unifiedCapabilities == true {
          NavigationLink { AccountConnectionsLibraryView(store: store) } label: {
            SettingsRow(language.text(.iosConnected), symbol: "link")
              .accessibilityHint(language.text(.iosServiceDetail))
          }.accessibilityIdentifier("settings-connect-apps")
        } else if store.config?.capabilities.mcpConnections == true {
          NavigationLink { AgentConnectionsView(store: store) } label: {
            SettingsRow(language.text(.iosServices), symbol: "link")
              .accessibilityHint(language.text(.iosMcp))
          }.accessibilityIdentifier("settings-connect-apps")
        }
        NavigationLink { CaptureSettings(store: store) } label: {
          SettingsRow(language.text(.iosCapture), symbol: "mic")
            .accessibilityHint(language.text(.iosCaptureDetail))
        }.accessibilityIdentifier("settings-capture")
      }
      Section(language.text(.iosApp)) {
        NavigationLink { DevicesSyncSettings(store: store) } label: {
          SettingsRow(language.text(.iosDevices), symbol: "iphone.and.arrow.forward")
            .accessibilityHint(language.text(.iosDeviceDetail))
        }.accessibilityIdentifier("settings-devices")
        NavigationLink { PrivacyAccountSettings(store: store, showsDone: false) } label: {
          SettingsRow(language.text(.iosPrivacy), symbol: "hand.raised")
            .accessibilityHint(language.text(.iosPrivacyDetail))
        }.accessibilityIdentifier("settings-privacy")
        NavigationLink { HelpSettings(store: store, close: close) } label: {
          SettingsRow(language.text(.iosHelp), symbol: "questionmark.circle")
            .accessibilityHint(language.text(.iosHelpDetail))
        }.accessibilityIdentifier("settings-help")
      }
    }.navigationTitle(language.text(.navSettings)).navigationBarTitleDisplayMode(.inline)
      .accessibilityIdentifier("settings-home")
      .settingsDone(isRoot: true)
  }
}

struct SettingsRow: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .title3) private var symbolWidth = 28.0
  let title: String
  let detail: String?
  let symbol: String
  init(_ title: String, detail: String? = nil, symbol: String) {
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
        if let detail {
          Text(detail).font(.footnote).foregroundStyle(liveReadingAnnotation)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
    }.padding(.vertical, detail == nil ? 0 : 4).frame(minHeight: 44)
      .accessibilityElement(children: .combine)
  }
}

struct SettingsScope: View {
  let title: String
  let detail: String
  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: 5) {
        Text(title).font(.headline).accessibilityAddTraits(.isHeader)
        Text(detail).font(.subheadline).foregroundStyle(liveReadingAnnotation)
      }.padding(.vertical, 3).listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 0, trailing: 4))
    }
  }
}

struct AISettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var body: some View {
    Form {
      SettingsScope(title: "Choose how Tormie helps", detail: "Review data processing and Agent access. Set up automatic replies in Automations.")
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
    }.navigationTitle(language.text(.iosAi)).navigationBarTitleDisplayMode(.inline).settingsDone()
  }
}

struct CaptureSettings: View {
  @Environment(\.interfaceLanguage) private var language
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
        NavigationLink { AutomationSettings(store: store) } label: {
          SettingsRow(language.text(.settingsCapture), detail: language.text(.autoReply), symbol: "bubble.left")
        }
      } footer: { Text("Original audio, transcripts and AI replies remain separate. Opening settings does not request transcription or AI work.") }
    }.navigationTitle(language.text(.iosCapture)).navigationBarTitleDisplayMode(.inline).settingsDone()
      .accessibilityIdentifier("capture-settings")
  }
}

struct DevicesSyncSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var isRoot = false
  var body: some View {
    Form {
      Section {
        NavigationLink { DeviceSettings(store: store) } label: {
          SettingsRow(language.text(.iosSignedInDevices), detail: language.text(.iosAccountSessionsAndRecent), symbol: "laptopcomputer.and.iphone")
        }.accessibilityIdentifier("settings-device-sessions")
      } footer: { Text(language.text(.iosSigningOutAnotherDevice)) }
      Section {
        if !store.pending.isEmpty {
          LabeledContent(language.text(.iosNotesWaiting), value: store.pending.count.formatted())
        }
        if !store.pendingMessages.isEmpty {
          LabeledContent(language.text(.iosMessagesWaiting), value: store.pendingMessages.count.formatted())
        }
        Button {
          Task { await store.refresh() }
        } label: {
          HStack(spacing: 10) {
            if store.refreshing { ProgressView() } else { Image(systemName: "arrow.triangle.2.circlepath") }
            Text(store.refreshing ? language.text(.iosSyncing) : language.text(.iosSyncNow))
          }
        }.disabled(store.refreshing || store.session == nil).accessibilityIdentifier("settings-sync")
        if let issue = store.syncIssue {
          Label(language.text(.iosSyncWillRetry), systemImage: "arrow.triangle.2.circlepath").foregroundStyle(.secondary)
          DisclosureGroup(language.text(.iosSyncDetails)) {
            Text(issue).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
          }
        } else if let date = store.lastSuccessfulSync {
          LabeledContent(language.text(.iosLastChecked)) {
            // The system relative style renders 0 secs, which reads like a debug value.
            TimelineView(.periodic(from: date, by: 30)) { timeline in
              Text(timeline.date.timeIntervalSince(date) < 60 ? language.text(.iosJustNow) : date.formatted(.relative(presentation: .numeric)))
            }
          }
        }
      } header: { Text(language.text(.iosSyncThisIphone)) }

      WatchSettings(store: store)
    }.navigationTitle(language.text(.iosDevices)).navigationBarTitleDisplayMode(.inline).settingsDone(isRoot: isRoot)
      .accessibilityIdentifier("devices-sync-settings")
  }
}

struct HelpSettings: View {
  @Environment(\.interfaceLanguage) private var language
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
        Link(destination: URL(string: "https://tormie.com/support/")!) { Label(language.text(.prefsContactSupport), systemImage: "questionmark.circle") }
        Link(destination: URL(string: "https://tormie.com/app-privacy/")!) { Label(language.text(.prefsPrivacyPolicy), systemImage: "hand.raised") }
      }
      Section("About Tormie") {
        LabeledContent("Version", value: version)
        LabeledContent("Service", value: URL(string: store.serverAddress)?.host ?? "Not available")
          .textSelection(.enabled)
      }
    }.navigationTitle(language.text(.iosHelp)).navigationBarTitleDisplayMode(.inline).settingsDone()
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
    }.workspaceList().navigationTitle(language.text(.languageUi)).navigationBarTitleDisplayMode(.inline)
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

private struct CaptureReplySection: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var body: some View {
      Section {
        Toggle(language.text(.autoReply), isOn: $store.aiAfterCapture)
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
  }
}

struct AutomationSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @State private var filter: String
  @State private var agents: [AgentIdentity] = []
  @State private var rows: [AutomationRow] = []
  @State private var loading = true
  @State private var failed = false
  @State private var requestID = UUID()

  init(store: WorkspaceStore, agentID: String = "") {
    self.store = store
    _filter = State(initialValue: agentID)
  }

  private struct AutomationRow: Identifiable {
    let agent: AgentIdentity
    let task: AgentSpaceTask
    var id: String { agent.id + "/" + task.id }
  }
  private var includesTormie: Bool { filter.isEmpty || filter == "tormie" }
  private var selected: AgentIdentity? { agents.first { $0.id == filter } }
  private var paused: Bool { store.onboarding.progress?.proactive?.enabled == false }
  private var visible: [AutomationRow] { rows.filter { filter.isEmpty || filter == $0.agent.id } }

  var body: some View {
    Form {
      if agents.count > 1 || !filter.isEmpty {
        Section {
          SettingsChoice(title: language.text(.autoFilter),
                         value: filter.isEmpty ? language.text(.autoAll) : (selected?.name ?? language.text(.autoLoading)),
                         selection: $filter) {
            Text(language.text(.autoAll)).tag("")
            ForEach(agents) { Text($0.name).tag($0.id) }
            if !filter.isEmpty && selected == nil { Text(language.text(.autoLoading)).tag(filter) }
          }
        }
      }
      if includesTormie {
        Section(language.text(.autoAccount)) {
          ProactiveControls(model: store.onboarding)
          if let error = store.onboarding.error {
            Text(error).foregroundStyle(.secondary)
            Button(language.text(.authRetry)) { Task { await refresh() } }
          }
        }
        CaptureReplySection(store: store)
        if store.config?.capabilities.sharedLibrary == true, let epoch = store.connectionOwnerEpoch {
          LibraryOrganizationSection(access: LibraryAccess(store: store, epoch: epoch), showAccess: false)
        }
      } else if paused {
        Text(language.text(.autoPause)).foregroundStyle(.secondary)
      }
      if selected?.isMac == true {
        Text(language.text(.autoMac))
      } else {
        if visible.contains(where: { $0.task.trigger == "note.created" }) {
          Section(language.text(.autoFollow)) { taskLinks(onSave: true) }
        }
        Section(language.text(.autoScheduled)) {
          taskLinks(onSave: false)
          if loading { ProgressView(language.text(.autoLoading)) }
          else if failed {
            Button { Task { await refresh() } } label: {
              Label(language.text(.autoRetry) + " " + language.text(.authRetry), systemImage: "arrow.clockwise")
            }
          } else if !visible.contains(where: { $0.task.trigger != "note.created" }) {
            Text(language.text(.autoEmpty)).foregroundStyle(.secondary)
          }
          if let agent = selected ?? agents.first(where: { $0.id == "tormie" }) {
            NavigationLink {
              AutomationTasks(store: store, agentID: agent.id)
            } label: {
              Label(language.text(.autoManage) + " · " + agent.name, systemImage: "calendar.badge.clock")
            }
          }
        }
      }
    }
    .navigationTitle(language.text(.settingsCapture)).navigationBarTitleDisplayMode(.inline)
    .accessibilityIdentifier("automation-settings")
    .onChange(of: store.connectionOwnerEpoch) { _, _ in agents = []; rows = []; filter = "" }
    .task(id: store.connectionOwnerEpoch) { await refresh() }
    .refreshable { await refresh() }
  }

  private func taskLinks(onSave: Bool) -> some View {
    ForEach(visible.filter { ($0.task.trigger == "note.created") == onSave }) { row in
      NavigationLink {
        AutomationTasks(store: store, agentID: row.agent.id, taskID: row.task.id)
      } label: {
        SettingsRow(row.task.title, detail: row.agent.name + " · " + status(row.task),
                    symbol: onSave ? "square.and.pencil" : "clock")
      }
    }
  }

  private func status(_ task: AgentSpaceTask) -> String {
    if task.ended == true { return language.text(.autoEnded) }
    if task.pendingReview == true { return language.text(.autoReview) }
    if paused || !task.enabled { return language.text(.autoPaused) }
    if let iso = task.nextRunAt, let next = RecordTimestamp.date(iso) {
      return next.formatted(date: .abbreviated, time: .shortened)
    }
    return language.text(.prefsOn)
  }

  private func refresh() async {
    let token = UUID()
    requestID = token
    loading = true
    failed = false
    guard let epoch = store.connectionOwnerEpoch, let client = store.client else {
      agents = []; rows = []; loading = false; failed = true; return
    }
    if store.config?.capabilities.onboarding == true {
      await store.onboarding.load(available: true, resolveEntry: false)
    }
    do {
      var list = try await client.agents()
      guard !Task.isCancelled, epoch == store.connectionOwnerEpoch, requestID == token else { return }
      let known = Set(list.map(\.id))
      list += store.conversationAgents.filter { $0.isMac && !known.contains($0.id) }
      agents = list
      if !filter.isEmpty && selected == nil { filter = "" }
      var result: [AutomationRow] = []
      var incomplete = false
      for agent in list where !agent.isMac {
        guard !Task.isCancelled, epoch == store.connectionOwnerEpoch, requestID == token else { return }
        do {
          let tasks = try await client.agentTasks(agentID: agent.id)
          result += tasks.map { AutomationRow(agent: agent, task: $0) }
        } catch { incomplete = true }
      }
      guard !Task.isCancelled, epoch == store.connectionOwnerEpoch, requestID == token else { return }
      rows = result.sorted { ($0.task.nextRunAt ?? "~") < ($1.task.nextRunAt ?? "~") }
      failed = incomplete
    } catch {
      guard !Task.isCancelled, epoch == store.connectionOwnerEpoch, requestID == token else { return }
      failed = true
    }
    loading = false
  }
}

private struct AutomationTasks: View {
  let store: WorkspaceStore
  let agentID: String
  var taskID: String? = nil
  @State private var model = AgentSpaceModel()
  @State private var draft: AgentTaskDraft?
  @Environment(\.interfaceLanguage) private var language

  var body: some View {
    Group {
      if let taskID, let task = model.tasks.first(where: { $0.id == taskID }), model.owner == store.identity {
        AgentTaskDetail(store: store, model: model, initial: task, agentID: agentID)
      } else if model.tasksReady || model.error != nil {
        ScrollView {
          AgentSpaceActivity(store: store, model: model, onEdit: { draft = $0 }).padding()
        }
      } else { ProgressView() }
    }
    .navigationTitle(language.text(.autoManage)).navigationBarTitleDisplayMode(.inline)
    .sheet(item: $draft) { AgentTaskEditor(model: model, initial: $0) }
    .task(id: store.connectionOwnerEpoch) {
      await model.openTaskReview(owner: store.identity, client: store.client, agentID: agentID)
    }
    .onChange(of: model.tasks.compactMap(\.card)) { _, _ in store.reconcileScheduleCards(model) }
  }
}
