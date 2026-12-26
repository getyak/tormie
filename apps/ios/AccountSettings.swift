import SwiftUI

struct AccountSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var close: () -> Void
  @State private var password = ""
  @State private var passwordBusy = false
  @State private var passwordSaved = false
  @State private var passwordError: String?
  @State private var linking = false
  @State private var linkStatus: String?
  @State private var linkOAuth = NativeOAuth()
  @State private var signingOut = false
  private var busy: Bool { passwordBusy || linking }
  var body: some View {
    Form {
      Section {
        if let email = store.session?.user.email {
          Label { Text(email).textSelection(.enabled).privacySensitive() } icon: {
            Image(systemName: "person.crop.circle").foregroundStyle(settingsTint)
          }.padding(.vertical, 4)
        }
        if let providers = store.session?.user.providers {
          LabeledContent(language.text(.iosSignInMethods), value: providers.map(signInName).joined(separator: ", "))
        }
        if store.config?.auth.nativeIdentityLinking == true {
          ForEach(["apple", "google"], id: \.self) { provider in
            if store.config?.auth.providers[provider] == true, store.session?.user.providers?.contains(provider) != true {
              Button(language.text(.iosLinkProvider).replacingOccurrences(of: "{provider}", with: signInName(provider))) { link(provider) }.disabled(busy)
            }
          }
        }
        if linking { ProgressView(language.text(.iosFinishingSignIn)) }
        if let linkStatus { Text(language.workspaceMessageText(linkStatus)).font(.footnote).foregroundStyle(.secondary) }
      } header: { Text(language.text(.iosSignInSection)) } footer: {
        Text(language.text(.iosSignInLinkNote))
      }
      Section {
        SecureField(language.text(.iosNewPassword), text: $password).textContentType(.newPassword).privacySensitive()
          .accessibilityIdentifier("settings-new-password")
          .onChange(of: password) { _, _ in passwordSaved = false }
        Button(passwordSaved ? language.text(.iosPasswordSaved) : language.text(.iosAddOrChangePassword)) { savePassword() }
          .disabled(password.isEmpty || busy).accessibilityIdentifier("settings-save-password")
        if passwordBusy { ProgressView(language.text(.iosSavingPassword)) }
        if passwordSaved { Label(language.text(.iosPasswordSaved), systemImage: "checkmark.circle").font(.footnote).foregroundStyle(settingsTint) }
        if let passwordError { Text(passwordError).font(.footnote).foregroundStyle(.secondary) }
      } header: { Text(language.text(.iosPassword)) } footer: {
        Text(language.text(.iosPasswordNote))
      }
      if let error = store.error { Section { Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary) } }
      Section {
        DisclosureGroup(language.text(.iosSignInHelp)) {
          if let url = URL(string: store.serverAddress) { Link(language.text(.iosManageSignInWeb), destination: url) }
          Text(language.text(.iosSignInHelpNote))
            .font(.footnote).foregroundStyle(.secondary)
        }
      }
      Section {
        Button(language.text(.iosSignOut), role: .destructive) { signingOut = true }.disabled(busy)
          .accessibilityIdentifier("settings-sign-out")
      } footer: { Text(language.text(.iosSignOutNote)) }
    }.navigationTitle(language.text(.iosAccount)).navigationBarTitleDisplayMode(.inline).settingsDone()
      .onDisappear { password = "" }
      // An alert, not a confirmation dialog: on iPhone the dialog renders as a
      // small popover whose Cancel button falls below the visible area.
      .alert(language.text(.iosSignOutThisPhone), isPresented: $signingOut) {
        Button(language.text(.iosSignOut), role: .destructive) {
          let epoch = store.connectionOwnerEpoch
          Task {
            guard epoch != nil, store.connectionOwnerEpoch == epoch else { return }
            await store.logout()
            guard store.session == nil, store.connectionOwnerEpoch == nil else { return }
            close()
          }
        }
        Button(language.text(.iosCancel), role: .cancel) {}
      } message: {
        Text(store.hasLocalWork || SystemCaptureBridge.shared.pendingCount > 0 ||
          SystemCaptureBridge.shared.unreadableCount > 0 || SystemRecordingCoordinator.shared.isActive ||
          SystemRecordingCoordinator.shared.result?.isSaved == false || !SystemRecordingCoordinator.shared.drafts.isEmpty
          ? language.text(.iosSignOutPendingSync) : language.text(.iosSignOutNeedSignIn))
      }
  }
  private func savePassword() {
    guard !busy, !password.isEmpty, let epoch = store.connectionOwnerEpoch, let client = store.client else { return }
    let credential = password
    password = ""; passwordSaved = false; passwordError = nil; passwordBusy = true
    Task {
      defer { if store.connectionOwnerEpoch == epoch { passwordBusy = false } }
      do {
        try await client.setPassword(credential)
        guard store.connectionOwnerEpoch == epoch else { return }
        passwordSaved = true
      } catch {
        guard store.connectionOwnerEpoch == epoch else { return }
        passwordError = language.text(.iosPasswordChangeUnconfirmed)
      }
    }
  }
  private func link(_ provider: String) {
    guard !busy, let owner = store.identity, let epoch = store.connectionOwnerEpoch,
      let token = store.session?.accessToken, let client = store.client else { return }
    linking = true; linkStatus = nil
    Task {
      defer { if store.connectionOwnerEpoch == epoch { linking = false } }
      do {
        let url = try await client.nativeLinkURL(provider: provider)
        guard store.identity == owner, store.connectionOwnerEpoch == epoch, store.session?.accessToken == token else { return }
        let code = try await linkOAuth.code(baseURL: client.baseURL, provider: provider, startURL: url)
        guard store.connectionOwnerEpoch == epoch else { return }
        let linked = await store.completeIdentityLink(code: code, owner: owner, expectedToken: token)
        guard store.connectionOwnerEpoch == epoch else { return }
        linkStatus = linked ? language.text(.iosSignInLinked) : store.error
      } catch {
        if store.identity == owner, store.connectionOwnerEpoch == epoch, store.session?.accessToken == token {
          linkStatus = language.text(.iosLinkingFailed)
        }
      }
    }
  }
  private func signInName(_ provider: String) -> String {
    switch provider {
    case "apple": "Apple"
    case "google": "Google"
    case "email", "password": language.text(.authEmail)
    default: provider.capitalized
    }
  }
}
