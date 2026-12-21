import SwiftUI

struct DeviceSettings: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.scenePhase) private var scenePhase
  @State private var data: DeviceSessionsResponse?
  @State private var boundSession: UUID?
  @State private var busy = false
  @State private var error: String?
  @State private var notice: String?
  @State private var confirmation: DeviceSignOut?
  private var sessionEpoch: UUID? { store.connectionOwnerEpoch }
  private var isBound: Bool { boundSession != nil && boundSession == sessionEpoch }
  private var visibleData: DeviceSessionsResponse? { isBound ? data : nil }

  var body: some View {
    List {
      Section {
        Text("See where your account is signed in and when each device was last active.")
          .font(.subheadline).foregroundStyle(.secondary).listRowBackground(Color.clear)
      }
      if let value = visibleData {
        Section {
          ForEach(value.devices) { device in deviceRow(device) }
        } header: {
          Text("Signed-in devices · \(value.devices.count)")
        } footer: {
          Text("Online means this session contacted Tormie in the last 2 minutes. Background sync also counts. Each app or browser sign-in appears separately.")
        }
        if let boundSession, value.devices.contains(where: { !$0.current }) {
          Section {
            Button("Sign out other devices", role: .destructive) { confirmation = .others(boundSession) }
              .disabled(busy).accessibilityIdentifier("devices-sign-out-others")
          } footer: { Text("This device stays signed in.") }
        }
        Section {
          ForEach(value.recentSignIns) { device in
            VStack(alignment: .leading, spacing: 6) {
              Text(device.name).font(.subheadline.weight(.medium))
              Text(device.signInLabel).font(.caption).foregroundStyle(.secondary)
              Text("Signed in " + device.formattedDate(device.createdAt)).font(.caption).foregroundStyle(.secondary)
              if device.status == "signed_out" {
                Text("Signed out " + device.formattedDate(device.endedAt)).font(.caption).foregroundStyle(.secondary)
              } else if device.status == "expired" { Text("Session expired").font(.caption).foregroundStyle(.secondary) }
            }.padding(.vertical, 5)
          }
          if value.recentSignIns.isEmpty { Text("No sign-ins recorded in the last 30 days.").foregroundStyle(.secondary) }
        } header: { Text("Recent sign-ins") }
          footer: { Text("Last 30 days, up to 30 successful sign-ins. Older device details may not have been recorded.") }
      } else if busy {
        Section { HStack(spacing: 12) { ProgressView(); Text("Loading devices…") } }
      }
      if let error, isBound {
        Section {
          Text(error).font(.subheadline).foregroundStyle(.secondary)
          if visibleData != nil { Text("Showing the last device list. Current status is unavailable.").font(.caption).foregroundStyle(.secondary) }
          Button("Try again") { Task { await load() } }.disabled(busy)
        }
      }
      if let notice, isBound { Section { Text(notice).font(.subheadline).foregroundStyle(.secondary) } }
    }
    .navigationTitle("Devices").navigationBarTitleDisplayMode(.inline).tint(settingsTint).settingsDone()
    .accessibilityIdentifier("device-settings")
    .toolbar { ToolbarItem(placement: .topBarTrailing) {
      Button { Task { await load() } } label: { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel("Refresh devices").disabled(busy)
    } }
    .refreshable { await load() }
    .confirmationDialog(confirmation?.title ?? "Sign out device?", isPresented: Binding(
      get: { confirmation?.epoch == sessionEpoch && isBound }, set: { if !$0 { confirmation = nil } }
    ), titleVisibility: .visible, presenting: confirmation) { target in
      Button(target.action, role: .destructive) { Task { await signOut(target) } }
      Button("Cancel", role: .cancel) { confirmation = nil }
    } message: { target in
      Text(target.message)
    }
    .task(id: sessionEpoch) {
      boundSession = sessionEpoch; data = nil; error = nil; notice = nil; confirmation = nil; busy = false
      await load()
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
        if scenePhase == .active && confirmation == nil { await load() }
      }
    }
  }
  private func deviceRow(_ device: DeviceSession) -> some View {
    HStack(alignment: .top, spacing: 14) {
      Image(systemName: device.symbol).font(.system(size: 22, weight: .regular))
        .foregroundStyle(device.current ? liveGreen : .secondary)
        .frame(width: 40, height: 44).background(device.current ? liveGreen.opacity(0.07) : Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
      VStack(alignment: .leading, spacing: 8) {
        Text(device.name).font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
        if device.current { Text("This device").font(.caption.weight(.medium)).foregroundStyle(liveGreen) }
        HStack(spacing: 6) {
          Circle().fill(error == nil && device.status == "online" ? liveGreen : Color.secondary).frame(width: 5, height: 5)
          Text(error == nil ? device.statusLabel : "Status unavailable").font(.caption)
        }.foregroundStyle(.secondary)
        Text("Last active " + device.formattedDate(device.lastSeenAt)).font(.caption).foregroundStyle(.secondary)
        Text("Signed in " + device.formattedDate(device.createdAt)).font(.caption).foregroundStyle(.secondary)
        if let boundSession, !device.current {
          Button("Sign out", role: .destructive) { confirmation = .device(device,boundSession) }
            .font(.subheadline).frame(minHeight: 36).disabled(busy)
            .accessibilityLabel("Sign out " + device.name)
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
    }.padding(.vertical, 9)
  }
  private func load() async {
    guard !busy, !Task.isCancelled, isBound, let epoch = boundSession,
      let client = store.client, let owner = store.identity?.userID else { return }
    busy = true
    defer { if epoch == sessionEpoch { busy = false } }
    do {
      let response = try await client.deviceSessions()
      try response.validate(owner: owner)
      guard !Task.isCancelled, epoch == sessionEpoch else { return }
      data = response; error = nil
    } catch {
      guard !Task.isCancelled, epoch == sessionEpoch else { return }
      self.error = (error as? ServiceRequestError)?.status == 404 ? "Device information is unavailable on this service version." : "Devices could not be refreshed. Try again."
    }
  }
  private func signOut(_ target: DeviceSignOut) async {
    guard !busy, !Task.isCancelled, isBound, target.epoch == boundSession, let client = store.client else { return }
    let epoch = target.epoch
    busy = true; confirmation = nil; notice = nil
    do {
      switch target {
      case .others: try await client.signOutOtherDevices()
      case .device(let device,_): guard !device.current else { busy = false; return }; try await client.signOutDevice(device.id)
      }
      guard !Task.isCancelled, epoch == sessionEpoch else { return }
      notice = "Device sessions signed out. This device stays connected."; busy = false
      await load()
    } catch {
      guard !Task.isCancelled, epoch == sessionEpoch else { return }
      self.error = "Sign-out was not confirmed. Refresh the list before trying again."; busy = false
    }
  }
}

private enum DeviceSignOut {
  case others(UUID), device(DeviceSession, UUID)
  var epoch: UUID { switch self { case .others(let epoch), .device(_, let epoch): epoch } }
  var title: String { switch self { case .others: "Sign out other devices?"; case .device(let device,_): "Sign out \(device.name)?" } }
  var action: String { switch self { case .others: "Sign out other devices"; case .device: "Sign out device" } }
  var message: String { switch self {
    case .others: "All other app and browser sessions will need to sign in again. This device stays signed in."
    case .device: "This session will lose access to your account and need to sign in again. This device stays signed in."
  } }
}

struct PrivacyAccountSettings: View {
  @Environment(\.interfaceLanguage) private var language
  private struct PermissionRequest {
    let kind: String
    let epoch: UUID
  }

  @Bindable var store: WorkspaceStore
  var processingOnly = false
  var showsDone = true
  @Environment(\.dismiss) private var dismiss
  @State private var value: ProcessingPrivacy?
  @State private var boundSession: UUID?
  @State private var busy = false
  @State private var error: String?
  @State private var pendingPermission: PermissionRequest?
  @State private var deleteEpoch: UUID?
  @State private var confirmation = ""
  private var sessionEpoch: UUID? { store.connectionOwnerEpoch }
  private var isBound: Bool { boundSession != nil && boundSession == sessionEpoch }
  var body: some View {
    Form {
      SettingsScope(title: processingOnly ? "Processing consent · Your account" : "Your data, your choices", detail: processingOnly ? "These permissions apply across your account. Review the provider before allowing processing." : "Originals, transcripts and AI replies stay separate. Processing consent and account deletion are independent actions.")
      if !processingOnly {
        Section {
          NavigationLink { PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false) } label: {
            SettingsRow("Providers & processing", detail: "AI replies and audio transcription consent", symbol: "hand.raised")
          }.accessibilityIdentifier("privacy-processing")
        } footer: { Text("Allowing processing does not enable every Agent tool or grant access to the whole note library.") }
      }
      if let value, isBound, processingOnly {
        Section("AI replies") {
          Text(value.disclosure.ai.provider).font(.headline)
          if let model = value.disclosure.ai.model { Text(model).font(.caption).foregroundStyle(.secondary) }
          if let models = value.disclosure.ai.chatModels, let current = value.chatModel {
            SettingsChoice(title: "Chat model", value: models.first { $0.id == current }?.label ?? current,
                           selection: Binding(get: { current }, set: { model in
              guard let epoch = boundSession, current != model else { return }
              Task { await update("model", enabled: false, epoch: epoch, model: model) }
            })) {
              ForEach(models) { Text($0.label).tag($0.id) }
            }.disabled(busy)
            Text("Changes chat and note insights on all devices and stops active replies.").font(.caption).foregroundStyle(.secondary)
          }
          Text(value.disclosure.ai.description).font(.subheadline)
          Toggle("Allow AI processing", isOn: Binding(get:{ value.aiProcessing },set:{ permission("ai",enabled:$0) })).disabled(busy)
            .accessibilityIdentifier("privacy-ai-processing")
        }
        Section("Audio transcription") {
          Text(value.disclosure.voice.provider).font(.headline)
          Text(value.disclosure.voice.description).font(.subheadline)
          Toggle("Allow audio transcription", isOn: Binding(get:{ value.voiceTranscription },set:{ permission("voice",enabled:$0) })).disabled(busy)
            .accessibilityIdentifier("privacy-voice-processing")
        }
        Section { Text(value.disclosure.terms).font(.footnote).foregroundStyle(.secondary) }
      } else if busy { Section { HStack { ProgressView(); Text("Loading privacy settings…") } } }
      if let error, isBound { Section { Text(error).font(.subheadline).foregroundStyle(.secondary); Button("Try again") { Task { await load() } }.disabled(busy) } }
      if !processingOnly {
      Section {
        Link("Privacy policy", destination:URL(string:"https://tormie.com/app-privacy/")!)
        Link("Contact support", destination:URL(string:"https://tormie.com/support/")!)
      }
      Section {
        Button("Delete account",role:.destructive) {
          deleteEpoch = boundSession; confirmation = ""
        }.disabled(busy || !isBound)
      } footer: {
        Text("Permanently removes your account, notes, original media, conversations and connected-service credentials from the live service. Every Tormie session and API token is revoked. New production backups expire within 30 days; older private preview archives are handled separately under the privacy policy. Active work must finish or be canceled first.")
      }
      }
    }
    .navigationTitle(processingOnly ? "Providers & processing" : language.text(.iosPrivacy)).navigationBarTitleDisplayMode(.inline)
    .accessibilityIdentifier("privacy-settings").settingsDone()
    .toolbar { if showsDone { ToolbarItem(placement:.topBarTrailing) { Button("Done") { dismiss() } } } }
    .task(id:sessionEpoch) { boundSession=sessionEpoch;value=nil;error=nil;pendingPermission=nil;deleteEpoch=nil;busy=false;await load() }
    .alert("Allow third-party processing?",isPresented:Binding(
      get: { isBound && pendingPermission?.epoch == sessionEpoch },
      set: { if !$0 { pendingPermission = nil } }),presenting:pendingPermission) { request in
      Button("Allow") {
        pendingPermission = nil
        Task { await update(request.kind, enabled: true, epoch: request.epoch) }
      }
      Button("Cancel",role:.cancel) { pendingPermission=nil }
    } message: { request in Text((request.kind == "voice" ? value?.disclosure.voice.description : value?.disclosure.ai.description) ?? "Review the provider and data disclosure before allowing processing.") }
    .alert("Permanently delete account?",isPresented:Binding(
      get: { isBound && deleteEpoch == sessionEpoch },
      set: { if !$0 { deleteEpoch = nil } }),presenting:deleteEpoch) { epoch in
      TextField("Type DELETE",text:$confirmation).textInputAutocapitalization(.characters).autocorrectionDisabled()
      Button("Delete account",role:.destructive) {
        let typed = confirmation
        Task { await delete(epoch: epoch, confirmation: typed) }
      }.disabled(confirmation != "DELETE")
      Button("Cancel",role:.cancel) { confirmation = "" }
    } message: { _ in Text("This cannot be undone. Type DELETE to confirm. Your originals and conversations will be removed, and all devices will be signed out.") }
  }
  private func permission(_ kind: String,enabled: Bool) {
    guard let epoch = boundSession, epoch == sessionEpoch else { return }
    if enabled { pendingPermission = PermissionRequest(kind: kind, epoch: epoch) }
    else { Task { await update(kind, enabled: false, epoch: epoch) } }
  }
  private func load() async {
    guard !busy, !Task.isCancelled, isBound, let epoch = boundSession, let client = store.client else { return }
    busy = true
    defer { if epoch == sessionEpoch { busy = false } }
    do {
      let next = try await client.processingPrivacy()
      guard epoch == sessionEpoch, !Task.isCancelled else { return }
      value = next; store.processingPrivacy = next; error = nil
    } catch {
      guard epoch == sessionEpoch, !Task.isCancelled else { return }
      self.error = error.localizedDescription
    }
  }
  private func update(_ kind: String,enabled: Bool, epoch: UUID, model: String? = nil) async {
    guard !busy, !Task.isCancelled, isBound, epoch == sessionEpoch, let value, let client = store.client else { return }
    busy = true
    defer { if epoch == sessionEpoch { busy = false } }
    do {
      let next=try await client.updateProcessingPrivacy(ai:kind == "ai" ? enabled:value.aiProcessing,voice:kind == "voice" ? enabled:value.voiceTranscription,disclosureVersion:value.disclosure.version, model:model, previous:value.chatModel)
      guard epoch == sessionEpoch, !Task.isCancelled else { return };self.value=next;store.processingPrivacy=next;error=nil
      if !next.aiProcessing { store.aiAfterCapture=false;UserDefaults.standard.set(false,forKey:"tormie.live.capture-ai") }
    } catch { guard epoch == sessionEpoch, !Task.isCancelled else { return };self.error=error.localizedDescription }
  }
  private func delete(epoch: UUID, confirmation: String) async {
    guard !busy, !Task.isCancelled, isBound, epoch == sessionEpoch, confirmation == "DELETE", store.client != nil else { return }
    busy = true
    do {
      try await store.deleteCurrentAccount(confirmation: confirmation)
      if store.session == nil { dismiss() }
    } catch {
      guard epoch == sessionEpoch, !Task.isCancelled else { return }
      self.error = error.localizedDescription; busy = false
    }
  }
}
