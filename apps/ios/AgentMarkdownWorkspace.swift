import SwiftUI
import UniformTypeIdentifiers
import UIKit

struct AgentMarkdownWorkspaceView: View {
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
        Section { LabeledContent("Revision", value: String(workspace.revision)) }
        Section("Files") {
          ForEach(markdownRoots, id: \.self) { path in fileButton(path) }
        }
        Section("Directories") {
          ForEach(markdownDirectories, id: \.self) { prefix in
            DisclosureGroup {
              ForEach(workspace.files.filter { $0.path.hasPrefix(prefix) }) { file in fileButton(file.path) }
              Button("New file", systemImage: "plus") { createUnder = prefix; filename = "" }
            } label: {
              Text(prefix).foregroundStyle(liveGreen)
            }
          }
        }
        proposals
        heartbeat
        management(workspace)
      } else if model.busy { ProgressView("Loading workspace…") }
      else if model.enrollmentRequired && remote {
        Section {
          Button("Enroll Mac Agent") { Task { await model.enroll(prompt: prompt, soul: soul) } }
          Text("Start from this Mac Agent’s last acknowledged instructions.").font(.footnote)
        }
      } else { Button("Retry workspace") { Task { await model.load() } } }
      if let error = model.error { Section { Text(error).foregroundStyle(.secondary) } }
      if let status = model.status { Section { Text(status).foregroundStyle(.secondary) } }
      if !model.failedLists.isEmpty {
        Section { Text("Could not load \(model.failedLists.joined(separator: ", ")).").font(.footnote) }
      }
    }
    .navigationTitle("Markdown workspace")
    .disabled(model.busy)
    .refreshable { await model.load() }
    .task { if model.workspace == nil { await model.load() } }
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
    .alert("New workspace file", isPresented: Binding(get: { createUnder != nil }, set: { if !$0 { createUnder = nil } })) {
      TextField("File name", text: $filename)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
      Button("Cancel", role: .cancel) { createUnder = nil }
      Button("Open editor") {
        guard let prefix = createUnder else { return }
        let path = prefix + filename.trimmingCharacters(in: .whitespacesAndNewlines)
        guard MarkdownArchive.validPath(path) else { model.error = "Choose a valid file name."; return }
        open(path)
      }
    } message: {
      switch createUnder {
      case "memory/": Text("Use YYYY-MM-DD.md for a journal day.")
      case "skills/": Text("Enter a Skill and file, such as reading/SKILL.md.")
      case "tools/": Text("Use a Markdown note or JSON tool descriptor.")
      default: Text("Enter a relative Markdown path within this directory.")
      }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.folder, .json, UTType(filenameExtension: "md") ?? .plainText, .plainText], allowsMultipleSelection: true) { result in
      if case .success(let urls) = result { Task { await model.previewImport(urls) } }
    }
    .fileExporter(isPresented: $exporting, document: model.archive, contentType: exportType, defaultFilename: "workspace") { result in
      if case .failure = result { model.error = "The workspace could not be exported." }
      model.archive = nil
    }
  }
  private func open(_ path: String) { model.open(path); sheet = .editor }
  private func fileButton(_ path: String) -> some View { Button { open(path) } label: { Label(path, systemImage: "doc.text") } }
  private var proposals: some View {
    Section("Proposals") {
      if model.proposals.isEmpty { Text("No proposals.").foregroundStyle(.secondary) }
      ForEach(model.proposals) { proposal in
        Button { sheet = .proposal(proposal) } label: {
          VStack(alignment: .leading) {
            Text(proposal.rationale.isEmpty ? "Workspace change" : proposal.rationale)
            Text(proposal.status.capitalized).font(.caption).foregroundStyle(.secondary)
          }
        }
      }
    }
  }
  private var heartbeat: some View {
    Section("Heartbeat") {
      if model.heartbeat.isEmpty { Text("No task definitions in HEARTBEAT.md.").foregroundStyle(.secondary) }
      ForEach(model.heartbeat) { task in
        DisclosureGroup(task.title ?? task.key) {
          LabeledContent("Status", value: task.enabled == true ? "Enabled" : "Paused")
          if let timezone = task.timezone { LabeledContent("Time zone", value: timezone) }
          if let runner = task.runnerAgentId, let name = runners[runner] { LabeledContent("Runner", value: name) }
          if let prompt = task.prompt { Text(prompt).textSelection(.enabled) }
          if task.enabled == true || !remote {
            Button(task.enabled == true ? "Pause task" : "Enable reviewed task") { Task { await model.setHeartbeat(task) } }
          } else if !runners.isEmpty {
            Menu("Enable reviewed task with…") {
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
    Section("Workspace settings") {
      Button("Time zone and journaling") { sheet = .settings }
      if workspace.bootstrap?.status == "pending" {
        Button("Review BOOTSTRAP.md") { open("BOOTSTRAP.md") }
        Button("Complete setup") { Task { await model.update("/bootstrap", values: ["action":"complete"], success: "Setup completed.") } }
        Button("Use defaults") { Task { await model.update("/bootstrap", values: ["action":"skip"], success: "Setup completed.") } }
      }
      if workspace.revision > 0 {
        TextField("Earlier revision", text: $restoreRevision).keyboardType(.numberPad)
        Button("Restore revision") {
          guard let revision = Int(restoreRevision), revision >= 0, revision < workspace.revision else { model.error = "Enter an earlier workspace revision."; return }
          Task { await model.update("/restore", values: ["revision":revision], success: "Revision restored.") }
        }
      }
    }
    Section("Import & export") {
      Button("Import workspace") { importing = true }
      if let preview = model.importPreview {
        ForEach(Array(preview.changes.enumerated()), id: \.offset) { _, item in
          DisclosureGroup("\(item.op.capitalized) · \(item.path)") {
            LabeledContent("Current saved text") { Text(workspace.file(item.path)?.content ?? "New file").textSelection(.enabled) }
            LabeledContent("Incoming text") { Text(item.content ?? "File removed.").textSelection(.enabled) }
          }
        }
        Button("Apply reviewed import") { Task { await model.applyImport() } }
        Button("Cancel import", role: .cancel) { model.cancelImport() }
      }
      Button("Export workspace folder") { export(as: .folder) }
      Button("Export JSON archive") { export(as: .json) }
    }
    Section("External access") {
      ForEach(model.grants) { grant in
        DisclosureGroup(grant.name) {
          if let reads = grant.readPaths, !reads.isEmpty { Text("Read · " + reads.joined(separator: ", ")) }
          if let writes = grant.proposePaths, !writes.isEmpty { Text("Propose · " + writes.joined(separator: ", ")) }
          if grant.active == false { Text("Inactive").foregroundStyle(.secondary) }
          else { Button("Revoke access", role: .destructive) { Task { await model.revoke(grant) } } }
        }
      }
      Button("Create external access") { sheet = .grant }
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
      .task { await model.load(opening: document) }
  }
}

private struct MarkdownFileEditor: View {
  @Bindable var model: MarkdownWorkspaceModel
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
              Text(document.contextDescription).font(.footnote).foregroundStyle(.secondary)
            }
          }
          if let conflict = draft.conflict {
            Section("The saved file changed") {
              LabeledContent("Original draft base") { Text(draft.original).textSelection(.enabled) }
              LabeledContent("Latest saved text") { Text(conflict).textSelection(.enabled) }
              Button("Keep draft against latest") { model.adoptLatest(keepDraft: true) }
              Button("Use latest file") { model.adoptLatest(keepDraft: false) }
            }
          }
          Section("Markdown") {
            if allowsEditing {
              TextEditor(text: Binding(get: { model.draft?.text ?? "" }, set: { model.draft?.text = $0 }))
                .font(.system(.body, design: .monospaced)).frame(minHeight: 220)
                .textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityLabel("Markdown")
                .accessibilityIdentifier(document == nil ? "workspace-file-editor" : "agent-workspace-document-editor")
                .disabled(model.busy)
                // An empty file left a blank box with no hint that anything belongs there.
                .overlay(alignment: .topLeading) {
                  if (model.draft?.text ?? "").isEmpty {
                    Text("Write Markdown…").font(.system(.body, design: .monospaced)).foregroundStyle(.tertiary)
                      .padding(.horizontal, 5).padding(.vertical, 8).allowsHitTesting(false)
                  }
                }
            } else {
              Text(draft.text.isEmpty ? "No eligible memories." : draft.text).textSelection(.enabled)
                .accessibilityIdentifier("agent-workspace-document-preview")
            }
          }
          if !allowsEditing {
            if let memoryFallback {
              NavigationLink("Edit curated memories") {
                memoryFallback.onDisappear { Task { await model.load(opening: .memory) } }
              }.accessibilityIdentifier("agent-workspace-curated-memory")
            } else {
              Text("This service needs an update to safely edit the Memory file.").foregroundStyle(.secondary)
            }
          }
          if allowsEditing, draft.hash != nil, document != .memory {
            Button(markdownRoots.contains(draft.path) ? "Reset file" : "Remove file", role: .destructive) { removing = true }
              .disabled(draft.conflict != nil || model.busy)
          }
        } else if let document {
          if model.enrollmentRequired {
            Text("Enroll this Mac Agent in Markdown workspace to edit its files.").foregroundStyle(.secondary)
          } else if model.busy || model.error == nil {
            ProgressView("Opening \(document.rawValue)…")
          } else {
            Button("Try again") { Task { await model.load(opening: document) } }
          }
        }
        if let error = model.error { Text(error).foregroundStyle(.secondary) }
      }
      .navigationTitle(document?.title ?? model.draft?.path ?? "Edit file").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(document == nil ? "Close" : "Cancel") { dismiss() }.disabled(model.busy) }
        ToolbarItem(placement: .confirmationAction) {
          if allowsEditing {
            Button("Save") { Task { await save() } }
              .disabled(model.busy || model.draft == nil || model.draft?.conflict != nil)
              .accessibilityIdentifier(document == nil ? "workspace-file-save" : "agent-workspace-document-save")
          }
        }
      }
      .confirmationDialog(removalTitle, isPresented: $removing, titleVisibility: .visible) {
        Button(removalAction, role: .destructive) { Task { await save(remove: true) } }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text(removalMessage)
      }
    }
    .interactiveDismissDisabled(model.busy)
  }

  // The service empties a root document to its default and deletes anything else, so the
  // dialog has to name the action the button actually performs.
  private var removalIsReset: Bool { markdownRoots.contains(model.draft?.path ?? "") }
  private var removalTitle: String { removalIsReset ? "Reset this file?" : "Remove this file?" }
  private var removalAction: String { removalIsReset ? "Reset" : "Remove" }
  private var removalMessage: String {
    removalIsReset
      ? "Its saved text is replaced with the default. You can restore an earlier revision from the workspace."
      : "The file is removed from this workspace. You can restore an earlier revision from the workspace."
  }

  private func save(remove: Bool = false) async {
    await model.save(remove: remove, refreshLists: document == nil)
    guard model.draft == nil else { return }
    dismiss()
    await didSave?()
  }
}

private struct MarkdownProposalReview: View {
  @Bindable var model: MarkdownWorkspaceModel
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
        Section("Proposed workspace change") {
          Text(proposal.rationale)
          if let actor = proposal.actorLabel { Text(actor).foregroundStyle(.secondary) }
          Text(proposal.status.capitalized).foregroundStyle(.secondary)
        }
        ForEach(changes.indices, id: \.self) { i in
          Section(changes[i].path) {
            if let content = model.workspace?.file(changes[i].path)?.content {
              DisclosureGroup("Current saved text") { Text(content).textSelection(.enabled) }
            }
            if changes[i].op == "delete" { Text("Remove this file") }
            else {
              TextEditor(text: Binding(get: { changes[i].content ?? "" }, set: { changes[i].content = $0 }))
                .font(.system(.body, design: .monospaced)).frame(minHeight: 100)
                .disabled(proposal.status != "pending").accessibilityLabel("Proposed Markdown")
            }
          }
        }
        if let sources = proposal.sources, !sources.isEmpty {
          Section("Sources") {
            ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
              NavigationLink("Inspect source version \(source.version)") { MarkdownProposalSourceView(model: model, source: source) }
            }
          }
        }
        if proposal.status == "pending" {
          Section {
            Button("Approve proposal") { review("approve") }
            if proposal.baseRevision != model.workspace?.revision { Button("Rebase proposal") { review("rebase") } }
            Button("Reject", role: .destructive) { review("reject") }
          }.disabled(model.busy)
        }
        if let error = model.error { Text(error).foregroundStyle(.secondary) }
      }
      .navigationTitle("Review proposal").navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.disabled(model.busy) } }
    }
    .interactiveDismissDisabled(model.busy)
  }
  private func review(_ action: String) {
    Task {
      await model.review(proposal, action: action, changes: changes.elementsEqual(proposal.changes, by: { $0.content == $1.content }) ? nil : changes)
      if model.error == nil { dismiss() }
    }
  }
}

private struct MarkdownProposalSourceView: View {
  let model: MarkdownWorkspaceModel
  let source: MarkdownProposalSource
  @State private var text: String?
  @State private var error: String?
  var body: some View {
    ScrollView {
      if let text { Text(text).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
      else if let error { Text(error).foregroundStyle(.secondary) }
      else { ProgressView("Loading source…") }
    }.padding(20).navigationTitle("Source · version \(source.version)")
      .task {
        do { text = try await model.read(source) }
        catch is CancellationError { }
        catch { self.error = error.localizedDescription }
      }
  }
}

private struct MarkdownGrantEditor: View {
  @Bindable var model: MarkdownWorkspaceModel
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var reads: Set<String> = []
  @State private var proposals: Set<String> = []
  @State private var allowSources = false
  var body: some View {
    NavigationStack {
      Form {
        if let token = model.token {
          Section("Credential") {
            Text("Copy this credential now. It is shown once.")
            Button("Copy credential", systemImage: "doc.on.doc") { UIPasteboard.general.setItems([[UTType.plainText.identifier: token]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)]) }
          }
        } else {
          Section { TextField("Integration name", text: $name) }
          Section("Read") { paths($reads) }
          Section("Propose changes") { paths($proposals) }
          Section { Toggle("Allow source-linked content", isOn: $allowSources) }
          if let error = model.error { Text(error).foregroundStyle(.secondary) }
        }
      }
      .navigationTitle("External access").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(model.token == nil ? "Cancel" : "Done") { dismiss() }.disabled(model.busy) }
        if model.token == nil {
          ToolbarItem(placement: .confirmationAction) {
            Button("Create") { Task { await model.createGrant(name: name, reads: reads, proposals: proposals, allowSources: allowSources) } }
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
        TextField("Time zone", text: $timezone).textInputAutocapitalization(.never).autocorrectionDisabled()
        Toggle("Automatically append to the daily journal", isOn: $journal)
        if remote { Toggle("Allow Mac chat without workspace context when offline", isOn: $allowOffline) }
        if let error = model.error { Text(error).foregroundStyle(.secondary) }
      }
      .navigationTitle("Workspace settings").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(model.busy) }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            Task {
              await model.update("/settings", method: "PATCH", values: ["timezone":timezone, "auto_journal":journal, "allow_offline":allowOffline], success: "Workspace settings saved.")
              if model.error == nil { dismiss() }
            }
          }.disabled(model.busy || timezone.isEmpty)
        }
      }
    }
    .interactiveDismissDisabled(model.busy)
  }
}
