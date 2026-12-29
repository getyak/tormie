import SwiftUI
import UIKit
import UniformTypeIdentifiers

enum DeveloperCredentialOutcome: Sendable {
  case created(DeveloperCredentialCreation, name: String, capability: DeveloperCapability)
  case declined
  case unconfirmed(name: String)
}

private struct CLIDeviceFlow: Equatable {
  var code = ""
  var review: CLIDeviceReview?
  var pending = ""
  var message = ""
  var error = false
  var approved = false
}

struct DeveloperAccessSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @State private var grants: [DeveloperGrant]?
  @State private var loading = false
  @State private var loadError = false
  @State private var loadToken = UUID()
  @State private var notice: String?
  @State private var noticeIsError = false
  @State private var secret: String?
  @State private var secretCapability: DeveloperCapability?
  @State private var creating = false
  @State private var pendingName = ""
  @State private var confirmation: DeveloperGrant?
  @State private var busy = false
  @State private var boundSession: UUID?
  @State private var cli = CLIDeviceFlow()

  private var capabilities: ServiceConfig.Capabilities? { store.config?.capabilities }
  private var available: Bool { capabilities?.developerAccessAvailable == true }
  private var knowledgeAvailable: Bool { capabilities?.knowledgeCredentialAvailable == true }
  private var connectorAvailable: Bool { capabilities?.connectorCredentialAvailable == true }
  private var cliAvailable: Bool { capabilities?.cliDeviceLoginAvailable == true }
  private var epoch: UUID? { store.connectionOwnerEpoch }
  private var workspaceID: String { store.identity?.userID.uuidString.lowercased() ?? "" }
  private var isBound: Bool { boundSession != nil && boundSession == epoch }
  private var visibleGrants: [DeveloperGrant]? { isBound ? grants : nil }

  var body: some View {
    List {
      if !available {
        Section {
          Text(language.text(.prefsDeveloperUnavailable)).font(.subheadline).foregroundStyle(.secondary)
        }
      } else {
        Section {
          Text(language.text(.prefsDeveloperIntro)).font(.subheadline).foregroundStyle(.secondary)
        }.listRowBackground(Color.clear)
        workspaceSection
        newCredentialSection
        if let notice, isBound { noticeSection(notice) }
        if let secret, isBound, let capability = secretCapability { tokenSection(secret, capability: capability) }
        if !pendingName.isEmpty, isBound { recoverySection }
        activeSection
        historySection
        if isBound { cliSection }
        if loadError, isBound { loadErrorSection }
      }
    }
    .navigationTitle(language.text(.settingsDeveloper))
    .navigationBarTitleDisplayMode(.inline)
    .tint(settingsTint)
    .settingsDone()
    .accessibilityIdentifier("developer-settings")
    .toolbar {
      if available {
        ToolbarItem(placement: .topBarTrailing) {
          Button { Task { await load() } } label: { Image(systemName: "arrow.clockwise") }
            .accessibilityLabel(language.text(.prefsRefresh))
            .disabled(loading || busy)
            .accessibilityIdentifier("developer-refresh")
        }
      }
    }
    .refreshable { await load() }
    .sheet(isPresented: $creating) {
      if let session = boundSession ?? epoch {
        DeveloperCredentialSheet(
          store: store, knowledgeAvailable: knowledgeAvailable, connectorAvailable: connectorAvailable,
          session: session, onFinish: { outcome in finishCreate(outcome) }
        )
      }
    }
    .confirmationDialog(
      language.text(.prefsRevokeThisCredential),
      isPresented: Binding(
        get: { confirmation != nil && isBound },
        set: { if !$0 { confirmation = nil } }),
      titleVisibility: .visible, presenting: confirmation
    ) { grant in
      Button(language.text(.prefsRevokeCredential), role: .destructive) { Task { await revoke(grant) } }
      Button(language.text(.prefsCancel), role: .cancel) { confirmation = nil }
    } message: { grant in
      Text("\(DeveloperCredentialRules.displayName(grant)) · \(String(grant.id.suffix(6)))\n\(scopeLabel(grant.scopes, language: language))\n\(language.text(.prefsRevokeImpact))")
    }
    .task(id: store.connectionOwnerEpoch) {
      boundSession = store.connectionOwnerEpoch
      loadToken = UUID()
      grants = nil; loading = false; loadError = false; notice = nil; noticeIsError = false
      secret = nil; secretCapability = nil; creating = false; pendingName = ""
      confirmation = nil; busy = false; cli = CLIDeviceFlow()
      guard available else { return }
      await load()
    }
    .onChange(of: store.connectionOwnerEpoch) { _, next in
      guard next == boundSession else { return }
      secret = nil; secretCapability = nil; pendingName = ""; confirmation = nil; cli = CLIDeviceFlow()
    }
  }

  private var workspaceSection: some View {
    Section(language.text(.prefsSignedInWorkspace)) {
      VStack(alignment: .leading, spacing: 4) {
        if let email = store.session?.user.email {
          Text(email).font(.subheadline.weight(.medium)).privacySensitive()
        }
        Text(workspaceID).font(.caption.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
      }.padding(.vertical, 3)
      Button {
        UIPasteboard.general.setItems(
          [[UTType.plainText.identifier: workspaceID]],
          options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
        status(language.text(.prefsWorkspaceIdCopied))
      } label: {
        Label(language.text(.prefsCopyWorkspaceId), systemImage: "doc.on.doc")
      }.accessibilityIdentifier("developer-copy-workspace")
    }
  }

  private var newCredentialSection: some View {
    Section {
      Button {
        notice = nil; noticeIsError = false
        creating = true
      } label: {
        Label(language.text(.prefsNewCredential), systemImage: "plus.circle.fill")
          .frame(minHeight: 36)
      }
      .disabled(!knowledgeAvailable && !connectorAvailable || loading || visibleGrants == nil || !pendingName.isEmpty || secret != nil || busy)
      .accessibilityIdentifier("developer-new")
    } footer: {
      Text(language.text(.prefsNewCredentialIntro))
    }
  }

  private func noticeSection(_ message: String) -> some View {
    Section {
      Text(message)
        .font(.subheadline)
        .foregroundStyle(noticeIsError ? Color.red : Color.secondary)
        .accessibilityIdentifier("developer-notice")
    }
  }

  private func tokenSection(_ token: String, capability: DeveloperCapability) -> some View {
    Section {
      Text(token)
        .font(.system(.footnote, design: .monospaced))
        .textSelection(.enabled)
        .privacySensitive()
        .accessibilityIdentifier("developer-token")
      Button {
        UIPasteboard.general.setItems(
          [[UTType.plainText.identifier: token]],
          options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
        status(language.text(.prefsTokenCopied))
      } label: {
        Label(language.text(.prefsCopyToken), systemImage: "doc.on.doc").frame(minHeight: 36)
      }.accessibilityIdentifier("developer-copy-token")
      Button {
        secret = nil; secretCapability = nil
        status(language.text(.prefsStoreTheTokenInYourHostBefore))
      } label: {
        Text(language.text(.prefsDone)).frame(minHeight: 36)
      }.accessibilityIdentifier("developer-done")
    } header: {
      Text(language.text(.prefsSaveThisTokenNow))
    } footer: {
      Text(capability == .connector
        ? language.text(.prefsUseAnAgentroomCredentialAs) + "api_token" + language.text(.prefsInTheConnector)
        : language.text(.prefsUseAReadOnlyCliTokenAs) + "TORMIE_TOKEN.")
    }
  }

  @ViewBuilder private var recoverySection: some View {
    let unknown = visibleGrants?.contains { $0.revokedAt == nil && $0.name == pendingName } == true
    let message = unknown
      ? language.text(.prefsCredentialHidden)
      : visibleGrants == nil
        ? language.text(.prefsCredentialRefreshHint)
        : language.text(.prefsMissingCredential).replacingOccurrences(of: "{name}", with: pendingName)
    Section {
      Text(language.text(.prefsCreationWasNotConfirmed)).font(.subheadline.weight(.semibold))
      Text(message).font(.caption).foregroundStyle(.secondary)
      if !unknown {
        Button(language.text(.prefsRefreshCredentials)) { Task { await load() } }.disabled(loading)
      }
      if visibleGrants != nil && !unknown {
        Button(language.text(.prefsDismissAttempt)) { pendingName = "" }
      }
    }
  }

  @ViewBuilder private var activeSection: some View {
    let active = splitGrants(visibleGrants).active
    Section {
      if let visibleGrants {
        if active.isEmpty {
          Text(language.text(.prefsGrantEmpty)).foregroundStyle(.secondary)
        } else {
          ForEach(active) { grant in grantRow(grant, ended: false) }
        }
      } else if loading {
        HStack(spacing: 10) { ProgressView(); Text(language.text(.prefsCheckingCredentials)).foregroundStyle(.secondary) }
      }
    } header: {
      HStack {
        Text(language.text(.prefsGrantActive))
        Spacer()
        if visibleGrants != nil { Text("\(active.count)").foregroundStyle(.secondary) }
      }
    }
  }

  @ViewBuilder private var historySection: some View {
    let history = splitGrants(visibleGrants).history
    if !history.isEmpty {
      Section {
        DisclosureGroup {
          ForEach(history) { grant in grantRow(grant, ended: true) }
        } label: {
          Text("\(language.text(.prefsGrantHistory)) (\(history.count))")
            .font(.subheadline.weight(.medium))
        }.accessibilityIdentifier("developer-history")
      }
    }
  }

  private var loadErrorSection: some View {
    Section {
      Text(language.text(.prefsCredentialsLoadFailed)).font(.subheadline).foregroundStyle(.secondary)
      Button(language.text(.prefsRefresh)) { Task { await load() } }.disabled(loading)
    }
  }

  private func grantRow(_ grant: DeveloperGrant, ended: Bool) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      DisclosureGroup {
        VStack(alignment: .leading, spacing: 5) {
          detailLine(language.text(.prefsGrantIssued),
            value: grant.createdAt.map { formatDate($0) } ?? language.text(.iosNotRecorded))
          detailLine(language.text(.prefsGrantLastUsed),
            value: grant.lastUsedAt.map { formatDate($0) } ?? language.text(.prefsGrantNoActivity))
          detailLine(language.text(.prefsPermissions),
            value: grant.scopes.isEmpty ? language.text(.prefsScopesUnavailable) : grant.scopes.joined(separator: " · "),
            monospaced: true)
          detailLine(language.text(.prefsGrantIdentifier), value: grant.id, monospaced: true)
        }.padding(.top, 4).frame(maxWidth: .infinity, alignment: .leading)
      } label: {
        HStack(alignment: .top, spacing: 10) {
          Image(systemName: ended ? "clock.arrow.circlepath"
            : grant.scopes.contains("agent:run") ? "laptopcomputer" : "chevron.left.forwardslash.chevron.right")
            .font(.subheadline).foregroundStyle(ended ? Color.secondary : settingsTint).frame(width: 22)
          VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
              Text(DeveloperCredentialRules.displayName(grant)).font(.subheadline.weight(.semibold))
              Text("…" + String(grant.id.suffix(6))).font(.caption.monospaced()).foregroundStyle(.secondary)
            }
            Text(scopeLabel(grant.scopes, language: language)).font(.caption).foregroundStyle(.secondary)
            Text(statusLine(grant, ended: ended))
              .font(.caption)
              .foregroundStyle(soon(grant, ended: ended) ? Color.orange : Color.secondary)
          }
        }.padding(.vertical, 2)
      }
      if !ended {
        Button(role: .destructive) {
          confirmation = grant
        } label: {
          Text(language.text(.prefsRevoke)).font(.subheadline).frame(minHeight: 36)
        }
        .disabled(loading || busy)
        .accessibilityIdentifier("developer-revoke-" + grant.id)
        .accessibilityLabel(language.text(.prefsRevokeLabel)
          + DeveloperCredentialRules.displayName(grant) + " · " + String(grant.id.suffix(6)))
      }
    }.padding(.vertical, 4)
  }

  private func detailLine(_ label: String, value: String, monospaced: Bool = false) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(label).font(.caption).foregroundStyle(.secondary)
      Spacer(minLength: 8)
      Text(value)
        .font(monospaced ? Font.caption.monospaced() : .caption)
        .multilineTextAlignment(.trailing)
        .textSelection(.enabled)
    }
  }

  @ViewBuilder private var cliSection: some View {
    if cliAvailable {
      Section {
        if cli.approved {
          Button(language.text(.prefsAnotherTerminal)) { resetCLI() }
            .accessibilityIdentifier("developer-cli-again")
          cliStatus
        } else if let review = cli.review {
          VStack(alignment: .leading, spacing: 8) {
            Text(language.text(review.access == "write" ? .prefsReadAndWriteAccess : .prefsReadOnlyAccess))
              .font(.subheadline.weight(.semibold))
              .accessibilityIdentifier("developer-cli-review")
            Text(language.text(review.access == "write" ? .prefsCliWriteScope : .prefsCliReadScope) + " "
              + language.text(.prefsYourLibraryExclusionsApply))
              .font(.caption).foregroundStyle(.secondary)
            Text(language.text(.prefsPermissions) + " · " + review.scopes.joined(separator: " · "))
              .font(.caption.monospaced()).foregroundStyle(.secondary)
            Text(language.text(.prefsCodeExpires) + formatDate(review.expiresAt))
              .font(.caption).foregroundStyle(.secondary)
            Text(language.text(.prefsCliApprovalWarning)).font(.caption).foregroundStyle(.secondary)
            HStack(spacing: 12) {
              Button(language.text(.prefsCancel), role: .cancel) { resetCLI() }
                .buttonStyle(.bordered)
                .disabled(!cli.pending.isEmpty)
                .accessibilityIdentifier("developer-cli-cancel")
              Button(cli.pending == "approve" ? language.text(.prefsApproving) : language.text(.prefsApproveCliSignIn)) {
                Task { await approveCLI() }
              }
              .buttonStyle(.borderedProminent)
              .disabled(!cli.pending.isEmpty)
              .accessibilityIdentifier("developer-cli-approve")
            }
            cliStatus
          }.padding(.vertical, 4)
        } else {
          VStack(alignment: .leading, spacing: 10) {
            TextField(language.text(.prefsVerificationCode), text: $cli.code)
              .textInputAutocapitalization(.characters)
              .autocorrectionDisabled()
              .font(.system(.body, design: .monospaced))
              .disabled(cli.pending == "inspect")
              .onSubmit { Task { await inspectCLI() } }
              .accessibilityIdentifier("developer-cli-code")
            Button(cli.pending == "inspect" ? language.text(.prefsReviewingAccess) : language.text(.prefsReviewAccess)) {
              Task { await inspectCLI() }
            }
            .buttonStyle(.borderedProminent)
            .disabled(!cli.pending.isEmpty)
            .accessibilityIdentifier("developer-cli-review-button")
            cliStatus
          }.padding(.vertical, 4)
        }
        VStack(alignment: .leading, spacing: 8) {
          cliGuideRow("tormie auth login", language.text(.prefsDefaultNotesGrant))
          cliGuideRow("tormie auth connect --access chat", language.text(.prefsMacChatGrant))
        }.padding(.vertical, 4)
      } header: {
        Text(language.text(.prefsCliSignIn))
      } footer: {
        Text(language.text(.prefsEnterTheCodeFrom) + "tormie auth login.")
      }
    }
  }

  @ViewBuilder private var cliStatus: some View {
    if !cli.message.isEmpty {
      Text(cli.message)
        .font(.caption)
        .foregroundStyle(cli.error ? Color.red : Color.secondary)
        .accessibilityIdentifier("developer-cli-status")
    }
  }

  private func cliGuideRow(_ command: String, _ detail: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(command).font(.system(.footnote, design: .monospaced))
      Text(detail).font(.caption).foregroundStyle(.secondary)
    }
  }

  private func status(_ message: String, error: Bool = false) {
    notice = message; noticeIsError = error
  }

  private func splitGrants(_ list: [DeveloperGrant]?) -> (active: [DeveloperGrant], history: [DeveloperGrant]) {
    guard let list else { return ([], []) }
    var active: [DeveloperGrant] = []
    var history: [DeveloperGrant] = []
    for grant in list {
      if grant.hasEnded { history.append(grant) } else { active.append(grant) }
    }
    active.sort {
      (($0.createdAt ?? $0.expiresAt).flatMap(RecordTimestamp.date) ?? .distantPast)
        > (($1.createdAt ?? $1.expiresAt).flatMap(RecordTimestamp.date) ?? .distantPast)
    }
    history.sort {
      (($0.revokedAt ?? $0.expiresAt).flatMap(RecordTimestamp.date) ?? .distantPast)
        > (($1.revokedAt ?? $1.expiresAt).flatMap(RecordTimestamp.date) ?? .distantPast)
    }
    return (active, history)
  }

  private func scopeLabel(_ scopes: [String], language: InterfaceLanguage) -> String {
    let set = Set(scopes)
    if set == ["records:read"] { return language.text(.prefsGrantNotes) }
    if set == ["records:read", "records:write"] { return language.text(.prefsGrantWrite) }
    if set == ["knowledge:read"] { return language.text(.prefsGrantKnowledge) }
    if set == ["agentroom:connector"] { return language.text(.prefsGrantAgentRoom) }
    if set == ["messages:read", "messages:write", "agent:run"] { return language.text(.prefsGrantChat) }
    if set == ["messages:read", "messages:write", "agent:run", "records:read", "space:read"] {
      return language.text(.prefsGrantChatTools)
    }
    if set == ["messages:read", "records:read", "space:read"] { return language.text(.prefsGrantMacRead) }
    return scopes.isEmpty ? language.text(.prefsScopesUnavailable) : scopes.joined(separator: ", ")
  }

  private func formatDate(_ value: String) -> String {
    guard let date = RecordTimestamp.date(value) else { return language.text(.iosNotRecorded) }
    let style = DateFormatter()
    style.locale = Locale(identifier: language.rawValue)
    style.dateStyle = .medium
    style.timeStyle = .short
    return style.string(from: date)
  }

  private func statusLine(_ grant: DeveloperGrant, ended: Bool) -> String {
    if let revoked = grant.revokedAt {
      return language.text(.prefsGrantRevoked) + " " + formatDate(revoked)
    }
    guard let expiry = grant.expiresAt else { return language.text(.prefsGrantNeverExpires) }
    let state = ended ? language.text(.prefsExpired) : language.text(.prefsExpires)
    return state + " " + formatDate(expiry)
  }

  private func soon(_ grant: DeveloperGrant, ended: Bool) -> Bool {
    guard !ended, let expiry = grant.expiry else { return false }
    let remaining = expiry.timeIntervalSinceNow
    return remaining > 0 && remaining <= 3 * 86400
  }

  private func finishCreate(_ outcome: DeveloperCredentialOutcome) {
    guard isBound else { return }
    switch outcome {
    case .created(let created, let name, let capability):
      secret = created.token
      secretCapability = capability
      pendingName = ""
      status(language.text(capability == .connector ? .prefsAgentroomCredentialCreated : .prefsReadOnlyCredentialCreated))
      let grant = DeveloperGrant(
        id: created.id, name: name, scopes: created.scopes, expiresAt: created.expiresAt,
        createdAt: created.createdAt ?? ISO8601DateFormatter().string(from: Date()),
        lastUsedAt: nil, revokedAt: nil)
      var list = visibleGrants ?? []
      list.removeAll { $0.id == created.id && $0.revokedAt == nil }
      grants = [grant] + list
    case .declined:
      pendingName = ""
      status(language.text(.prefsCredentialDeclined), error: true)
    case .unconfirmed(let name):
      pendingName = name
      grants = nil
      status(language.text(.prefsReviewBeforeReplacing), error: true)
      Task { await load() }
    }
  }

  private func load() async {
    guard isBound, let session = boundSession, session == store.connectionOwnerEpoch,
      let client = store.client else { return }
    let token = UUID()
    loadToken = token
    loading = true
    defer { if loadToken == token, session == store.connectionOwnerEpoch { loading = false } }
    do {
      let list = try await client.developerGrants()
      guard loadToken == token, session == store.connectionOwnerEpoch, !Task.isCancelled else { return }
      grants = list
      loadError = false
    } catch {
      guard loadToken == token, session == store.connectionOwnerEpoch, !Task.isCancelled else { return }
      loadError = true
    }
  }

  private func revoke(_ target: DeveloperGrant) async {
    guard let session = boundSession, session == store.connectionOwnerEpoch, let client = store.client else { return }
    confirmation = nil; secret = nil; secretCapability = nil; busy = true
    defer { if session == store.connectionOwnerEpoch { busy = false } }
    _ = try? await client.revokeDeveloperCredential(id: target.id)
    guard session == store.connectionOwnerEpoch else { return }
    loadError = false
    await load()
    guard session == store.connectionOwnerEpoch else { return }
    if loadError || grants == nil || (grants ?? []).contains(where: { $0.revokedAt == nil && $0.id == target.id }) {
      status(language.text(.prefsRevocationUnconfirmed), error: true)
      return
    }
    if pendingName == target.name { pendingName = "" }
    status(language.text(.prefsCredentialRevoked))
  }

  private func resetCLI() {
    cli = CLIDeviceFlow()
  }

  private func inspectCLI() async {
    guard cli.pending.isEmpty, cli.review == nil, let session = boundSession, session == store.connectionOwnerEpoch,
      let client = store.client else { return }
    guard let normalized = DeveloperCredentialRules.normalizedCode(cli.code) else {
      cli.message = language.text(.prefsEnterTheEightCharactersShownIn)
      cli.error = true
      return
    }
    cli.code = normalized
    cli.pending = "inspect"; cli.message = ""; cli.error = false
    defer { if session == store.connectionOwnerEpoch { cli.pending = "" } }
    do {
      let review = try await client.inspectCLIDeviceCode(normalized)
      guard session == store.connectionOwnerEpoch, !Task.isCancelled else { return }
      guard let expiry = RecordTimestamp.date(review.expiresAt), expiry > Date() else {
        cli.code = ""; cli.review = nil; cli.error = true
        cli.message = language.text(.prefsThisCodeIsInvalidExpiredOr)
        return
      }
      cli.review = review
    } catch {
      guard session == store.connectionOwnerEpoch, !Task.isCancelled else { return }
      let failure = cliFailure(error, step: "inspect")
      cli.message = failure.message; cli.error = true
      if failure.reset { cli.code = ""; cli.review = nil }
    }
  }

  private func approveCLI() async {
    guard let review = cli.review, cli.pending.isEmpty, let session = boundSession,
      session == store.connectionOwnerEpoch, let client = store.client else { return }
    if let expiry = RecordTimestamp.date(review.expiresAt), expiry <= Date() {
      resetCLI()
      cli.message = language.text(.prefsThisCodeIsInvalidExpiredOr)
      cli.error = true
      return
    }
    let submitted = cli.code
    cli.pending = "approve"; cli.message = ""; cli.error = false
    defer { if session == store.connectionOwnerEpoch { cli.pending = "" } }
    do {
      try await client.approveCLIDeviceCode(submitted)
      guard session == store.connectionOwnerEpoch, !Task.isCancelled else { return }
      cli.code = ""; cli.review = nil; cli.approved = true
      cli.message = language.text(.prefsCliSignInApprovedReturnTo); cli.error = false
      Task { [session] in
        try? await Task.sleep(for: .seconds(3))
        guard !Task.isCancelled, session == store.connectionOwnerEpoch, isBound else { return }
        await load()
      }
    } catch {
      guard session == store.connectionOwnerEpoch, !Task.isCancelled else { return }
      let failure = cliFailure(error, step: "approve")
      cli.message = failure.message; cli.error = true
      if failure.reset { cli.code = ""; cli.review = nil }
    }
  }

  private func cliFailure(_ error: Error, step: String) -> (message: String, reset: Bool) {
    if let request = error as? ServiceRequestError {
      if request.status == 404 { return (language.text(.prefsThisCodeIsInvalidExpiredOr), true) }
      if request.code == "cli_device_account_mismatch" { return (language.text(.prefsCliAccountMismatch), true) }
      if request.status == 401 || request.status == 403
        || ["user_context_mismatch", "user_context_required", "user_context_stale"].contains(request.code ?? "") {
        return (language.text(.prefsSignInToTheWorkspaceYou), true)
      }
      if request.status == 429 { return (language.text(.prefsTooManyAttemptsWaitAMoment), false) }
    }
    return (language.text(step == "approve" ? .prefsConnectionApproval : .prefsCouldNotCheckTheCodeCheck), false)
  }
}

private struct DeveloperCredentialSheet: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @Bindable var store: WorkspaceStore
  let knowledgeAvailable: Bool
  let connectorAvailable: Bool
  let session: UUID
  let onFinish: (DeveloperCredentialOutcome) -> Void
  @State private var name = ""
  @State private var capability: DeveloperCapability
  @State private var days = DeveloperCredentialRules.defaultDays
  @State private var busy = false
  @State private var error: String?

  init(
    store: WorkspaceStore, knowledgeAvailable: Bool, connectorAvailable: Bool,
    session: UUID, onFinish: @escaping (DeveloperCredentialOutcome) -> Void
  ) {
    self.store = store
    self.knowledgeAvailable = knowledgeAvailable
    self.connectorAvailable = connectorAvailable
    self.session = session
    self.onFinish = onFinish
    _capability = State(initialValue: knowledgeAvailable ? .knowledge : .connector)
  }

  private var dayChoices: [Int] {
    DeveloperCredentialRules.dayChoices.filter { capability != .connector || $0 <= DeveloperCredentialRules.connectorMaxDays }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(language.text(.prefsNewCredentialIntro)).font(.subheadline).foregroundStyle(.secondary)
        }
        Section(language.text(.prefsCredentialName)) {
          TextField(language.text(.prefsCredentialName), text: $name,
            prompt: Text(language.text(.prefsEGMyTerminal)))
            .autocorrectionDisabled()
            .disabled(busy)
            .onChange(of: name) { _, value in
              if value.count > DeveloperCredentialRules.maxLabelLength {
                name = String(value.prefix(DeveloperCredentialRules.maxLabelLength))
              }
            }
            .accessibilityIdentifier("developer-name")
        }
        Section {
          if knowledgeAvailable {
            capabilityRow(.knowledge, title: language.text(.prefsCapabilityReadNotes),
              detail: language.text(.prefsReadOnlyScope))
          }
          if connectorAvailable {
            capabilityRow(.connector, title: language.text(.prefsCapabilityConnectAssistant),
              detail: language.text(.prefsAgentRoomScope), tag: language.text(.prefsMaxThirtyDays))
          }
        } header: {
          HStack {
            Text(language.text(.prefsWhatItCanDo))
            Spacer()
            Text(language.text(.prefsChooseOne)).font(.caption).foregroundStyle(.secondary)
          }
        }
        Section {
          Picker(language.text(.prefsExpiresAfter), selection: $days) {
            ForEach(dayChoices, id: \.self) { value in
              Text(language.text(.prefsDays).replacingOccurrences(of: "{count}", with: "\(value)")).tag(value)
            }
          }
          .disabled(busy)
          .accessibilityIdentifier("developer-days")
          if capability == .connector {
            Text(language.text(.prefsConnectorExpiryHint)).font(.caption).foregroundStyle(.secondary)
          }
        } header: {
          Text(language.text(.prefsExpiresAfter))
        } footer: {
          Text(language.text(.prefsItIsShownOnceStoreItIn))
        }
        if let error {
          Section {
            Text(error).font(.subheadline).foregroundStyle(.red).accessibilityIdentifier("developer-create-error")
          }
        }
        Section {
          Button {
            Task { await submit() }
          } label: {
            HStack(spacing: 8) {
              if busy { ProgressView() }
              Text(busy ? language.text(.prefsCreating) : language.text(.prefsCreateCredential))
            }.frame(minHeight: 36)
          }
          .disabled(busy || !DeveloperCredentialRules.validLabel(name))
          .accessibilityIdentifier("developer-create")
        }
      }
      .navigationTitle(language.text(.prefsNewCredential))
      .navigationBarTitleDisplayMode(.inline)
      .tint(settingsTint)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(language.text(.prefsCancel)) { dismiss() }
            .disabled(busy)
            .accessibilityIdentifier("developer-cancel")
        }
      }
      .interactiveDismissDisabled(busy)
      .onChange(of: capability) { _, value in
        if value == .connector, days > DeveloperCredentialRules.connectorMaxDays {
          days = DeveloperCredentialRules.connectorMaxDays
        }
      }
    }
  }

  private func capabilityRow(
    _ value: DeveloperCapability, title: String, detail: String, tag: String? = nil
  ) -> some View {
    Button {
      capability = value
    } label: {
      HStack(alignment: .top, spacing: 12) {
        Image(systemName: capability == value ? "largecircle.fill.circle" : "circle")
          .font(.title3).foregroundStyle(capability == value ? settingsTint : Color.secondary)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 6) {
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
            if let tag {
              Text(tag).font(.caption2.weight(.medium)).foregroundStyle(settingsTint)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(settingsTint.opacity(0.12), in: Capsule())
            }
          }
          Text(detail).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
        Spacer(minLength: 0)
      }.contentShape(Rectangle()).padding(.vertical, 3)
    }
    .buttonStyle(.plain)
    .disabled(busy)
    .accessibilityIdentifier("developer-capability-" + value.rawValue)
    .accessibilityAddTraits(capability == value ? AccessibilityTraits.isSelected : AccessibilityTraits())
  }

  private func submit() async {
    guard !busy, store.connectionOwnerEpoch == session else { return }
    guard DeveloperCredentialRules.validLabel(name) else {
      error = language.text(.prefsNameRequired)
      return
    }
    guard (capability == .knowledge && knowledgeAvailable) || (capability == .connector && connectorAvailable),
      let client = store.client else { return }
    let requestName = DeveloperCredentialRules.requestName(label: name)
    error = nil
    busy = true
    defer { busy = false }
    do {
      let created = try await client.createDeveloperCredential(
        name: requestName, capability: capability, days: days,
        connectorPurpose: store.config?.capabilities.connectorCredentialPurpose ?? "agentroom")
      guard store.connectionOwnerEpoch == session else { return }
      onFinish(.created(created, name: requestName, capability: capability))
      dismiss()
    } catch {
      guard store.connectionOwnerEpoch == session else { return }
      if let failure = error as? ServiceRequestError,
        failure.status >= 400, failure.status < 500, failure.status != 408 {
        onFinish(.declined)
        self.error = language.text(.prefsCredentialDeclined)
      } else {
        onFinish(.unconfirmed(name: requestName))
        dismiss()
      }
    }
  }
}
