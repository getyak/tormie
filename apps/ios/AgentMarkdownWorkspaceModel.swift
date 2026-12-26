import SwiftUI
import UniformTypeIdentifiers

let markdownRoots = ["AGENTS.md", "SOUL.md", "IDENTITY.md", "USER.md", "MEMORY.md", "HEARTBEAT.md", "BOOTSTRAP.md"]
let markdownDirectories = ["memory/", "skills/", "tools/", "blogs/"]

enum AgentOverviewDocument: String, Identifiable {
  case soul = "SOUL.md"
  case memory = "MEMORY.md"
  case instructions = "AGENTS.md"

  var id: String { rawValue }
  func title(_ language: InterfaceLanguage) -> String {
    switch self {
    case .soul: language.text(.iosSpaceSoul)
    case .memory: language.text(.iosSpaceMemory)
    case .instructions: language.text(.agentInstructions)
    }
  }
  func contextDescription(_ language: InterfaceLanguage) -> String {
    switch self {
    case .soul: language.text(.iosMdSoulContext)
    case .memory: language.text(.iosMdMemoryContext)
    case .instructions: language.text(.iosMdInstructionsContext)
    }
  }
}

struct MarkdownWorkspace: Decodable, Sendable {
  struct Settings: Decodable, Sendable {
    let timezone: String?
    let autoJournal: Bool?
    let allowOffline: Bool?
  }
  struct Bootstrap: Decodable, Sendable { let status: String }
  let revision: Int
  let files: [MarkdownWorkspaceFile]
  let settings: Settings?
  let bootstrap: Bootstrap?

  func file(_ path: String) -> MarkdownWorkspaceFile? { files.first { $0.path == path } }
}

struct MarkdownWorkspaceFile: Codable, Sendable, Identifiable {
  var id: String { path }
  let path: String
  let content: String
  var hash: String? = nil
}

private struct MarkdownRevisionResponse: Decodable, Sendable { let workspace: MarkdownWorkspace }
private struct MarkdownProposalResponse: Decodable, Sendable { let proposals: [MarkdownProposal] }
struct MarkdownProposal: Decodable, Sendable, Identifiable {
  struct Change: Codable, Sendable {
    let op: String
    let path: String
    var content: String?
    let baseHash: String?
  }
  let id: String
  let version: Int
  let status: String
  let baseRevision: Int
  let rationale: String
  let actorLabel: String?
  let changes: [Change]
  let sources: [MarkdownProposalSource]?
}
struct MarkdownProposalSource: Decodable, Sendable {
  let recordId: String
  let version: Int
  let coordinate: String?
  let sourceHash: String?
}
private struct MarkdownGrantResponse: Decodable, Sendable { let grants: [MarkdownGrant] }
struct MarkdownGrant: Decodable, Sendable, Identifiable {
  let id: String
  let name: String
  let readPaths: [String]?
  let proposePaths: [String]?
  let expiresAt: String?
  let active: Bool?
}
private struct MarkdownTokenResponse: Decodable, Sendable { let token: String? }
private struct MarkdownHeartbeatResponse: Decodable, Sendable { let tasks: [MarkdownHeartbeat] }
struct MarkdownHeartbeat: Decodable, Sendable, Identifiable {
  var id: String { key }
  let key: String
  let title: String?
  let prompt: String?
  let timezone: String?
  let enabled: Bool?
  let runnerAgentId: String?
}
private struct MarkdownArchiveResponse: Decodable, Sendable { let archive: MarkdownArchive }
struct MarkdownImportPreview: Decodable, Sendable {
  struct Preview: Decodable, Sendable { let changes: [MarkdownProposal.Change] }
  let preview: Preview
}
private struct MarkdownAcknowledgement: Decodable, Sendable {}

struct MarkdownArchive: Codable, Sendable, FileDocument {
  static var readableContentTypes: [UTType] { [.folder, .json] }
  var revision: Int? = nil
  var directories: [String]? = nil
  var files: [MarkdownWorkspaceFile]

  init(files: [MarkdownWorkspaceFile]) { self.files = files }
  init(configuration: ReadConfiguration) throws {
    guard let data = configuration.file.regularFileContents else { throw WorkspaceError.invalidResponse }
    self = try JSONDecoder().decode(Self.self, from: data)
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
    if configuration.contentType == .json {
      return FileWrapper(regularFileWithContents: try JSONEncoder().encode(self))
    }
    let folder = FileWrapper(directoryWithFileWrappers: Dictionary(uniqueKeysWithValues:
      markdownDirectories.map { (String($0.dropLast()), FileWrapper(directoryWithFileWrappers: [:])) }))
    for file in files {
      guard Self.validPath(file.path) else { throw WorkspaceError.invalidResponse }
      var parts = file.path.split(separator: "/").map(String.init)
      let name = parts.removeLast()
      var destination = folder
      for part in parts {
        if let existing = destination.fileWrappers?[part] {
          guard existing.isDirectory else { throw WorkspaceError.invalidResponse }
          destination = existing
        } else {
          let child = FileWrapper(directoryWithFileWrappers: [:])
          child.preferredFilename = part
          destination.addFileWrapper(child)
          destination = child
        }
      }
      guard destination.fileWrappers?[name] == nil else { throw WorkspaceError.invalidResponse }
      let wrapper = FileWrapper(regularFileWithContents: Data(file.content.utf8))
      wrapper.preferredFilename = name
      destination.addFileWrapper(wrapper)
    }
    return folder
  }

  static func read(_ urls: [URL], language: InterfaceLanguage = .english) throws -> Self {
    var files: [MarkdownWorkspaceFile] = []
    var bytes = 0
    let keys: Set<URLResourceKey> = [.isRegularFileKey, .isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey]
    func append(_ url: URL, path: String) throws {
      let values = try url.resourceValues(forKeys: keys)
      guard values.isRegularFile == true, values.isSymbolicLink != true, validPath(path),
        let size = values.fileSize, size >= 0, size <= 2 * 1024 * 1024 - bytes, files.count < 512
      else { throw WorkspaceError.server(language.text(.iosMdUnsupportedFile)) }
      let data = try Data(contentsOf: url)
      guard data.count <= 2 * 1024 * 1024 - bytes, let content = String(data: data, encoding: .utf8)
      else { throw WorkspaceError.server(language.text(.iosMdSmallFile)) }
      bytes += data.count
      files.append(.init(path: path, content: content))
    }
    for url in urls {
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      let info = try url.resourceValues(forKeys: keys)
      guard info.isSymbolicLink != true else { throw WorkspaceError.invalidResponse }
      if info.isDirectory == true {
        let root = url.standardizedFileURL.path + "/"
        guard let children = FileManager.default.enumerator(at: url, includingPropertiesForKeys: Array(keys), options: [.skipsHiddenFiles])
        else { throw WorkspaceError.invalidResponse }
        for case let child as URL in children {
          let values = try child.resourceValues(forKeys: keys)
          guard values.isSymbolicLink != true, child.standardizedFileURL.path.hasPrefix(root) else { throw WorkspaceError.invalidResponse }
          if values.isDirectory == true { continue }
          try append(child, path: String(child.standardizedFileURL.path.dropFirst(root.count)))
        }
      } else {
        try append(url, path: url.lastPathComponent)
      }
    }
    if files.count == 1, let file = files.first, file.path.hasSuffix(".json"), file.path != "workspace.manifest.json" {
      return try JSONDecoder().decode(Self.self, from: Data(file.content.utf8))
    }
    return Self(files: files)
  }
  static func validPath(_ path: String) -> Bool {
    !path.isEmpty && !path.contains("\\") && !path.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) })
      && !path.split(separator: "/", omittingEmptySubsequences: false).contains(where: { $0.isEmpty || $0 == "." || $0 == ".." })
  }
}

@MainActor @Observable final class MarkdownWorkspaceModel {
  struct Draft: Identifiable {
    var id: String { path }
    let path: String
    var original: String
    var text: String
    var hash: String?
    var revision: Int
    var conflict: String?
  }
  var workspace: MarkdownWorkspace?
  var draft: Draft?
  var proposals: [MarkdownProposal] = []
  var grants: [MarkdownGrant] = []
  var heartbeat: [MarkdownHeartbeat] = []
  var error: String?
  var status: String?
  var busy = false
  var token: String?
  var archive: MarkdownArchive?
  var importPreview: MarkdownImportPreview.Preview?
  var failedLists: [String] = []
  var enrollmentRequired = false
  private var requestKeys: [Data: String] = [:]
  private var pendingImport: Data?
  private let client: ServiceClient
  private let path: String
  private let isCurrent: @MainActor () -> Bool

  init(client: ServiceClient, agentID: String, isCurrent: @escaping @MainActor () -> Bool) {
    self.client = client
    path = "agents/\(agentID)/workspace"
    self.isCurrent = isCurrent
  }

  private func run(_ operation: () async throws -> Void) async {
    guard !busy, isCurrent() else { return }
    busy = true
    error = nil
    status = nil
    defer { busy = false }
    do { try await operation() }
    catch is CancellationError { }
    catch { if isCurrent() { self.error = error.localizedDescription } }
  }
  private func send<T: Decodable & Sendable>(_ suffix: String, method: String, body: Data) async throws -> T {
    guard isCurrent(), !Task.isCancelled else { throw CancellationError() }
    let signature = Data((suffix + method).utf8) + body
    let key = requestKeys[signature] ?? UUID().uuidString
    requestKeys[signature] = key
    do {
      let response: T = try await client.request(path + suffix, method: method, body: body, idempotency: key)
      requestKeys.removeValue(forKey: signature)
      guard isCurrent(), !Task.isCancelled else { throw CancellationError() }
      return response
    } catch let error as ServiceRequestError {
      if error.status < 500 { requestKeys.removeValue(forKey: signature) }
      throw error
    }
  }
  private func fetch() async throws {
    do {
      let response: MarkdownRevisionResponse = try await client.request(path)
      guard isCurrent(), !Task.isCancelled else { throw CancellationError() }
      workspace = response.workspace
      enrollmentRequired = false
    } catch let error as ServiceRequestError where error.code == "workspace_not_enrolled" {
      guard isCurrent(), !Task.isCancelled else { throw CancellationError() }
      workspace = nil
      enrollmentRequired = true
    }
  }
  private func reloadLists(_ language: InterfaceLanguage = .english) async {
    async let proposalResult: MarkdownProposalResponse? = try? client.request(path + "/proposals")
    async let grantsResult: MarkdownGrantResponse? = try? client.request(path + "/grants")
    async let heartbeatResult: MarkdownHeartbeatResponse? = try? client.request(path + "/heartbeat")
    let (proposalResultValue, grantsResultValue, heartbeatResultValue) = await (proposalResult, grantsResult, heartbeatResult)
    guard isCurrent(), !Task.isCancelled else { return }
    failedLists = []
    if let proposalResultValue { proposals = proposalResultValue.proposals } else { failedLists.append(language.text(.agentMdProposals)) }
    if let grantsResultValue { grants = grantsResultValue.grants } else { failedLists.append(language.text(.agentMdExternalAccess)) }
    if let heartbeatResultValue { heartbeat = heartbeatResultValue.tasks } else { failedLists.append(language.text(.agentMdHeartbeatTitle)) }
  }
  func load(opening document: AgentOverviewDocument? = nil, language: InterfaceLanguage = .english) async {
    await run {
      try await fetch()
      if let document {
        if let workspace {
          guard workspace.file(document.rawValue) != nil else { throw WorkspaceError.invalidResponse }
          open(document.rawValue)
        }
      }
      else if workspace != nil { await reloadLists(language) }
    }
  }
  func enroll(prompt: String, soul: String, language: InterfaceLanguage = .english) async {
    await run {
      let response: MarkdownRevisionResponse = try await send("/enroll", method: "POST", body: encoded([
        "prompt": prompt, "soul": soul
      ]))
      workspace = response.workspace
      enrollmentRequired = false
      status = language.text(.agentMdMacEnrolled)
      await reloadLists(language)
    }
  }
  private func encoded(_ values: [String: Any]) throws -> Data {
    try JSONSerialization.data(withJSONObject: values, options: [.sortedKeys])
  }
  func read(_ evidence: MarkdownProposalSource, language: InterfaceLanguage = .english) async throws -> String {
    guard isCurrent() else { throw CancellationError() }
    let response = try await client.record(evidence.recordId)
    guard isCurrent(), !Task.isCancelled else { throw CancellationError() }
    guard response.record.id.caseInsensitiveCompare(evidence.recordId) == .orderedSame else { throw WorkspaceError.invalidResponse }
    let selected = response.record.version == evidence.version
      ? RecordVersion(version: response.record.version, text: response.record.text, createdAt: response.record.createdAt, meta: response.record.meta, kind: response.record.kind)
      : response.versions?.first { $0.version == evidence.version }
    guard let selected else { throw WorkspaceError.server(language.text(.iosMdSourceUnavailable)) }
    return selected.text(for: SourceReference(recordID: evidence.recordId, version: evidence.version, quote: "",
      coordinate: evidence.coordinate, sourceHash: evidence.sourceHash))
  }
  func open(_ path: String) {
    guard let workspace else { return }
    let file = workspace.file(path)
    draft = Draft(path: path, original: file?.content ?? "", text: file?.content ?? "",
      hash: file?.hash, revision: workspace.revision)
  }
  func adoptLatest(keepDraft: Bool) {
    guard var draft, let workspace else { return }
    let latest = workspace.file(draft.path)
    draft.original = latest?.content ?? ""
    draft.hash = latest?.hash
    draft.revision = workspace.revision
    draft.conflict = nil
    if !keepDraft { draft.text = draft.original }
    self.draft = draft
    error = nil
  }
  func save(remove: Bool = false, refreshLists: Bool = true, language: InterfaceLanguage = .english) async {
    guard let draft else { return }
    await run {
      var change: [String: Any] = ["op": remove ? "delete" : draft.hash == nil ? "create" : "replace", "path": draft.path]
      if let hash = draft.hash { change["base_hash"] = hash }
      if !remove { change["content"] = draft.text }
      do {
        let response: MarkdownRevisionResponse = try await send("", method: "PATCH", body: encoded([
          "expected_revision": draft.revision, "changes": [change]
        ]))
        workspace = response.workspace
        self.draft = nil
        status = remove ? (markdownRoots.contains(draft.path) ? language.text(.iosMdFileReset) : language.text(.agentMdFileRemoved)) : language.text(.agentMdFileSaved)
        if refreshLists { await reloadLists(language) }
      } catch let conflict as ServiceRequestError where conflict.status == 409 {
        try await fetch()
        self.draft?.conflict = workspace?.file(draft.path)?.content ?? language.text(.agentMdFileRemoved)
        throw conflict
      }
    }
  }
  func update(_ suffix: String, method: String = "POST", values: [String: Any], success: String, language: InterfaceLanguage = .english) async {
    guard let workspace else { return }
    await run {
      var payload = values
      payload["expected_revision"] = workspace.revision
      let response: MarkdownRevisionResponse = try await send(suffix, method: method, body: encoded(payload))
      self.workspace = response.workspace
      await reloadLists(language)
      if isCurrent() { status = success }
    }
  }
  func review(_ proposal: MarkdownProposal, action: String, changes: [MarkdownProposal.Change]?, language: InterfaceLanguage = .english) async {
    guard let workspace else { return }
    await run {
      var payload: [String: Any] = ["action": action, "expected_revision": workspace.revision, "proposal_version": proposal.version]
      if let changes, action != "reject" {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        payload["changes"] = try JSONSerialization.jsonObject(with: encoder.encode(changes))
      }
      let response: MarkdownRevisionResponse = try await send("/proposals/\(proposal.id)/review", method: "POST", body: encoded(payload))
      self.workspace = response.workspace
      await reloadLists(language)
      if isCurrent() { status = language.text(action == "approve" ? .agentMdProposalApproved : action == "reject" ? .agentMdProposalRejected : .agentMdProposalRebased) }
    }
  }
  func setHeartbeat(_ task: MarkdownHeartbeat, runner: String? = nil) async {
    guard let workspace else { return }
    await run {
      var payload: [String: Any] = ["enabled": task.enabled != true, "expected_revision": workspace.revision]
      if let runner { payload["runner_agent_id"] = runner }
      let response: MarkdownHeartbeatResponse = try await send("/heartbeat/\(task.key)", method: "POST", body: encoded(payload))
      heartbeat = response.tasks
      await fetchAfterHeartbeat()
    }
  }
  private func fetchAfterHeartbeat() async { try? await fetch() }
  func createGrant(name: String, reads: Set<String>, proposals: Set<String>, allowSources: Bool, language: InterfaceLanguage = .english) async {
    await run {
      let response: MarkdownTokenResponse = try await send("/grants", method: "POST", body: encoded([
        "name": name, "read_paths": reads.sorted(), "propose_paths": proposals.sorted(), "allow_sources": allowSources
      ]))
      token = response.token
      await reloadLists()
      if isCurrent(), token == nil { throw WorkspaceError.server(language.text(.agentMdCredentialGone)) }
    }
  }
  func revoke(_ grant: MarkdownGrant) async {
    await run {
      let _: MarkdownAcknowledgement = try await client.request(path + "/grants/" + grant.id, method: "DELETE")
      guard isCurrent() else { return }
      await reloadLists()
    }
  }
  func prepareExport() async {
    await run {
      let response: MarkdownArchiveResponse = try await client.request(path + "/export")
      guard isCurrent(), !Task.isCancelled else { return }
      archive = response.archive
    }
  }
  func previewImport(_ urls: [URL], language: InterfaceLanguage = .english) async {
    guard let workspace else { return }
    await run {
      let archive = try await Task.detached(priority: .userInitiated) { try MarkdownArchive.read(urls, language: language) }.value
      guard isCurrent(), !Task.isCancelled else { return }
      let files = archive.files.filter { $0.path != "workspace.manifest.json" }
      var payload: [String: Any] = ["expected_revision": workspace.revision,
        "files": files.map { ["path": $0.path, "content": $0.content] }]
      if let manifest = archive.files.first(where: { $0.path == "workspace.manifest.json" }) {
        payload["manifest"] = try JSONSerialization.jsonObject(with: Data(manifest.content.utf8))
      }
      let body = try encoded(payload)
      let response: MarkdownImportPreview = try await send("/import/preview", method: "POST", body: body)
      importPreview = response.preview
      pendingImport = body
    }
  }
  func cancelImport() { importPreview = nil; pendingImport = nil }
  func applyImport(language: InterfaceLanguage = .english) async {
    guard let pendingImport else { return }
    await run {
      let response: MarkdownRevisionResponse = try await send("/import", method: "POST", body: pendingImport)
      workspace = response.workspace
      cancelImport()
      await reloadLists(language)
      if isCurrent() { status = language.text(.agentMdWorkspaceImported) }
    }
  }
}
