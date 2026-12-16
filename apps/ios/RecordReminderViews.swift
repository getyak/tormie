import SwiftUI

struct ReminderEditorTarget: Identifiable {
  var id = UUID()
  let account: SystemCaptureAccount
  let recordID: String
  let version: Int
  var fireAt = Date().addingTimeInterval(3600)
  var sound = false
}
struct RecordReminderEditor: View {
  let target: ReminderEditorTarget
  @State private var reminders = RecordReminders.shared
  @State private var date: Date
  @State private var sound: Bool
  @State private var saving = false
  @State private var error: String?
  @Environment(\.dismiss) private var dismiss
  init(target: ReminderEditorTarget) {
    self.target = target; _date = State(initialValue: target.fireAt); _sound = State(initialValue: target.sound)
  }
  var body: some View {
    NavigationStack {
      Form {
        Section {
          DatePicker("Remind me", selection: $date, in: Date()..., displayedComponents: [.date, .hourAndMinute])
          Toggle("Play sound", isOn: $sound)
          Text("Tormie will remind you about this version. The notification hides your original text.")
            .font(.footnote).foregroundStyle(.secondary)
        }
        if let error { Section { Text(error).foregroundStyle(.red) } }
      }.navigationTitle("Reminder").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
          ToolbarItem(placement: .confirmationAction) {
            Button("Set reminder") {
              saving = true; error = nil
              Task {
                defer { saving = false }
                do {
                  try await reminders.schedule(id: target.id, account: target.account, recordID: target.recordID, version: target.version, fireAt: date, sound: sound)
                  dismiss()
                } catch { self.error = error.localizedDescription }
              }
            }.disabled(saving).accessibilityIdentifier("record-reminder-save")
          }
        }.interactiveDismissDisabled(saving)
    }
  }
}

struct RecordReminderSettings: View {
  @Bindable var store: WorkspaceStore
  @State private var reminders = RecordReminders.shared
  @State private var editing: ReminderEditorTarget?
  var body: some View {
    Section("Notifications") {
      NavigationLink {
        List {
          Section {
            LabeledContent("System permission", value: reminders.authorization)
            Text("Choose Remind me on a record. Saving, syncing and ordinary AI replies never send a notification.")
              .font(.footnote).foregroundStyle(.secondary)
            Link("Open System Settings", destination: URL(string: UIApplication.openSettingsURLString)!)
          }
          if !reminders.reminders.isEmpty {
            Section("Your reminders") {
              ForEach(reminders.reminders.filter { $0.phase != .completed }.sorted { $0.fireAt < $1.fireAt }) { reminder in
                VStack(alignment: .leading, spacing: 8) {
                  Text(reminder.fireAt, format: .dateTime.year().month().day().hour().minute())
                  Text("Version \(reminder.version) · " + (reminder.phase == .scheduled ? "Scheduled" : "Not scheduled"))
                    .font(.caption).foregroundStyle(.secondary)
                  if reminder.phase == .scheduled { Button("View record") { reminders.open(reminder) } }
                  Button("Change time") {
                    editing = ReminderEditorTarget(id: reminder.id, account: reminder.account, recordID: reminder.recordID,
                      version: reminder.version, fireAt: max(Date().addingTimeInterval(3600), reminder.fireAt), sound: reminder.sound)
                  }
                  Button("Cancel reminder", role: .destructive) {
                    do { try reminders.complete(reminder) } catch { reminders.error = error.localizedDescription }
                  }
                }.padding(.vertical, 6)
              }
            }
          }
          if let notice = reminders.notice { Section { Text(notice).foregroundStyle(.secondary) } }
          if let error = reminders.error { Section { Text(error).foregroundStyle(.red) } }
        }.navigationTitle("Record reminders").settingsDone()
          .sheet(item: $editing) { RecordReminderEditor(target: $0) }
          .task { await reminders.bind(SystemCaptureBridge.shared.context?.account) }
      } label: { Label("Record reminders", systemImage: "bell") }
    }
  }
}

struct ReminderOriginalView<AssetContent: View>: View {
  @Bindable var store: WorkspaceStore
  let reminder: RecordReminder
  @ViewBuilder var assetContent: (ServiceAsset) -> AssetContent
  @Environment(\.dismiss) private var dismiss
  @State private var original: ServiceRecord?
  @State private var text: String?
  @State private var assets: [ServiceAsset] = []
  @State private var visibleVersion: Int?
  @State private var loading = true
  @State private var error: String?
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          if loading { ProgressView("Opening original…") }
          if let text, store.identity?.storageKey == reminder.account.key {
            Text("Version \(visibleVersion ?? reminder.version)").font(.caption).foregroundStyle(.secondary)
            Text(text).font(.body).lineSpacing(5).textSelection(.enabled)
            ForEach(assets) { assetContent($0) }
            if let original, original.version != visibleVersion {
              Button("View current version (\(original.version))") { self.text = original.text; assets = original.assets ?? []; visibleVersion = original.version }
            }
            Button("Mark reviewed") {
              do { try RecordReminders.shared.complete(reminder); dismiss() } catch { self.error = error.localizedDescription }
            }.frame(minHeight: 44)
          }
          if let error { Text(error).foregroundStyle(.secondary); Button("Try again") { Task { await load() } } }
        }.padding(24).frame(maxWidth: .infinity, alignment: .leading)
      }.navigationTitle("Reminded record").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .task(id: store.identity?.storageKey) { await load() }
    }
  }
  private func load() async {
    text = nil; assets = []; original = nil; error = nil; loading = true
    defer { loading = false }
    guard let owner = store.identity, owner.storageKey == reminder.account.key, let client = store.client else {
      error = "This reminder belongs to another signed-in account."; return
    }
    do {
      let response = try await client.record(reminder.recordID)
      guard !Task.isCancelled, store.identity == owner, response.record.id == reminder.recordID else { return }
      original = response.record
      if response.record.version == reminder.version { text = response.record.text; assets = response.record.assets ?? [] }
      else if let exact = response.versions?.first(where: { $0.version == reminder.version }) { text = exact.text; assets = exact.assets ?? [] }
      else { error = "This saved version is unavailable. Your other originals remain in Records."; return }
      visibleVersion = reminder.version
    } catch {
      if !Task.isCancelled, store.identity == owner { self.error = "This original is unavailable right now. Check your connection or return to Records." }
    }
  }
}

import EventKit
import EventKitUI

private struct CalendarSuggestion: Codable, Sendable {
  let title: String
  let start: String
  let end: String?
}
private struct AgendaPlan: Decodable, Identifiable, Sendable {
  let record: String
  let stamp: String
  let title: String
  let enrolled: Bool
  let checks: [String]
  let event: CalendarSuggestion?
  var id: String { record }
}
private struct AgendaResults: Decodable, Sendable {
  var plans: [AgendaPlan]?
  var plan: AgendaPlan?
  var paused: Bool?
}
private func agendaTime(_ value: String) -> Date? {
  try? Date(value, strategy: .iso8601.time(includingFractionalSeconds: true))
}

struct TormieAgenda: View {
  @Bindable var store: WorkspaceStore
  var recordID: String? = nil
  @State private var result: AgendaResults?
  @State private var error: String?
  @State private var selected: AgendaPlan?
  @State private var owner: WorkspaceIdentity?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    List {
      if let error {
        Text(error).foregroundStyle(.secondary)
        Button("Retry") { Task { await load() } }
      } else if let result {
        if result.paused == true { Text("Automatic follow-ups are paused.").foregroundStyle(.secondary) }
        if let plan = result.plan {
          PlanEditor(store: store, plan: plan, owner: owner, onSave: { dismiss() }).id(plan.stamp)
        } else if let plans = result.plans, !plans.isEmpty {
          ForEach(plans) { plan in
            Button { selected = plan } label: {
              VStack(alignment: .leading, spacing: 6) {
                Text(plan.event?.title ?? plan.title).font(.headline).foregroundStyle(.primary).lineLimit(2)
                if let event = plan.event, let date = agendaTime(event.start) {
                  Label(date.formatted(), systemImage: "calendar").font(.subheadline)
                }
                ForEach(plan.checks, id: \.self) { time in
                  if let date = agendaTime(time) {
                    Label("Tormie · " + date.formatted(), systemImage: "clock").font(.subheadline).foregroundStyle(.secondary)
                  }
                }
              }.padding(.vertical, 4)
            }
          }
        } else {
          ContentUnavailableView(language.text(.agendaEmpty), systemImage: "calendar")
        }
      } else { ProgressView() }
    }
    .navigationTitle(language.text(.agendaTitle))
    .navigationBarTitleDisplayMode(.inline)
    .task { await load() }
    .refreshable { if recordID == nil { await load() } }
    .onChange(of: store.identity) { _, _ in selected = nil; result = nil; dismiss() }
    .sheet(item: $selected, onDismiss: { Task { await load() } }) { plan in
      NavigationStack {
        Form { PlanEditor(store: store, plan: plan, owner: owner, onSave: { selected = nil }) }
          .navigationTitle(language.text(.agendaTitle)).navigationBarTitleDisplayMode(.inline)
          .toolbar { ToolbarItem(placement: .cancellationAction) { Button(language.text(.prefsCancel)) { selected = nil } } }
      }
    }
  }
  private func load() async {
    guard let client = store.client, let identity = store.identity else { error = "Sign in to see your plans."; return }
    owner = identity; error = nil
    do {
      let response: AgendaResults = try await client.request("agenda", query: recordID.map { [URLQueryItem(name:"record_id",value:$0)] } ?? [])
      if store.identity == identity { result = response }
    } catch { if store.identity == identity { self.error = error.localizedDescription } }
  }
}

private struct PlanEditor: View {
  let store: WorkspaceStore
  let plan: AgendaPlan
  let owner: WorkspaceIdentity?
  let onSave: () -> Void
  @Environment(\.interfaceLanguage) private var language
  @State private var title: String
  @State private var start: Date
  @State private var end: Date
  @State private var checks: [Date]
  @State private var hasEvent: Bool
  @State private var saving = false
  @State private var calendar = false
  @State private var added = false
  @State private var error: String?
  init(store: WorkspaceStore, plan: AgendaPlan, owner: WorkspaceIdentity?, onSave: @escaping () -> Void) {
    self.store = store; self.plan = plan; self.owner = owner; self.onSave = onSave
    let eventDate = plan.event.flatMap { agendaTime($0.start) } ?? Date()
    _start = State(initialValue: eventDate)
    _end = State(initialValue: plan.event?.end.flatMap(agendaTime) ?? eventDate.addingTimeInterval(3600))
    _checks = State(initialValue: plan.checks.compactMap(agendaTime))
    _hasEvent = State(initialValue: plan.event != nil)
    _title = State(initialValue: plan.event?.title ?? plan.title)
  }
  var body: some View {
    Section {
      Text(plan.title).foregroundStyle(.secondary).lineLimit(4)
      Toggle(language.text(.agendaEvent), isOn: $hasEvent)
      if hasEvent {
        TextField(language.text(.agendaName), text: $title)
        DatePicker(language.text(.modeStart), selection: $start)
          .onChange(of: start) { old, new in end = new.addingTimeInterval(end.timeIntervalSince(old)) }
        DatePicker(language.text(.modeEnd), selection: $end, in: start...)
        Button(added ? language.text(.agendaAdded) : language.text(.agendaAdd), systemImage: "calendar.badge.plus") {
          if store.identity == owner { calendar = true }
        }.disabled(!validEvent || added)
        Text(language.text(.agendaCopy)).font(.footnote).foregroundStyle(.secondary)
      }
    }
      .sheet(isPresented: $calendar) {
        SystemEventEditor(title: title, start: start, end: end) { saved in
          added = saved; calendar = false
        }.ignoresSafeArea()
      }
    if plan.enrolled {
      Section {
        ForEach(checks.indices, id: \.self) { index in
          HStack {
            DatePicker(language.text(.agendaFollow), selection: Binding(get: { checks.indices.contains(index) ? checks[index] : Date() },
              set: { if checks.indices.contains(index) { checks[index] = $0 } })).labelsHidden()
            Spacer()
            Button(role: .destructive) { checks.remove(at: index) } label: {
              Image(systemName: "minus.circle").accessibilityLabel("Remove")
            }.buttonStyle(.borderless)
          }
        }
        Button(language.text(.agendaNew), systemImage: "plus") { checks.append(Date().addingTimeInterval(3600)) }
      } header: { Text(language.text(.agendaFollow)) } footer: {
        Text(language.text(.agendaHelp))
      }
      Button(language.text(.agendaSave)) { Task { await save() } }
        .disabled(saving || (hasEvent && !validEvent))
      if let error { Text(error).foregroundStyle(.red) }
    }
  }
  private var validEvent: Bool { !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && end > start }
  private func save() async {
    guard !saving, let client = store.client, store.identity == owner else { return }
    saving = true; error = nil
    defer { saving = false }
    do {
      let fmt = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
      var body: [String: Any] = ["record":plan.record,"stamp":plan.stamp,"checks":checks.map { $0.formatted(fmt) }]
      if hasEvent { body["event"] = ["title":title, "start":start.formatted(fmt), "end":end.formatted(fmt)] }
      let _: AgendaResults = try await client.request("agenda", method:"PUT", body:client.json(body),idempotency:UUID().uuidString)
      if store.identity == owner { onSave() }
    } catch { self.error = error.localizedDescription }
  }
}

private struct SystemEventEditor: UIViewControllerRepresentable {
  let title: String
  let start: Date
  let end: Date
  let completion: (Bool) -> Void
  final class Coordinator: NSObject, EKEventEditViewDelegate {
    let store = EKEventStore()
    let completion: (Bool) -> Void
    init(_ completion: @escaping (Bool) -> Void) { self.completion = completion }
    func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
      completion(action == .saved)
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator(completion) }
  func makeUIViewController(context: Context) -> EKEventEditViewController {
    let editor = EKEventEditViewController()
    let event = EKEvent(eventStore: context.coordinator.store)
    event.title = title; event.startDate = start; event.endDate = end
    editor.eventStore = context.coordinator.store
    editor.event = event
    editor.editViewDelegate = context.coordinator
    return editor
  }
  func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}
}
