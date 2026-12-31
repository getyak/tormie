import SwiftUI

struct DeviceSettings: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.interfaceLanguage) private var language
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
        Text(language.text(.iosDevicesIntro))
          .font(.subheadline).foregroundStyle(.secondary).listRowBackground(Color.clear)
      }
      if let value = visibleData {
        Section {
          ForEach(value.devices) { device in deviceRow(device) }
        } header: {
          Text(language.text(.iosSignedInDevicesCount).replacingOccurrences(of: "{count}", with: "\(value.devices.count)"))
        } footer: {
          Text(language.text(.iosDevicesOnlineNote))
        }
        if let boundSession, value.devices.contains(where: { !$0.current }) {
          Section {
            Button(language.text(.iosSignOutOtherDevices), role: .destructive) { confirmation = .others(boundSession) }
              .disabled(busy).accessibilityIdentifier("devices-sign-out-others")
          } footer: { Text(language.text(.iosThisDeviceStays)) }
        }
        Section {
          ForEach(value.recentSignIns) { device in
            VStack(alignment: .leading, spacing: 6) {
              Text(device.displayName(language: language)).font(.subheadline.weight(.medium))
              Text(device.localizedSignInLabel(language: language)).font(.caption).foregroundStyle(.secondary)
              Text(language.text(.iosSignedInAt).replacingOccurrences(of: "{date}", with: device.formattedDate(device.createdAt, language: language))).font(.caption).foregroundStyle(.secondary)
              if device.status == "signed_out" {
                Text(language.text(.iosSignedOutAt).replacingOccurrences(of: "{date}", with: device.formattedDate(device.endedAt, language: language))).font(.caption).foregroundStyle(.secondary)
              } else if device.status == "expired" { Text(language.text(.iosSessionExpired)).font(.caption).foregroundStyle(.secondary) }
            }.padding(.vertical, 5)
          }
          if value.recentSignIns.isEmpty { Text(language.text(.iosNoSignInsThirty)).foregroundStyle(.secondary) }
        } header: { Text(language.text(.iosRecentSignIns)) }
          footer: { Text(language.text(.iosRecentSignInsNote)) }
      } else if busy {
        Section { HStack(spacing: 12) { ProgressView(); Text(language.text(.iosLoadingDevices)) } }
      }
      if let error, isBound {
        Section {
          Text(error).font(.subheadline).foregroundStyle(.secondary)
          if visibleData != nil { Text(language.text(.iosLastDeviceList)).font(.caption).foregroundStyle(.secondary) }
          Button(language.text(.prefsTryAgain)) { Task { await load() } }.disabled(busy)
        }
      }
      if let notice, isBound { Section { Text(notice).font(.subheadline).foregroundStyle(.secondary) } }
    }
    .navigationTitle(language.text(.iosDevicesTitle)).navigationBarTitleDisplayMode(.inline).tint(settingsTint).settingsDone()
    .accessibilityIdentifier("device-settings")
    .toolbar { ToolbarItem(placement: .topBarTrailing) {
      Button { Task { await load() } } label: { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel(language.text(.iosRefreshDevices)).disabled(busy)
    } }
    .refreshable { await load() }
    .confirmationDialog(confirmation?.title(language: language) ?? language.text(.iosSignOutDeviceQuestion), isPresented: Binding(
      get: { confirmation?.epoch == sessionEpoch && isBound }, set: { if !$0 { confirmation = nil } }
    ), titleVisibility: .visible, presenting: confirmation) { target in
      Button(target.action(language: language), role: .destructive) { Task { await signOut(target) } }
      Button(language.text(.iosCancel), role: .cancel) { confirmation = nil }
    } message: { target in
      Text(target.message(language: language))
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
        Text(device.displayName(language: language)).font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
        if device.current { Text(language.text(.iosThisDevice)).font(.caption.weight(.medium)).foregroundStyle(liveGreen) }
        HStack(spacing: 6) {
          Circle().fill(error == nil && device.status == "online" ? liveGreen : Color.secondary).frame(width: 5, height: 5)
          Text(error == nil ? device.localizedStatusLabel(language: language) : language.text(.iosStatusUnavailable)).font(.caption)
        }.foregroundStyle(.secondary)
        Text(language.text(.iosLastActiveAt).replacingOccurrences(of: "{date}", with: device.formattedDate(device.lastSeenAt, language: language))).font(.caption).foregroundStyle(.secondary)
        Text(language.text(.iosSignedInAt).replacingOccurrences(of: "{date}", with: device.formattedDate(device.createdAt, language: language))).font(.caption).foregroundStyle(.secondary)
        if let boundSession, !device.current {
          Button(language.text(.iosSignOut), role: .destructive) { confirmation = .device(device,boundSession) }
            .font(.subheadline).frame(minHeight: 36).disabled(busy)
            .accessibilityLabel(language.text(.iosSignOutDeviceNamed).replacingOccurrences(of: "{name}", with: device.displayName(language: language)))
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
      self.error = (error as? ServiceRequestError)?.status == 404 ? language.text(.iosDeviceInfoUnavailable) : language.text(.iosDevicesRefreshFailed)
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
      notice = language.text(.iosDeviceSessionsSignedOut); busy = false
      await load()
    } catch {
      guard !Task.isCancelled, epoch == sessionEpoch else { return }
      self.error = language.text(.iosSignOutNotConfirmed); busy = false
    }
  }
}

private enum DeviceSignOut {
  case others(UUID), device(DeviceSession, UUID)
  var epoch: UUID { switch self { case .others(let epoch), .device(_, let epoch): epoch } }
  func title(language: InterfaceLanguage) -> String {
    switch self {
    case .others: language.text(.iosSignOutOtherDevicesQuestion)
    case .device(let device,_): language.text(.iosSignOutDeviceNamedQuestion).replacingOccurrences(of: "{name}", with: device.displayName(language: language))
    }
  }
  func action(language: InterfaceLanguage) -> String {
    switch self {
    case .others: language.text(.iosSignOutOtherDevices)
    case .device: language.text(.iosSignOutDeviceAction)
    }
  }
  func message(language: InterfaceLanguage) -> String {
    switch self {
    case .others: language.text(.iosSignOutOthersMessage)
    case .device: language.text(.iosSignOutDeviceMessage)
    }
  }
}

struct PrivacyAccountSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @AppStorage(AppSwitcherPrivacy.key) private var hideSwitcherPreview = false
  private struct PermissionRequest {
    let kind: String
    let epoch: UUID
    let disclosure: String
  }

  @Bindable var store: WorkspaceStore
  var processingOnly = false
  var showsDone = true
  @Environment(\.dismiss) private var dismiss
  private var value: ProcessingPrivacy? { isBound ? store.processingPrivacy : nil }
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
      SettingsScope(title: language.text(processingOnly ? .iosProcessingConsentAccount : .iosYourDataChoices), detail: language.text(processingOnly ? .iosPrivacyIntro : .iosPrivacySeparate))
      if !processingOnly {
        Section {
          Toggle(language.text(.iosHideSwitcherPreview), isOn: $hideSwitcherPreview)
            .accessibilityIdentifier("privacy-hide-switcher-preview")
        } footer: {
          Text(language.text(.iosHideSwitcherPreviewDetail))
        }
        Section {
          NavigationLink { PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false) } label: {
            SettingsRow(language.text(.iosProvidersProcessing), detail: language.text(.iosAiTranscriptionConsent), symbol: "hand.raised")
          }.accessibilityIdentifier("privacy-processing")
        } footer: { Text(language.text(.iosProcessingNoExtraAccess)) }
      }
      if let value, isBound, processingOnly {
        Section(language.text(.iosAiRepliesSection)) {
          Text(value.disclosure.ai.provider).font(.headline)
          if let model = value.disclosure.ai.model { Text(model).font(.caption).foregroundStyle(.secondary) }
          if let models = value.disclosure.ai.chatModels, let current = value.chatModel {
            SettingsChoice(title: language.text(.iosChatModel), value: models.first { $0.id == current }?.label ?? current,
                           selection: Binding(get: { current }, set: { model in
              guard let epoch = boundSession, current != model else { return }
              Task { await update("model", enabled: false, epoch: epoch, model: model) }
            })) {
              ForEach(models) { Text($0.label).tag($0.id) }
            }.disabled(busy)
            Text(language.text(.iosChatModelNote)).font(.caption).foregroundStyle(.secondary)
          }
          Text(value.disclosure.ai.description).font(.subheadline)
          if value.agentDefaults == true { Text(language.text(.prefsAgentDefaults)).font(.footnote).foregroundStyle(.secondary) }
          Toggle(language.text(.iosAllowAiProcessing), isOn: Binding(get:{ value.aiProcessing },set:{ permission("ai",enabled:$0) })).disabled(busy)
            .accessibilityIdentifier("privacy-ai-processing")
        }
        Section(language.text(.iosAudioTranscriptionSection)) {
          Text(value.disclosure.voice.provider).font(.headline)
          Text(value.disclosure.voice.description).font(.subheadline)
          Toggle(language.text(.prefsAllowAudioTranscription), isOn: Binding(get:{ value.voiceTranscription },set:{ permission("voice",enabled:$0) })).disabled(busy)
            .accessibilityIdentifier("privacy-voice-processing")
        }
        Section { Text(value.disclosure.terms).font(.footnote).foregroundStyle(.secondary) }
      } else if busy { Section { HStack { ProgressView(); Text(language.text(.iosLoadingPrivacy)) } } }
      else if processingOnly && isBound && error == nil {
        Section { Button(language.text(.prefsTryAgain)) { Task { await load() } } }
      }
      if let error, isBound { Section { Text(language.workspaceMessageText(error)).font(.subheadline).foregroundStyle(.secondary); Button(language.text(.prefsTryAgain)) { Task { await load() } }.disabled(busy) } }
      if !processingOnly {
      Section {
        Link(language.text(.iosPrivacyPolicy), destination:URL(string:"https://tormie.com/app-privacy/")!)
        Link(language.text(.iosContactSupport), destination:URL(string:"https://tormie.com/support/")!)
      }
      Section {
        Button(language.text(.iosDeleteAccount),role:.destructive) {
          deleteEpoch = boundSession; confirmation = ""
        }.disabled(busy || !isBound)
      } footer: {
        Text(language.text(.iosDeleteAccountNote))
      }
      }
    }
    .navigationTitle(processingOnly ? language.text(.iosProvidersProcessing) : language.text(.iosPrivacy)).navigationBarTitleDisplayMode(.inline)
    .accessibilityIdentifier("privacy-settings").settingsDone()
    .toolbar { if showsDone { ToolbarItem(placement:.topBarTrailing) { Button(language.text(.iosDone)) { dismiss() } } } }
    .task(id:sessionEpoch) { boundSession=sessionEpoch;error=nil;pendingPermission=nil;deleteEpoch=nil;busy=false;await load() }
    .alert(language.text(.iosAllowProcessingQuestion),isPresented:Binding(
      get: { isBound && pendingPermission?.epoch == sessionEpoch },
      set: { if !$0 { pendingPermission = nil } }),presenting:pendingPermission) { request in
      Button(language.text(.iosAllow)) {
        pendingPermission = nil
        Task {
          guard request.disclosure == value?.disclosure.version else { return }
          await update(request.kind, enabled: true, epoch: request.epoch)
        }
      }
      Button(language.text(.iosCancel),role:.cancel) { pendingPermission=nil }
    } message: { request in Text((request.kind == "voice" ? value?.disclosure.voice.description : value?.disclosure.ai.description) ?? language.text(.iosReviewProviderDisclosure)) }
    .alert(language.text(.iosDeleteAccountQuestion),isPresented:Binding(
      get: { isBound && deleteEpoch == sessionEpoch },
      set: { if !$0 { deleteEpoch = nil } }),presenting:deleteEpoch) { epoch in
      TextField(language.text(.iosTypeDelete),text:$confirmation).textInputAutocapitalization(.characters).autocorrectionDisabled()
      Button(language.text(.iosDeleteAccount),role:.destructive) {
        let typed = confirmation
        Task { await delete(epoch: epoch, confirmation: typed) }
      }.disabled(confirmation != "DELETE")
      Button(language.text(.iosCancel),role:.cancel) { confirmation = "" }
    } message: { _ in Text(language.text(.iosDeleteConfirmNote)) }
  }
  private func permission(_ kind: String,enabled: Bool) {
    guard let epoch = boundSession, epoch == sessionEpoch else { return }
    if enabled, let value { pendingPermission = PermissionRequest(kind: kind, epoch: epoch, disclosure: value.disclosure.version) }
    else if enabled { return }
    else { Task { await update(kind, enabled: false, epoch: epoch) } }
  }
  private func load() async {
    guard !busy, !Task.isCancelled, isBound, let epoch = boundSession, let client = store.client else { return }
    busy = true
    defer { if epoch == sessionEpoch { busy = false } }
    do {
      try await store.readProcessingPermission(client)
      guard epoch == sessionEpoch, !Task.isCancelled else { return }
      error = nil
    } catch {
      guard epoch == sessionEpoch, !Task.isCancelled else { return }
      self.error = error.localizedDescription
    }
  }
  private func update(_ kind: String,enabled: Bool, epoch: UUID, model: String? = nil) async {
    guard !busy, !Task.isCancelled, isBound, epoch == sessionEpoch, let value else { return }
    busy = true
    defer { if epoch == sessionEpoch { busy = false } }
    do {
      try await store.updateProcessingPermission(ai: kind == "ai" ? enabled : value.aiProcessing,
        voice: kind == "voice" ? enabled : value.voiceTranscription, model: model)
      guard epoch == sessionEpoch, !Task.isCancelled else { return }
      error = nil
      if store.processingPrivacy?.aiProcessing == false {
        store.aiAfterCapture = false
        UserDefaults.standard.set(false, forKey: "tormie.live.capture-ai")
      }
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
