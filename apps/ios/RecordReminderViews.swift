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
          DatePicker("Remind Me", selection: $date, in: Date()..., displayedComponents: [.date, .hourAndMinute])
          Toggle("Play Sound", isOn: $sound)
          Text("Tormie will remind you about this version. The notification hides your original text.")
            .font(.footnote).foregroundStyle(.secondary)
        }
        if let error { Section { Text(error).foregroundStyle(.red) } }
      }.navigationTitle("Record Reminder").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
          ToolbarItem(placement: .confirmationAction) {
            Button("Set Reminder") {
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
            LabeledContent("System Permission", value: reminders.authorization)
            Text("Choose Remind Me on a record. Saving, syncing and ordinary AI replies never send a notification.")
              .font(.footnote).foregroundStyle(.secondary)
            Link("Open System Settings", destination: URL(string: UIApplication.openSettingsURLString)!)
          }
          if !reminders.reminders.isEmpty {
            Section("Your Reminders") {
              ForEach(reminders.reminders.filter { $0.phase != .completed }.sorted { $0.fireAt < $1.fireAt }) { reminder in
                VStack(alignment: .leading, spacing: 8) {
                  Text(reminder.fireAt, format: .dateTime.year().month().day().hour().minute())
                  Text("Version \(reminder.version) · " + (reminder.phase == .scheduled ? "Scheduled" : "Not scheduled"))
                    .font(.caption).foregroundStyle(.secondary)
                  if reminder.phase == .scheduled { Button("View Record") { reminders.open(reminder) } }
                  Button("Change Time") {
                    editing = ReminderEditorTarget(id: reminder.id, account: reminder.account, recordID: reminder.recordID,
                      version: reminder.version, fireAt: max(Date().addingTimeInterval(3600), reminder.fireAt), sound: reminder.sound)
                  }
                  Button("Cancel Reminder", role: .destructive) {
                    do { try reminders.complete(reminder) } catch { reminders.error = error.localizedDescription }
                  }
                }.padding(.vertical, 6)
              }
            }
          }
          if let notice = reminders.notice { Section { Text(notice).foregroundStyle(.secondary) } }
          if let error = reminders.error { Section { Text(error).foregroundStyle(.red) } }
        }.navigationTitle("Record Reminders")
          .sheet(item: $editing) { RecordReminderEditor(target: $0) }
          .task { await reminders.bind(SystemCaptureBridge.shared.context?.account) }
      } label: { Label("Record Reminders", systemImage: "bell") }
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
          if let text, store.state?.identity.storageKey == reminder.account.key {
            Text("Version \(visibleVersion ?? reminder.version)").font(.caption).foregroundStyle(.secondary)
            Text(text).font(.body).lineSpacing(5).textSelection(.enabled)
            ForEach(assets) { assetContent($0) }
            if let original, original.version != visibleVersion {
              Button("View Current Version (\(original.version))") { self.text = original.text; assets = original.assets ?? []; visibleVersion = original.version }
            }
            Button("Mark Reviewed") {
              do { try RecordReminders.shared.complete(reminder); dismiss() } catch { self.error = error.localizedDescription }
            }.frame(minHeight: 44)
          }
          if let error { Text(error).foregroundStyle(.secondary); Button("Try Again") { Task { await load() } } }
        }.padding(24).frame(maxWidth: .infinity, alignment: .leading)
      }.navigationTitle("Reminded Record").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .task(id: store.state?.identity.storageKey) { await load() }
    }
  }
  private func load() async {
    text = nil; assets = []; original = nil; error = nil; loading = true
    defer { loading = false }
    guard let owner = store.state?.identity, owner.storageKey == reminder.account.key, let client = store.client else {
      error = "This reminder belongs to another signed-in account."; return
    }
    do {
      let response = try await client.record(reminder.recordID)
      guard !Task.isCancelled, store.state?.identity == owner, response.record.id == reminder.recordID else { return }
      original = response.record
      if response.record.version == reminder.version { text = response.record.text; assets = response.record.assets ?? [] }
      else if let exact = response.versions?.first(where: { $0.version == reminder.version }) { text = exact.text; assets = exact.assets ?? [] }
      else { error = "This saved version is unavailable. Your other originals remain in Records."; return }
      visibleVersion = reminder.version
    } catch {
      if !Task.isCancelled, store.state?.identity == owner { self.error = "This original is unavailable right now. Check your connection or return to Records." }
    }
  }
}
