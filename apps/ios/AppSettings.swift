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
  var revealNote: ((String) -> Void)? = nil
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      SettingsHome(store: store, close: { dismiss() }, revealNote: revealNote)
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
  let revealNote: ((String) -> Void)?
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
        NavigationLink { RecordReminderSettings() } label: {
          SettingsRow(String(localized: "Reminders & replies", locale: Locale(identifier: language.rawValue)), symbol: "bell")
        }.accessibilityIdentifier("settings-reminders")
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
        NavigationLink { DevicesSyncSettings(store: store, revealNote: revealNote) } label: {
          SettingsRow(language.text(.iosDevices), symbol: "iphone.and.arrow.forward")
            .accessibilityHint(language.text(.iosDeviceDetail))
        }.accessibilityIdentifier("settings-devices")
        if store.config?.capabilities.developerAccessAvailable == true {
          NavigationLink { DeveloperAccessSettings(store: store) } label: {
            SettingsRow(language.text(.settingsDeveloper), symbol: "chevron.left.forwardslash.chevron.right")
              .accessibilityHint(language.text(.prefsDeveloperIntro))
          }.accessibilityIdentifier("settings-developer")
        }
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
      SettingsScope(title: language.text(.iosAiChooseHow), detail: language.text(.iosAiChooseDetail))
      if store.config?.capabilities.unifiedCapabilities == true {
        Section {
          NavigationLink { ConnectAgentPicker(store: store) } label: {
            SettingsRow(language.text(.iosCapabilityAgentAccess), detail: language.text(.iosAiAgentAccessDetail), symbol: "person.crop.circle.badge.checkmark")
          }.accessibilityIdentifier("settings-agent-access")
          NavigationLink { CapabilitySettingsView(store: store) } label: {
            SettingsRow(language.text(.iosCapabilitySharedSetup), detail: language.text(.iosAiSharedSetupDetail), symbol: "square.stack")
          }.accessibilityIdentifier("settings-capabilities")
        } header: { Text(language.text(.iosAiToolsNotesSkills)) } footer: {
          Text(language.text(.iosAiToolsFooter))
        }
      } else {
        Section {
          NavigationLink { AgentNoteAccessView(store: store, agentID: "tormie") } label: {
            SettingsRow(language.text(.iosAiTormieNoteAccess), detail: language.text(.iosAiTormieNoteAccessDetail), symbol: "doc.text.magnifyingglass")
          }
        } footer: { Text(language.text(.iosAiNoteAccessFooter)) }
      }
      Section {
        NavigationLink { PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false) } label: {
          SettingsRow(language.text(.iosProvidersProcessing), detail: language.text(.iosAiProvidersDetail), symbol: "hand.raised")
        }.accessibilityIdentifier("settings-processing")
      } footer: { Text(language.text(.iosAiProvidersFooter)) }
    }.navigationTitle(language.text(.iosAi)).navigationBarTitleDisplayMode(.inline).settingsDone()
  }
}

struct CaptureSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var body: some View {
    Form {
      SettingsScope(title: language.text(.iosCaptureScopeTitle), detail: language.text(.iosCaptureScopeDetail))
      if let owner = store.identity, store.showsCallEntry {
        if store.hasCallModels && store.callAccess == .confirmed {
          VoiceCallSettings(store: store, owner: owner).id(owner.storageKey)
        } else {
          Section(language.text(.callDefaults)) { VoiceCallAccess(store: store) }
        }
      }
      CaptureShortcutSettings()
      Section {
        Toggle(language.text(.iosCaptureTranscribeNew), isOn: $store.transcribeNewVoice)
          .disabled(!store.canQueueVoiceTranscription && !store.transcribeNewVoice)
          .onChange(of: store.transcribeNewVoice) { _, value in
            UserDefaults.standard.set(value, forKey: "tormie.voice.transcribe")
          }.accessibilityIdentifier("settings-voice-transcription")
        if !store.canTranscribeVoice {
          Text(language.text(.iosCaptureTranscribeNote))
            .font(.footnote).foregroundStyle(.secondary)
        }
      } header: { Text(language.text(.iosCaptureNewVoiceHeader)) } footer: {
        Text(language.text(.iosCaptureTranscribeFooter))
      }
      SystemCaptureSettings(store: store)
      Section {
        NavigationLink { PrivacyAccountSettings(store: store, processingOnly: true, showsDone: false) } label: {
          SettingsRow(language.text(.iosCaptureAudioTranscription), detail: language.text(.iosCaptureAudioTranscriptionDetail), symbol: "waveform")
        }.accessibilityIdentifier("capture-processing")
        NavigationLink { AutomationSettings(store: store) } label: {
          SettingsRow(language.text(.settingsCapture), detail: language.text(.autoReply), symbol: "bubble.left")
        }
      } footer: { Text(language.text(.iosCaptureSeparateFooter)) }
    }.navigationTitle(language.text(.iosCapture)).navigationBarTitleDisplayMode(.inline).settingsDone()
      .accessibilityIdentifier("capture-settings")
      .task(id: store.connectionOwnerEpoch) { await store.refreshCallAvailability() }
  }
}

private struct SyncNoteRow: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.timeZone) private var timeZone
  @Environment(\.dynamicTypeSize) private var typeSize
  let item: SyncNoteItem
  private var symbol: String {
    if item.record.hasOriginalAudio || item.record.kind == "audio" { return "waveform" }
    switch item.record.kind {
    case "photo", "image": return "photo"
    case "video": return "video"
    case "file": return "doc"
    default: return "text.alignleft"
    }
  }
  private var title: String {
    let preview = String(item.record.text.prefix(120)).trimmingCharacters(in: .whitespacesAndNewlines)
    if item.group != .held, !preview.isEmpty { return preview }
    if item.record.hasOriginalAudio || item.record.kind == "audio" {
      let label = language.text(.iosSyncRecording)
      guard let seconds = item.record.meta?.audioDurationSeconds, seconds.isFinite, seconds > 0,
        seconds < 86400 else { return label }
      return label + " · " + Duration.seconds(seconds).formatted(.time(pattern: .minuteSecond))
    }
    switch item.record.kind {
    case "photo", "image": return language.text(.capturePhoto)
    case "video": return language.text(.iosLiveSavedVideo)
    default: return language.text(.calendarAttachment)
    }
  }
  private var detail: String {
    switch item.status {
    case .held(let unavailable): language.text(unavailable ? .iosOutboxWaitingForFile : .iosOutboxHeld)
    case .compare: language.text(.iosSyncCompare)
    case .unavailable: language.text(.iosSyncReadAudio)
    case .blocked: language.text(.iosLiveSavedNeedsAttention)
    case .sending(let raw): localizedDeliveryStatus(raw, language)
    case .requested: language.text(.iosVoiceRequestWaiting)
    case .processing: language.text(.iosVoiceSyncProcessing)
    case .failed: language.text(.iosVoiceSyncFailed)
    case .noSpeech: language.text(.iosVoiceNoSpeech)
    case .review: language.text(.iosCardReviewReady)
    }
  }
  var body: some View {
    HStack(spacing: 12) {
      if !typeSize.isAccessibilitySize {
        Image(systemName: symbol).font(.body).foregroundStyle(liveGreen)
          .frame(width: 24).accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 4) {
        if let date = RecordTimestamp.date(item.record.capturedAt) {
          Text(RecordTimestamp.noteLabel(date, timeZone: timeZone))
            .font(.caption).monospacedDigit().foregroundStyle(.secondary)
        }
        Text(title).font(.body).lineLimit(typeSize.isAccessibilitySize ? 3 : 2).foregroundStyle(liveInk)
        Text(detail).font(.footnote).foregroundStyle(liveReadingAnnotation).fixedSize(horizontal: false, vertical: true)
      }.frame(maxWidth: .infinity, alignment: .leading)
      Image(systemName: "chevron.forward").font(.footnote.weight(.medium)).foregroundStyle(.tertiary)
        .accessibilityHidden(true)
    }.padding(.vertical, 5).frame(minHeight: 44)
      .contentShape(Rectangle()).accessibilityElement(children: .combine)
  }
}

private struct SyncNoteSections: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let items: [SyncNoteItem]
  let reveal: (String) -> Void
  private func title(_ group: SyncNoteItem.Group) -> String {
    switch group {
    case .attention: language.text(.iosSyncReview)
    case .delivery: language.text(.iosSyncSending)
    case .transcription: language.text(.iosSyncTranscripts)
    case .held: language.text(.iosSyncHeldRecordings)
    }
  }
  var body: some View {
    ForEach(SyncNoteItem.Group.allCases, id: \.rawValue) { group in
      let rows = items.filter { $0.group == group }
      if !rows.isEmpty {
        Section {
          ForEach(rows) { item in
            Button { reveal(item.id) } label: { SyncNoteRow(item: item) }
              .buttonStyle(.plain).accessibilityHint(language.text(.iosSyncShowNote))
              .accessibilityIdentifier("sync-note-" + item.id)
          }
        } header: {
          HStack(spacing: 6) {
            if group == .attention {
              Image(systemName: "exclamationmark.circle").accessibilityHidden(true)
            }
            Text(title(group))
            Spacer()
            Text(rows.count.formatted()).monospacedDigit()
              .contentTransition(reduceMotion ? .opacity : .numericText())
          }.textCase(nil).accessibilityElement(children: .combine)
        } footer: {
          if group == .held {
            Text(language.text(.iosSyncHeldGuide)).accessibilityIdentifier("sync-held-guide")
          }
        }
      }
    }
  }
}

private struct PhotoPreviewSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let access: WorkspaceSessionAccess
  let owner: WorkspaceIdentity
  @State private var bytes: Int64?
  @State private var confirming = false
  @State private var busy = false
  @State private var cleared = false
  @State private var issue: InterfaceMessage?
  private func refresh(removing: Bool = false) async {
    guard !busy, access.isCurrent, access.store.identity == owner else { return }
    busy = true
    defer { busy = false }
    do {
      if removing { try await MediaPreviewCache.shared.erase(ownerKey: owner.storageKey) }
      let size = try await MediaPreviewCache.shared.diskBytes(ownerKey: owner.storageKey)
      guard !Task.isCancelled, access.isCurrent, access.store.identity == owner else { return }
      bytes = size; cleared = removing && size == 0; issue = nil
    } catch is CancellationError { return }
    catch {
      guard access.isCurrent, access.store.identity == owner else { return }
      issue = removing ? .iosPreviewsNotCleared : .iosPreviewsUnavailable
      bytes = nil; cleared = false
    }
  }
  var body: some View {
    Section {
      LabeledContent(language.text(.iosPreviewStorage)) {
        if busy { ProgressView().controlSize(.small) }
        else if let bytes {
          Text(ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)).monospacedDigit()
            .accessibilityIdentifier("settings-preview-bytes")
        }
      }
      if let issue {
        Button { Task { await refresh() } } label: {
          Label(language.text(issue), systemImage: "arrow.clockwise")
            .fixedSize(horizontal: false, vertical: true).frame(minHeight: 44)
        }.disabled(busy)
      } else if cleared {
        Label(language.text(.iosPhotoPreviewsCleared), systemImage: "checkmark.circle")
          .foregroundStyle(liveGreen).frame(minHeight: 44).accessibilityIdentifier("settings-previews-cleared")
      } else if let bytes, bytes > 0 {
        Button(language.text(.iosClearPhotoPreviews)) { confirming = true }
          .disabled(busy).frame(minHeight: 44).accessibilityIdentifier("settings-clear-previews")
          .confirmationDialog(language.text(.iosClearPhotoPreviews), isPresented: $confirming, titleVisibility: .visible) {
            Button(language.text(.iosClearPhotoPreviews), role: .destructive) {
              Task { await refresh(removing: true) }
            }.accessibilityIdentifier("settings-confirm-clear-previews")
            Button(language.text(.iosCancel), role: .cancel) {}
          } message: { Text(language.text(.iosClearPreviewsDetail)) }
      }
    } footer: {
      if (bytes ?? 0) > 0 { Text(language.text(.iosClearPreviewsDetail)) }
    }
    .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: cleared)
    .task { await refresh() }
  }
}

private struct ReadableCaptureText: View {
  let value: String
  let access: WorkspaceSessionAccess
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var copied = false
  @State private var expanded = false
  var body: some View {
    let long = value.utf8.count > 480 || value.prefix(481).filter { $0 == "\n" }.count > 6
    VStack(alignment: .leading, spacing: 4) {
      Text(verbatim: value).lineLimit(long && !expanded ? 8 : nil)
        .fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 16) {
        Button {
          guard access.isCurrent else { return }
          UIPasteboard.general.setItems([["public.utf8-plain-text": value]], options: [.localOnly: true])
          copied = true
        } label: {
          Label(language.text(copied ? .iosCardCopied : .iosCardCopy),
            systemImage: copied ? "checkmark" : "doc.on.doc").frame(minHeight: 44)
        }.accessibilityIdentifier("recovery-copy")
        if long {
          Button(language.text(expanded ? .iosNotesLess : .iosNotesMore)) {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { expanded.toggle() }
          }.frame(minHeight: 44)
        }
      }.buttonStyle(.borderless).font(.subheadline)
    }
  }
}

private struct ReadableCaptureFile: View {
  let access: WorkspaceSessionAccess
  let id: UUID
  let media: ChatMediaDraft
  @Environment(\.interfaceLanguage) private var language
  @State private var verified: URL?
  @State private var checked = false
  var body: some View {
    Group {
      if let verified, access.isCurrent {
        ShareLink(item: verified) {
          Label {
            VStack(alignment: .leading, spacing: 3) {
              Text(verbatim: media.filename).lineLimit(2).foregroundStyle(liveInk)
              Text(language.text(.iosOpenExportOriginal)).font(.footnote)
            }
          } icon: { Image(systemName: "square.and.arrow.up") }.frame(minHeight: 44)
        }.accessibilityIdentifier("recovery-export")
      } else if checked {
        Text(language.text(.iosRecoveryFileMissing)).foregroundStyle(.secondary)
      } else { ProgressView() }
    }.task(id: media.id) {
      let url = await access.store.recoveryFile(media, in: id, epoch: access.epoch)
      guard !Task.isCancelled, access.isCurrent else { return }
      verified = url; checked = true
    }
  }
}

private struct CaptureRecoveryDetail: View {
  let access: WorkspaceSessionAccess
  let id: UUID
  @Environment(\.interfaceLanguage) private var language

  @ViewBuilder private func revision(_ edit: IsolatedCapture.Edit) -> some View {
    switch edit {
    case .words(let value): ReadableCaptureText(value: value, access: access)
    case .cleared: Text(language.text(.iosRecoveryCleared)).foregroundStyle(.secondary)
    case .unreadable: Text(language.text(.iosRecoveryUnreadable)).foregroundStyle(.secondary)
    }
  }
  var body: some View {
    Form {
      if access.isCurrent {
        Section {
          Text(language.text(.iosRecoveryGuide)).font(.subheadline).foregroundStyle(.secondary)
        }
        let item = access.store.recoveryContents(id, epoch: access.epoch)
        if let edit = item?.edit {
          Section(language.text(.iosRecoveryLatest)) { revision(edit) }
        }
        if let original = item?.original {
          Section(language.text(.chatOriginalText)) { ReadableCaptureText(value: original, access: access) }
        }
        if let transcript = item?.transcriptEdit {
          Section(language.text(.iosRecText)) { revision(transcript) }
        }
        if let files = item?.media, !files.isEmpty {
          Section {
            ForEach(files) { file in ReadableCaptureFile(access: access, id: id, media: file) }
          }
        } else if item?.original == nil && item?.edit == nil && item?.transcriptEdit == nil {
          Text(language.text(.iosRecoveryEmpty)).foregroundStyle(.secondary)
        }
      }
    }.navigationTitle(language.text(.iosRecoveryTitle)).navigationBarTitleDisplayMode(.inline)
      .accessibilityIdentifier("sync-recovery-detail")
  }
}

private struct SyncReportPreview: View {
  let report: PrivateSyncReport
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Label(language.text(.iosSyncReportPrivacy), systemImage: "lock")
            .font(.subheadline).foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
          Text(verbatim: report.text)
            .font(.footnote.monospaced()).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16).background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
            .accessibilityIdentifier("sync-report-contents")
          Text(language.text(.iosSyncReportTime)).font(.footnote).foregroundStyle(.secondary)
        }.padding(20)
      }
      .background(Color(.systemGroupedBackground))
      .navigationTitle(language.text(.iosSyncReport)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(language.text(.iosDone)) { dismiss() }.accessibilityIdentifier("sync-report-close")
        }
      }
      .safeAreaInset(edge: .bottom) {
        ShareLink(item: report.text) {
          Label(language.text(.iosSyncReportExport), systemImage: "square.and.arrow.up")
            .font(.body.weight(.medium)).frame(maxWidth: .infinity, minHeight: 44)
        }.buttonStyle(.borderedProminent).tint(liveGreen)
          .accessibilityIdentifier("sync-report-share")
          .padding(.horizontal, 20).padding(.vertical, 10).background(.regularMaterial)
      }
    }
    .presentationDragIndicator(.visible)
  }
}

private struct SyncReportAction: View {
  let store: WorkspaceStore
  let epoch: UUID
  @Environment(\.interfaceLanguage) private var language
  @State private var report: PrivateSyncReport?

  var body: some View {
    Button { report = store.privateSyncReport(epoch: epoch) } label: {
      Label(language.text(.iosSyncReportReview), systemImage: "doc.text.magnifyingglass")
        .frame(minHeight: 44)
    }.accessibilityIdentifier("sync-report-preview")
      .sheet(item: $report) { value in
        if epoch == store.connectionOwnerEpoch { SyncReportPreview(report: value) }
      }
      .onChange(of: store.connectionOwnerEpoch) { report = nil }
  }
}

struct DevicesSyncSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var isRoot = false
  var revealNote: ((String) -> Void)? = nil
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var hadNotes = false
  var body: some View {
    let items = revealNote == nil ? [] : store.syncNoteItems + store.heldRecordingItems
    Form {
      if !store.isolatedCaptures.isEmpty, let epoch = store.connectionOwnerEpoch {
        Section {
          ForEach(Array(store.isolatedCaptures.enumerated()), id: \.element.id) { index, item in
            NavigationLink {
              CaptureRecoveryDetail(access: WorkspaceSessionAccess(store: store, epoch: epoch), id: item.id)
                .id(epoch)
            } label: {
              Label(language.text(.iosRecoveryItem).replacingOccurrences(of: "{number}", with: (index + 1).formatted()),
                systemImage: "doc.badge.clock").frame(minHeight: 44)
            }.accessibilityIdentifier("sync-recover-note")
          }
        } header: { Text(language.text(.iosRecoveryTitle)) }
        footer: { Text(language.text(.iosRecoveryHeld)) }
      }
      if let revealNote {
        if !items.isEmpty {
          SyncNoteSections(items: items, reveal: revealNote)
        } else if hadNotes, store.syncIssue == nil, store.syncingNoteCount == 0, !store.hasSyncNoteActivity {
          Section {
            Label(language.text(.iosSyncFinished), systemImage: "checkmark.circle")
              .foregroundStyle(liveGreen).accessibilityIdentifier("sync-notes-finished")
          }
        }
      }
      Section {
        NavigationLink { DeviceSettings(store: store) } label: {
          SettingsRow(language.text(.iosSignedInDevices), detail: language.text(.iosAccountSessionsAndRecent), symbol: "laptopcomputer.and.iphone")
        }.accessibilityIdentifier("settings-device-sessions")
      } footer: { Text(language.text(.iosSigningOutAnotherDevice)) }
      Section {
        if revealNote == nil && store.syncingNoteCount > 0 {
          LabeledContent(language.text(.iosNotesWaiting), value: store.syncingNoteCount.formatted())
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
        if let epoch = store.connectionOwnerEpoch {
          SyncReportAction(store: store, epoch: epoch).id(epoch)
        }
      } header: { Text(language.text(.iosSyncThisIphone)) }

      WatchSettings(store: store)
      if !isRoot, let owner = store.identity, let session = store.connectionOwnerEpoch {
        PhotoPreviewSettings(access: WorkspaceSessionAccess(store: store, epoch: session), owner: owner)
          .id(session)
      }
    }.onChange(of: items.isEmpty, initial: true) { _, empty in
      if !empty { hadNotes = true }
    }
    .animation(reduceMotion ? nil : .easeInOut(duration: 0.22), value: items.map(\.group))
    .navigationTitle(language.text(revealNote == nil ? .iosDevices : .iosSync))
    .navigationBarTitleDisplayMode(.inline).settingsDone(isRoot: isRoot)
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
          Button(store.onboarding.busy ? language.text(.iosHelpOpeningGuide) : language.text(.iosHelpOpenGuide)) {
            let epoch = store.connectionOwnerEpoch, guide = store.onboarding
            Task {
              guard epoch != nil, store.connectionOwnerEpoch == epoch else { return }
              let opened = await guide.restart()
              guard store.connectionOwnerEpoch == epoch else { return }
              if opened { close() }
            }
          }.disabled(store.onboarding.busy || store.onboarding.loading || store.onboarding.progress == nil)
          if store.onboarding.loading { ProgressView(language.text(.iosHelpLoadingGuide)) }
          if let error = store.onboarding.error { Text(error).font(.footnote).foregroundStyle(.secondary) }
          if store.onboarding.progress == nil && !store.onboarding.loading {
            Button(language.text(.iosHelpRetryGuide)) {
              let epoch = store.connectionOwnerEpoch, guide = store.onboarding
              Task {
                guard epoch != nil, store.connectionOwnerEpoch == epoch else { return }
                await guide.load(available: true, resolveEntry: false)
              }
            }.accessibilityIdentifier("settings-retry-guide")
          }
        } header: { Text(language.text(.iosHelpGettingStarted)) } footer: { Text(language.text(.iosHelpGuideFooter)) }
      }
      Section(language.text(.iosHelpSection)) {
        Link(destination: URL(string: "https://tormie.com/support/")!) { Label(language.text(.prefsContactSupport), systemImage: "questionmark.circle") }
        Link(destination: URL(string: "https://tormie.com/app-privacy/")!) { Label(language.text(.prefsPrivacyPolicy), systemImage: "hand.raised") }
      }
      Section(language.text(.iosHelpAbout)) {
        LabeledContent(language.text(.iosHelpVersion), value: version)
        LabeledContent(language.text(.iosHelpService), value: URL(string: store.serverAddress)?.host ?? language.text(.iosHelpNotAvailable))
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
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? language.text(.iosHelpNotAvailable)
    guard let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String else { return version }
    return version + " (" + build + ")"
  }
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
            Label(language.text(.iosCaptureReviewProcessing), systemImage: "hand.raised")
          }
          Text(store.aiAfterCapture
            ? language.text(.iosCaptureReplyPausedOn)
            : store.processingPrivacy == nil ? language.text(.iosCaptureReplyUnchecked) : language.text(.iosCaptureReplyAllowFirst))
            .font(.footnote).foregroundStyle(.secondary)
        }
      } header: { Text(language.text(.iosCaptureAfterSaveHeader)) } footer: {
        Text(language.text(.iosCaptureAfterSaveFooter))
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
    .settingsDone()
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

struct AutomationTasks: View {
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
