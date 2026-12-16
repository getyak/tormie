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
          LabeledContent("Sign-in methods", value: providers.map(signInName).joined(separator: ", "))
        }
        if store.config?.auth.nativeIdentityLinking == true {
          ForEach(["apple", "google"], id: \.self) { provider in
            if store.config?.auth.providers[provider] == true, store.session?.user.providers?.contains(provider) != true {
              Button("Link " + signInName(provider)) { link(provider) }.disabled(busy)
            }
          }
        }
        if linking { ProgressView("Finishing sign-in…") }
        if let linkStatus { Text(linkStatus).font(.footnote).foregroundStyle(.secondary) }
      } header: { Text("Sign-in") } footer: {
        Text("Only a verified email matching this account can be linked. A different email remains a separate account.")
      }
      Section {
        SecureField("New password", text: $password).textContentType(.newPassword).privacySensitive()
          .accessibilityIdentifier("settings-new-password")
          .onChange(of: password) { _, _ in passwordSaved = false }
        Button(passwordSaved ? "Password saved" : "Add or change password") { savePassword() }
          .disabled(password.isEmpty || busy).accessibilityIdentifier("settings-save-password")
        if passwordBusy { ProgressView("Saving password…") }
        if passwordSaved { Label("Password saved", systemImage: "checkmark.circle").font(.footnote).foregroundStyle(settingsTint) }
        if let passwordError { Text(passwordError).font(.footnote).foregroundStyle(.secondary) }
      } header: { Text("Password") } footer: {
        Text("Changes your account password across devices. The password is cleared when you leave this page.")
      }
      if let error = store.error { Section { Text(error).font(.footnote).foregroundStyle(.secondary) } }
      Section {
        DisclosureGroup("Sign-in help") {
          if let url = URL(string: store.serverAddress) { Link("Manage sign-in methods on the web", destination: url) }
          Text("Sign in to your existing account on the web before adding another sign-in method. A different verified email, including a different Apple private-relay address, stays in a separate account.")
            .font(.footnote).foregroundStyle(.secondary)
        }
      }
      Section {
        Button("Sign out", role: .destructive) { signingOut = true }.disabled(busy)
          .accessibilityIdentifier("settings-sign-out")
      } footer: { Text("Signs out this iPhone. Other devices stay signed in. Use Privacy & data to permanently delete your account.") }
    }.navigationTitle(language.text(.iosAccount)).navigationBarTitleDisplayMode(.inline).settingsDone()
      .onDisappear { password = "" }
      // An alert, not a confirmation dialog: on iPhone the dialog renders as a
      // small popover whose Cancel button falls below the visible area.
      .alert("Sign out this iPhone?", isPresented: $signingOut) {
        Button("Sign out", role: .destructive) {
          let epoch = store.connectionOwnerEpoch
          Task {
            guard epoch != nil, store.connectionOwnerEpoch == epoch else { return }
            await store.logout()
            guard store.session == nil, store.connectionOwnerEpoch == nil else { return }
            close()
          }
        }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text(store.pending.isEmpty && store.pendingMessages.isEmpty
          ? "You’ll need to sign in again to open this workspace."
          : "This iPhone still has notes or messages waiting to sync. Sign in to the same account on this device to continue their delivery.")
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
        passwordError = "The password change wasn’t confirmed. Try signing in with the new password before submitting another change."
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
        linkStatus = linked ? "Sign-in method linked to this account." : store.error
      } catch {
        if store.identity == owner, store.connectionOwnerEpoch == epoch, store.session?.accessToken == token {
          linkStatus = "Linking did not finish. Your current account and drafts are kept."
        }
      }
    }
  }
  private func signInName(_ provider: String) -> String {
    switch provider {
    case "apple": "Apple"
    case "google": "Google"
    case "email", "password": "Email"
    default: provider.capitalized
    }
  }
}
