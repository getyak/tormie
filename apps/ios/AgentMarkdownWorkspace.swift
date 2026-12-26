import SwiftUI
import UniformTypeIdentifiers
import UIKit

struct AgentMarkdownWorkspaceView: View {
  @Environment(\.interfaceLanguage) private var language
  private enum Sheet: Identifiable {
    case editor, proposal(MarkdownProposal), grant, settings
    var id: String {
      switch self { case .editor: "file"; case .proposal(let proposal): proposal.id; case .grant: "grant"; case .settings: "settings" }
    }
  }
  @State private var model: MarkdownWorkspaceModel
  @State private var sheet: Sheet?
  @State private var createUnder: String?
  @State private var filename = ""
  @State private var importing = false
  @State private var exporting = false
  @State private var exportType: UTType = .folder
  @State private var restoreRevision = ""
  private let remote: Bool
  private let safeMemoryFileEdits: Bool
  private let prompt: String
  private let soul: String
  private let runners: [String: String]

  init(client: ServiceClient, agentID: String, remote: Bool, safeMemoryFileEdits: Bool, prompt: String, soul: String,
    runners: [String: String], isCurrent: @escaping @MainActor () -> Bool) {
    _model = State(initialValue: .init(client: client, agentID: agentID, isCurrent: isCurrent))
    self.remote = remote
    self.safeMemoryFileEdits = safeMemoryFileEdits
    self.prompt = prompt
    self.soul = soul
    self.runners = runners
  }

  var body: some View {
    List {
      if let workspace = model.workspace {
        Section { LabeledContent(language.text(.iosMdRevision), value: String(workspace.revision)) }
        Section(language.text(.iosMdFiles)) {
          ForEach(markdownRoots, id: \.self) { path in fileButton(path) }
        }
        Section(language.text(.iosMdDirectories)) {
          ForEach(markdownDirectories, id: \.self) { prefix in
            DisclosureGroup {
              ForEach(workspace.files.filter { $0.path.hasPrefix(prefix) }) { file in fileButton(file.path) }
              Button(language.text(.agentMdNewFile), systemImage: "plus") { createUnder = prefix; filename = "" }
            } label: {
              Text(prefix).foregroundStyle(liveGreen)
            }
          }
        }
        proposals
        heartbeat
        management(workspace)
      } else if model.busy { ProgressView(language.text(.agentMdLoadingWorkspace)) }
      else if model.enrollmentRequired && remote {
        Section {
          Button(language.text(.agentMdEnrollMac)) { Task { await model.enroll(prompt: prompt, soul: soul, language: language) } }
          Text(language.text(.agentMdEnrollHint)).font(.footnote)
        }
      } else { Button(language.text(.agentMdRetryWorkspace)) { Task { await model.load(language: language) } } }
      if let error = model.error { Section { Text(language.workspaceMessageText(error)).foregroundStyle(.secondary) } }
      if let status = model.status { Section { Text(status).foregroundStyle(.secondary) } }
      if !model.failedLists.isEmpty {
        Section { Text(language.text(.agentMdCouldNotLoad).replacingOccurrences(of: "{name}", with: model.failedLists.joined(separator: language == .english ? ", " : "、"))).font(.footnote) }
      }
    }
    .navigationTitle(language.text(.agentMdWorkspaceHeading))
    .disabled(model.busy)
    .refreshable { await model.load() }
    .task { if model.workspace == nil { await model.load(language: language) } }
    .sheet(item: $sheet) { target in
      switch target {
      case .editor:
        MarkdownFileEditor(model: model,
          allowsEditing: model.draft?.path != AgentOverviewDocument.memory.rawValue || safeMemoryFileEdits)
      case .proposal(let proposal): MarkdownProposalReview(model: model, proposal: proposal)
      case .grant: MarkdownGrantEditor(model: model)
      case .settings: MarkdownSettingsEditor(model: model, remote: remote)
      }
    }
    .alert(language.text(.iosMdNewWorkspaceFile), isPresented: Binding(get: { createUnder != nil }, set: { if !$0 { createUnder = nil } })) {
      TextField(language.text(.agentMdFileName), text: $filename)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
      Button(language.text(.iosCancel), role: .cancel) { createUnder = nil }
      Button(language.text(.agentMdOpenEditor)) {
        guard let prefix = createUnder else { return }
        let path = prefix + filename.trimmingCharacters(in: .whitespacesAndNewlines)
        guard MarkdownArchive.validPath(path) else { model.error = language.text(.iosMdValidFileName); return }
        open(path)
      }
    } message: {
      switch createUnder {
      case "memory/": Text(language.text(.iosMdJournalHint))
      case "skills/": Text(language.text(.iosMdSkillFileHint))
      case "tools/": Text(language.text(.iosMdToolFileHint))
      default: Text(language.text(.iosMdRelativePathHint))
      }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.folder, .json, UTType(filenameExtension: "md") ?? .plainText, .plainText], allowsMultipleSelection: true) { result in
      if case .success(let urls) = result { Task { await model.previewImport(urls, language: language) } }
    }
    .fileExporter(isPresented: $exporting, document: model.archive, contentType: exportType, defaultFilename: "workspace") { result in
      if case .failure = result { model.error = language.text(.iosMdExportFailed) }
      model.archive = nil
    }
  }
  private func open(_ path: String) { model.open(path); sheet = .editor }
  private func fileButton(_ path: String) -> some View { Button { open(path) } label: { Label(path, systemImage: "doc.text") } }
  private var proposals: some View {
    Section(language.text(.agentMdProposals)) {
      if model.proposals.isEmpty { Text(language.text(.agentMdNoProposals)).foregroundStyle(.secondary) }
      ForEach(model.proposals) { proposal in
        Button { sheet = .proposal(proposal) } label: {
          VStack(alignment: .leading) {
            Text(proposal.rationale.isEmpty ? language.text(.agentMdWorkspaceChange) : proposal.rationale)
            Text(localizedProposalStatus(proposal.status, language)).font(.caption).foregroundStyle(.secondary)
          }
        }
      }
    }
  }
  private var heartbeat: some View {
    Section(language.text(.agentMdHeartbeatTitle)) {
      if model.heartbeat.isEmpty { Text(language.text(.agentMdTaskDefinitions)).foregroundStyle(.secondary) }
      ForEach(model.heartbeat) { task in
        DisclosureGroup(task.title ?? task.key) {
          LabeledContent(language.text(.iosTaskStatus), value: language.text(task.enabled == true ? .agentEnabled : .autoPaused))
          if let timezone = task.timezone { LabeledContent(language.text(.iosTimeZone), value: timezone) }
          if let runner = task.runnerAgentId, let name = runners[runner] { LabeledContent(language.text(.iosMdRunner), value: name) }
          if let prompt = task.prompt { Text(prompt).textSelection(.enabled) }
          if task.enabled == true || !remote {
            Button(language.text(task.enabled == true ? .agentPauseTask : .agentMdEnableReviewedTask)) { Task { await model.setHeartbeat(task) } }
          } else if !runners.isEmpty {
            Menu(language.text(.iosMdEnableWith)) {
              ForEach(runners.keys.sorted(), id: \.self) { runner in
                Button(runners[runner] ?? runner) { Task { await model.setHeartbeat(task, runner: runner) } }
              }
            }
          }
        }
      }
    }
  }
  @ViewBuilder private func management(_ workspace: MarkdownWorkspace) -> some View {
    Section(language.text(.iosMdWorkspaceSettings)) {
      Button(language.text(.iosMdTimezoneJournaling)) { sheet = .settings }
      if workspace.bootstrap?.status == "pending" {
        Button(language.text(.iosMdReviewBootstrap)) { open("BOOTSTRAP.md") }
        Button(language.text(.agentMdCompleteSetup)) { Task { await model.update("/bootstrap", values: ["action":"complete"], success: language.text(.agentMdSetupCompleted), language: language) } }
        Button(language.text(.agentMdUseDefaults)) { Task { await model.update("/bootstrap", values: ["action":"skip"], success: language.text(.agentMdSetupCompleted), language: language) } }
      }
      if workspace.revision > 0 {
        TextField(language.text(.iosMdEarlierRevision), text: $restoreRevision).keyboardType(.numberPad)
        Button(language.text(.agentMdRestoreRevision)) {
          guard let revision = Int(restoreRevision), revision >= 0, revision < workspace.revision else { model.error = language.text(.iosMdEnterEarlierRevision); return }
          Task { await model.update("/restore", values: ["revision":revision], success: language.text(.agentMdRevisionRestored), language: language) }
        }
      }
    }
    Section(language.text(.agentMdImportExport)) {
      Button(language.text(.agentMdImportFolder)) { importing = true }
      if let preview = model.importPreview {
        ForEach(Array(preview.changes.enumerated()), id: \.offset) { _, item in
          DisclosureGroup(localizedImportOp(item.op, language) + " · " + item.path) {
            LabeledContent(language.text(.agentMdCurrentSavedText)) { Text(workspace.file(item.path)?.content ?? language.text(.agentMdNewFile)).textSelection(.enabled) }
            LabeledContent(language.text(.agentMdIncomingText)) { Text(item.content ?? language.text(.agentMdFileRemoved)).textSelection(.enabled) }
          }
        }
        Button(language.text(.iosMdApplyReviewedImport)) { Task { await model.applyImport(language: language) } }
        Button(language.text(.agentMdCancelImport), role: .cancel) { model.cancelImport() }
      }
      Button(language.text(.iosMdExportFolder)) { export(as: .folder) }
      Button(language.text(.agentMdExportJson)) { export(as: .json) }
    }
    Section(language.text(.agentMdExternalAccess)) {
      ForEach(model.grants) { grant in
        DisclosureGroup(grant.name) {
          if let reads = grant.readPaths, !reads.isEmpty { Text(language.text(.agentMdRead) + " · " + reads.joined(separator: ", ")) }
          if let writes = grant.proposePaths, !writes.isEmpty { Text(language.text(.agentMdPropose) + " · " + writes.joined(separator: ", ")) }
          if grant.active == false { Text(language.text(.agentMdInactive)).foregroundStyle(.secondary) }
          else { Button(language.text(.agentMdRevokeAccess), role: .destructive) { Task { await model.revoke(grant) } } }
        }
      }
      Button(language.text(.agentMdCreateAccess)) { sheet = .grant }
    }
  }
  private func export(as type: UTType) {
    Task {
      await model.prepareExport()
      guard model.archive != nil else { return }
      exportType = type
      exporting = true
    }
  }
}

struct AgentOverviewDocumentEditor: View {
  @Environment(\.interfaceLanguage) private var language
  @State private var model: MarkdownWorkspaceModel
  let document: AgentOverviewDocument
  let allowsEditing: Bool
  let memoryFallback: AgentMemoryList?
  let didSave: @MainActor () async -> Void

  init(client: ServiceClient, agentID: String, document: AgentOverviewDocument,
    allowsEditing: Bool, memoryFallback: AgentMemoryList?,
    isCurrent: @escaping @MainActor () -> Bool, didSave: @escaping @MainActor () async -> Void) {
    _model = State(initialValue: .init(client: client, agentID: agentID, isCurrent: isCurrent))
    self.document = document
    self.allowsEditing = allowsEditing
    self.memoryFallback = memoryFallback
    self.didSave = didSave
  }

  var body: some View {
    MarkdownFileEditor(model: model, document: document, allowsEditing: allowsEditing,
      memoryFallback: memoryFallback, didSave: didSave)
      .task { await model.load(opening: document, language: language) }
  }
}

private struct MarkdownFileEditor: View {
  @Bindable var model: MarkdownWorkspaceModel
  @Environment(\.interfaceLanguage) private var language
  var document: AgentOverviewDocument? = nil
  var allowsEditing = true
  var memoryFallback: AgentMemoryList? = nil
  var didSave: (@MainActor () async -> Void)? = nil
  @Environment(\.dismiss) private var dismiss
  @State private var removing = false
  var body: some View {
    NavigationStack {
      Form {
        if let draft = model.draft {
          if let document {
            Section {
              LabeledContent(document.rawValue, value: "v\(draft.revision)")
              Text(document.contextDescription(language)).font(.footnote).foregroundStyle(.secondary)
            }
          }
          if let conflict = draft.conflict {
            Section(language.text(.agentMdSavedFileChanged)) {
              LabeledContent(language.text(.agentMdDraftBase)) { Text(draft.original).textSelection(.enabled) }
              LabeledContent(language.text(.agentMdLatestSaved)) { Text(conflict).textSelection(.enabled) }
              Button(language.text(.agentMdKeepDraftLatest)) { model.adoptLatest(keepDraft: true) }
              Button(language.text(.agentMdUseLatestFile)) { model.adoptLatest(keepDraft: false) }
            }
          }
          Section(language.text(.agentMdMarkdown)) {
            if allowsEditing {
              TextEditor(text: Binding(get: { model.draft?.text ?? "" }, set: { model.draft?.text = $0 }))
                .font(.system(.body, design: .monospaced)).frame(minHeight: 220)
                .textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityLabel(language.text(.agentMdMarkdown))
                .accessibilityIdentifier(document == nil ? "workspace-file-editor" : "agent-workspace-document-editor")
                .disabled(model.busy)
                // An empty file left a blank box with no hint that anything belongs there.
                .overlay(alignment: .topLeading) {
                  if (model.draft?.text ?? "").isEmpty {
                    Text(language.text(.iosMdWriteMarkdown)).font(.system(.body, design: .monospaced)).foregroundStyle(.tertiary)
                      .padding(.horizontal, 5).padding(.vertical, 8).allowsHitTesting(false)
                  }
                }
            } else {
              Text(draft.text.isEmpty ? language.text(.iosMdNoEligibleMemories) : draft.text).textSelection(.enabled)
                .accessibilityIdentifier("agent-workspace-document-preview")
            }
          }
          if !allowsEditing {
            if let memoryFallback {
              NavigationLink(language.text(.iosMdEditCuratedMemories)) {
                memoryFallback.onDisappear { Task { await model.load(opening: .memory, language: language) } }
              }.accessibilityIdentifier("agent-workspace-curated-memory")
            } else {
              Text(language.text(.iosMdMemoryNeedsUpdate)).foregroundStyle(.secondary)
            }
          }
          if allowsEditing, draft.hash != nil, document != .memory {
            Button(language.text(markdownRoots.contains(draft.path) ? .agentMdResetFile : .agentMdRemoveFile), role: .destructive) { removing = true }
              .disabled(draft.conflict != nil || model.busy)
          }
        } else if let document {
          if model.enrollmentRequired {
            Text(language.text(.iosMdEnrollForEdit)).foregroundStyle(.secondary)
          } else if model.busy || model.error == nil {
            ProgressView(language.text(.iosMdOpeningDocument).replacingOccurrences(of: "{name}", with: document.rawValue))
          } else {
            Button(language.text(.prefsTryAgain)) { Task { await model.load(opening: document, language: language) } }
          }
        }
        if let error = model.error { Text(language.workspaceMessageText(error)).foregroundStyle(.secondary) }
      }
      .navigationTitle(document?.title(language) ?? model.draft?.path ?? language.text(.iosMdEditFile)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(language.text(document == nil ? .settingsClose : .iosCancel)) { dismiss() }.disabled(model.busy) }
        ToolbarItem(placement: .confirmationAction) {
          if allowsEditing {
            Button(language.text(.iosSave)) { Task { await save() } }
              .disabled(model.busy || model.draft == nil || model.draft?.conflict != nil)
              .accessibilityIdentifier(document == nil ? "workspace-file-save" : "agent-workspace-document-save")
          }
        }
      }
      .confirmationDialog(removalTitle, isPresented: $removing, titleVisibility: .visible) {
        Button(removalAction, role: .destructive) { Task { await save(remove: true) } }
        Button(language.text(.iosCancel), role: .cancel) {}
      } message: {
        Text(removalMessage)
      }
    }
    .interactiveDismissDisabled(model.busy)
  }

  // The service empties a root document to its default and deletes anything else, so the
  // dialog has to name the action the button actually performs.
  private var removalIsReset: Bool { markdownRoots.contains(model.draft?.path ?? "") }
  private var removalTitle: String { removalIsReset ? language.text(.iosMdResetThisFile) : language.text(.iosMdRemoveThisFileQuestion) }
  private var removalAction: String { removalIsReset ? language.text(.viewReset) : language.text(.captureRemove) }
  private var removalMessage: String {
    removalIsReset ? language.text(.iosMdResetMessage) : language.text(.iosMdRemoveMessage)
  }

  private func save(remove: Bool = false) async {
    await model.save(remove: remove, refreshLists: document == nil, language: language)
    guard model.draft == nil else { return }
    dismiss()
    await didSave?()
  }
}

private struct MarkdownProposalReview: View {
  @Bindable var model: MarkdownWorkspaceModel
  @Environment(\.interfaceLanguage) private var language
  let proposal: MarkdownProposal
  @State private var changes: [MarkdownProposal.Change]
  @Environment(\.dismiss) private var dismiss
  init(model: MarkdownWorkspaceModel, proposal: MarkdownProposal) {
    self.model = model
    self.proposal = proposal
    _changes = State(initialValue: proposal.changes)
  }
  var body: some View {
    NavigationStack {
      Form {
        Section(language.text(.iosMdProposedWorkspaceChange)) {
          Text(proposal.rationale)
          if let actor = proposal.actorLabel { Text(actor).foregroundStyle(.secondary) }
          Text(localizedProposalStatus(proposal.status, language)).foregroundStyle(.secondary)
        }
        ForEach(changes.indices, id: \.self) { i in
          Section(changes[i].path) {
            if let content = model.workspace?.file(changes[i].path)?.content {
              DisclosureGroup(language.text(.agentMdCurrentSavedText)) { Text(content).textSelection(.enabled) }
            }
            if changes[i].op == "delete" { Text(language.text(.iosMdRemoveThisFile)) }
            else {
              TextEditor(text: Binding(get: { changes[i].content ?? "" }, set: { changes[i].content = $0 }))
                .font(.system(.body, design: .monospaced)).frame(minHeight: 100)
                .disabled(proposal.status != "pending").accessibilityLabel(language.text(.agentMdProposedMarkdown))
            }
          }
        }
        if let sources = proposal.sources, !sources.isEmpty {
          Section(language.text(.iosMdSourcesSection)) {
            ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
              NavigationLink(language.text(.agentMdInspectSourceVersion).replacingOccurrences(of: "{version}", with: String(source.version))) { MarkdownProposalSourceView(model: model, source: source) }
            }
          }
        }
        if proposal.status == "pending" {
          Section {
            Button(language.text(.agentMdApproveProposal)) { review("approve") }
            if proposal.baseRevision != model.workspace?.revision { Button(language.text(.agentMdRebaseProposal)) { review("rebase") } }
            Button(language.text(.agentMdReject), role: .destructive) { review("reject") }
          }.disabled(model.busy)
        }
        if let error = model.error { Text(language.workspaceMessageText(error)).foregroundStyle(.secondary) }
      }
      .navigationTitle(language.text(.iosMdReviewProposal)).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(language.text(.settingsClose)) { dismiss() }.disabled(model.busy) } }
    }
    .interactiveDismissDisabled(model.busy)
  }
  private func review(_ action: String) {
    Task {
      await model.review(proposal, action: action, changes: changes.elementsEqual(proposal.changes, by: { $0.content == $1.content }) ? nil : changes, language: language)
      if model.error == nil { dismiss() }
    }
  }
}

private struct MarkdownProposalSourceView: View {
  @Environment(\.interfaceLanguage) private var language
  let model: MarkdownWorkspaceModel
  let source: MarkdownProposalSource
  @State private var text: String?
  @State private var error: String?
  var body: some View {
    ScrollView {
      if let text { Text(text).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
      else if let error { Text(language.workspaceMessageText(error)).foregroundStyle(.secondary) }
      else { ProgressView(language.text(.iosLibraryLoadingSource)) }
    }.padding(20).navigationTitle(language.text(.iosMdSourceVersion).replacingOccurrences(of: "{version}", with: String(source.version)))
      .task {
        do { text = try await model.read(source, language: language) }
        catch is CancellationError { }
        catch { self.error = error.localizedDescription }
      }
  }
}

private struct MarkdownGrantEditor: View {
  @Bindable var model: MarkdownWorkspaceModel
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var reads: Set<String> = []
  @State private var proposals: Set<String> = []
  @State private var allowSources = false
  var body: some View {
    NavigationStack {
      Form {
        if let token = model.token {
          Section(language.text(.iosMdCredential)) {
            Text(language.text(.agentMdCredentialOnce))
            Button(language.text(.agentMdCopyCredential), systemImage: "doc.on.doc") { UIPasteboard.general.setItems([[UTType.plainText.identifier: token]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)]) }
          }
        } else {
          Section { TextField(language.text(.agentMdIntegrationName), text: $name) }
          Section(language.text(.agentMdRead)) { paths($reads) }
          Section(language.text(.iosMdProposeChanges)) { paths($proposals) }
          Section { Toggle(language.text(.agentMdAllowSources), isOn: $allowSources) }
          if let error = model.error { Text(language.workspaceMessageText(error)).foregroundStyle(.secondary) }
        }
      }
      .navigationTitle(language.text(.agentMdExternalAccess)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(language.text(model.token == nil ? .iosCancel : .iosDone)) { dismiss() }.disabled(model.busy) }
        if model.token == nil {
          ToolbarItem(placement: .confirmationAction) {
            Button(language.text(.agentMdOpCreate)) { Task { await model.createGrant(name: name, reads: reads, proposals: proposals, allowSources: allowSources, language: language) } }
              .disabled(model.busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (reads.isEmpty && proposals.isEmpty))
          }
        }
      }
    }
    .interactiveDismissDisabled(model.busy)
    .onDisappear { model.token = nil }
  }
  private func paths(_ selection: Binding<Set<String>>) -> some View {
    ForEach(markdownRoots + markdownDirectories, id: \.self) { path in
      Toggle(path, isOn: Binding(get: { selection.wrappedValue.contains(path) }, set: { enabled in
        if enabled { selection.wrappedValue.insert(path) } else { selection.wrappedValue.remove(path) }
      }))
    }
  }
}

private struct MarkdownSettingsEditor: View {
  @Bindable var model: MarkdownWorkspaceModel
  let remote: Bool
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @State private var timezone: String
  @State private var journal: Bool
  @State private var allowOffline: Bool
  init(model: MarkdownWorkspaceModel, remote: Bool) {
    self.model = model
    self.remote = remote
    _timezone = State(initialValue: model.workspace?.settings?.timezone ?? "UTC")
    _journal = State(initialValue: model.workspace?.settings?.autoJournal ?? false)
    _allowOffline = State(initialValue: model.workspace?.settings?.allowOffline ?? false)
  }
  var body: some View {
    NavigationStack {
      Form {
        TextField(language.text(.iosTimeZone), text: $timezone).textInputAutocapitalization(.never).autocorrectionDisabled()
        Toggle(language.text(.agentMdAutoJournal), isOn: $journal)
        if remote { Toggle(language.text(.agentMdAllowOffline), isOn: $allowOffline) }
        if let error = model.error { Text(language.workspaceMessageText(error)).foregroundStyle(.secondary) }
      }
      .navigationTitle(language.text(.iosMdWorkspaceSettings)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosCancel)) { dismiss() }.disabled(model.busy) }
        ToolbarItem(placement: .confirmationAction) {
          Button(language.text(.iosSave)) {
            Task {
              await model.update("/settings", method: "PATCH", values: ["timezone":timezone, "auto_journal":journal, "allow_offline":allowOffline], success: language.text(.agentMdSettingsSaved), language: language)
              if model.error == nil { dismiss() }
            }
          }.disabled(model.busy || timezone.isEmpty)
        }
      }
    }
    .interactiveDismissDisabled(model.busy)
  }
}

private func localizedProposalStatus(_ status: String, _ language: InterfaceLanguage) -> String {
  switch status {
  case "pending": language.text(.agentMdStatusPending)
  case "approved", "complete": language.text(.agentMdStatusApproved)
  case "rejected": language.text(.iosMdStatusRejected)
  case "stale": language.text(.agentMdStatusStale)
  default: status.capitalized
  }
}

private func localizedImportOp(_ op: String, _ language: InterfaceLanguage) -> String {
  switch op {
  case "create": language.text(.agentMdOpCreate)
  case "replace", "update": language.text(.agentMdOpReplace)
  case "delete", "remove": language.text(.agentMdOpDelete)
  default: op.capitalized
  }
}
