import AuthenticationServices
import AVKit
import CryptoKit
import Network
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private func workspaceColor(light: UIColor, dark: UIColor) -> Color {
  Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
}

let liveInk = workspaceColor(
  light: UIColor(red: 0.145, green: 0.165, blue: 0.157, alpha: 1),
  dark: UIColor(red: 0.91, green: 0.93, blue: 0.91, alpha: 1))
let liveGreen = workspaceColor(
  light: UIColor(red: 0.216, green: 0.353, blue: 0.294, alpha: 1),
  dark: UIColor(red: 0.58, green: 0.76, blue: 0.65, alpha: 1))
let liveVoiceTint = liveGreen
let liveSurface = workspaceColor(
  light: UIColor(red: 0.961, green: 0.969, blue: 0.961, alpha: 1),
  dark: UIColor(red: 0.14, green: 0.16, blue: 0.15, alpha: 1))
let liveReadingAnnotation = workspaceColor(
  light: UIColor(red: 0.37, green: 0.42, blue: 0.39, alpha: 1),
  dark: UIColor(red: 0.67, green: 0.72, blue: 0.68, alpha: 1))
let conversationCanvas = Color(uiColor: .systemBackground)
let chatInputSurface = workspaceColor(light: UIColor(white: 0.957, alpha: 1), dark: UIColor(white: 0.13, alpha: 1))
private let incomingMessageSurface = workspaceColor(
  light: UIColor(red: 0.945, green: 0.953, blue: 0.95, alpha: 1),
  dark: UIColor(red: 0.115, green: 0.132, blue: 0.125, alpha: 1))
let notesCanvas = workspaceColor(
  light: UIColor(red: 0.961, green: 0.957, blue: 0.941, alpha: 1), dark: .black)
private let notesCaptureSurface = workspaceColor(
  light: UIColor(red: 0.980, green: 0.976, blue: 0.961, alpha: 1),
  dark: UIColor(red: 0.12, green: 0.13, blue: 0.12, alpha: 1))
let livePaper = workspaceColor(light: .white, dark: UIColor(red: 0.11, green: 0.12, blue: 0.11, alpha: 1))
private let userMessageSurface = workspaceColor(
  light: UIColor(red: 0.854, green: 0.921, blue: 0.888, alpha: 1),
  dark: UIColor(red: 0.13, green: 0.255, blue: 0.205, alpha: 1))

// Authentication and reading chrome use finite motion; paging and scrolling stay native.
private struct AuthenticationHandoff: ViewModifier {
  var opacity: Double
  var blur: CGFloat
  func body(content: Content) -> some View {
    content.opacity(opacity).blur(radius: blur)
  }
}

struct TormiePressStyle: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.isEnabled) private var isEnabled
  private let reduceMotionOverride: Bool?
  init(reduceMotionOverride: Bool? = nil) { self.reduceMotionOverride = reduceMotionOverride }
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.45)
      .scaleEffect(configuration.isPressed && !(reduceMotionOverride ?? reduceMotion) ? 0.98 : 1)
      .animation(.spring(duration: 0.18, bounce: 0), value: configuration.isPressed)
      .sensoryFeedback(.impact(weight: .light), trigger: configuration.isPressed) { _, pressed in
        pressed && isEnabled
      }
  }
}

/// Root sheets dismiss directly. Pushed pages keep the system back button.
struct WorkspaceCloseButton: View {
  @Environment(\.interfaceLanguage) private var language
  let action: () -> Void

  var body: some View {
    Button(language.text(.settingsClose), systemImage: "xmark", action: action)
      .labelStyle(.iconOnly)
  }
}

extension View {
  func workspaceList() -> some View {
    listStyle(.insetGrouped)
      .listSectionSpacing(16)
      .contentMargins(.top, 12, for: .scrollContent)
      .scrollContentBackground(.hidden)
      .background(notesCanvas)
  }
}

/// The system bottom search field draws no background on this OS build, so list rows
/// stayed visible underneath it and collided with its placeholder. Every directory
/// list uses this opaque bar instead: it reserves its own space below the content.
struct TormieSearchBar: View {
  let prompt: String
  @Binding var query: String
  var identifier: String
  var background: Color = Color(uiColor: .systemGroupedBackground)

  @FocusState private var focused: Bool

  var body: some View {
    TormieSearchField(prompt: prompt, query: $query, identifier: identifier, focused: $focused)
      .onSubmit { focused = false }
      .padding(.horizontal, 16).padding(.vertical, 8)
      .background(background)
  }
}

/// Keep the field mounted while clearing a search so typing can resume immediately.
struct TormieSearchField: View {
  let prompt: String
  @Binding var query: String
  let identifier: String
  let focused: FocusState<Bool>.Binding
  var clearIdentifier: String? = nil
  @Environment(\.interfaceLanguage) private var language
  private var shape: RoundedRectangle { .init(cornerRadius: 16, style: .continuous) }

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass").font(.body.weight(.medium))
        .foregroundStyle(.secondary).accessibilityHidden(true)
      TextField(prompt, text: $query)
        .focused(focused).submitLabel(.search)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        .frame(minHeight: 44)
        .accessibilityIdentifier(identifier)
      if !query.isEmpty {
        Button {
          query = ""
          focused.wrappedValue = true
        } label: {
          Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
          .accessibilityLabel(language.text(.notesClear))
          .accessibilityIdentifier(clearIdentifier ?? identifier + "-clear")
      }
    }
    .padding(.leading, 14).padding(.trailing, query.isEmpty ? 14 : 2)
    .frame(minHeight: 48)
    .background(livePaper, in: shape)
    .overlay {
      shape.strokeBorder(focused.wrappedValue ? liveGreen : Color.secondary.opacity(0.28),
        lineWidth: focused.wrappedValue ? 1.5 : 1).allowsHitTesting(false)
    }
  }
}

/// The dark appearance lightens the accent, so a filled action inverts its label
/// with the background. A disabled prominent button keeps a pale fill, and a
/// hard-coded inverse label then disappears into it, so the label follows isEnabled.
struct InverseFilledLabel: ViewModifier {
  @Environment(\.isEnabled) private var isEnabled
  func body(content: Content) -> some View {
    content.foregroundStyle(isEnabled ? Color(.systemBackground) : Color.secondary)
  }
}

extension View {
  func inverseFilledLabel() -> some View { modifier(InverseFilledLabel()) }
}

struct WorkspaceStateView: View {
  enum Kind { case empty, loading, error, notice, paused }
  let kind: Kind
  let title: String
  var message: String? = nil
  var compact = false
  var actionTitle: String? = nil
  var action: (() -> Void)? = nil
  private var symbol: String {
    switch kind {
    case .empty: "tray"
    case .loading: "clock"
    case .error: "exclamationmark.circle"
    case .notice: "checkmark.circle"
    case .paused: "pause.circle"
    }
  }
  @ViewBuilder private var indicator: some View {
    if kind == .loading {
      ProgressView().tint(liveGreen).accessibilityHidden(true)
    } else {
      Image(systemName: symbol).font(compact ? .body : .largeTitle)
        .foregroundStyle(kind == .error ? .red : liveGreen)
        .accessibilityHidden(true)
    }
  }
  private var copy: some View {
    VStack(alignment: compact ? .leading : .center, spacing: 6) {
      Text(title).font(compact ? .subheadline.weight(.medium) : .title3.weight(.semibold))
        .foregroundStyle(liveInk)
      if let message {
        Text(message).font(compact ? .footnote : .body).foregroundStyle(.secondary)
      }
      if let actionTitle, let action {
        Button(action: action) {
          Text(actionTitle).font(.body.weight(.semibold)).foregroundStyle(liveGreen)
            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(TormiePressStyle())
      }
    }.multilineTextAlignment(compact ? .leading : .center).fixedSize(horizontal: false, vertical: true)
  }
  var body: some View {
    Group {
      if compact {
        HStack(alignment: .top, spacing: 12) {
          indicator.padding(.top, 2)
          copy.frame(maxWidth: .infinity, alignment: .leading)
        }
      } else {
        ScrollView {
          VStack(spacing: 16) { indicator; copy }
            .frame(maxWidth: 360).padding(24).frame(maxWidth: .infinity, minHeight: 240)
        }.defaultScrollAnchor(.top, for: .initialOffset)
          .defaultScrollAnchor(.top, for: .sizeChanges)
          .defaultScrollAnchor(.center, for: .alignment)
      }
    }.accessibilityElement(children: .contain)
  }
}

// UIKit may refuse the extension or expire it at any point. The recording
// was saved before this request. Foreground recovery does not need a grant.
@MainActor private final class RecordingBackgroundTime {
  private var task = UIBackgroundTaskIdentifier.invalid

  static func request(for store: WorkspaceStore) {
    guard UIApplication.shared.isProtectedDataAvailable else { return }
    let time = RecordingBackgroundTime()
    guard let id = store.beginRecordingWindow(release: { time.finish() }) else { return }
    time.task = UIApplication.shared.beginBackgroundTask(withName: "Finish saved recording") { [weak store] in
      Task { @MainActor in
        store?.endRecordingWindow(id)
        time.finish()
      }
    }
    if time.task == .invalid { store.endRecordingWindow(id) }
  }

  private func finish() {
    guard task != .invalid else { return }
    let current = task
    task = .invalid
    UIApplication.shared.endBackgroundTask(current)
  }
}

struct LiveWorkspace: View {
  @State private var resumeID: UUID?
  @State private var store = WorkspaceStore(additionalStores: { owner in
    try await DeviceAccountStores().erase(owner)
  })
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.interfaceLanguage) private var language
  private var handoff: AnyTransition {
    if reduceMotion || reduceTransparency { return .opacity }
    return .modifier(
      active: AuthenticationHandoff(opacity: 0, blur: 4),
      identity: AuthenticationHandoff(opacity: 1, blur: 0))
  }
  var body: some View {
    ZStack {
      if store.session != nil {
        AccountWorkspace(store: store).modifier(WorkspaceLanguage(owner: store.identity?.storageKey ?? "pending")).id(store.connectionOwnerEpoch).transition(handoff)
      } else if store.restoringSession {
        WorkspaceStateView(kind: .loading, title: language.text(.iosLiveOpening))
      } else if store.storageRecoveryRequired {
        VStack {
          WorkspaceStateView(kind: .error, title: language.text(.iosLiveLocalData), message: store.error.map(language.workspaceMessageText),
            actionTitle: language.text(.authRetry), action: { Task { await store.configure() } })
            .accessibilityIdentifier("workspace-recovery")
          Button(language.text(.prefsSignOut)) { Task { await store.logout(revoke: false) } }
            .padding().disabled(store.busy)
        }
      } else {
        AccountSignIn(store: store).transition(handoff)
      }
    }
    .animation(reduceMotion ? .easeOut(duration: 0.16) : .spring(duration: 0.24, bounce: 0),
               value: store.session != nil)
    .sensoryFeedback(.success, trigger: store.session != nil) { _, signedIn in signedIn }
    .tint(liveGreen)
    .menuOrder(.fixed)
    .task {
      // Background launch may precede the first unlock. Do not interpret an
      // inaccessible Keychain or cache as a signed-out or damaged workspace.
      if !UIApplication.shared.isProtectedDataAvailable {
        for await _ in NotificationCenter.default.notifications(named: UIApplication.protectedDataDidBecomeAvailableNotification) {
          if UIApplication.shared.isProtectedDataAvailable { break }
        }
        guard !Task.isCancelled, UIApplication.shared.isProtectedDataAvailable else { return }
      }
      RecordReminders.shared.register()
      store.onIdentityChange = { [weak store] expected in
        let current = try? SystemCaptureJournal.live().currentContext().account.key
        if expected == nil || current != expected?.storageKey {
          SystemCaptureBridge.shared.invalidate(keepingColdQuickAction: expected != nil && store?.restoringSession == true)
        }
      }
      store.onSyncCycle = { SystemCaptureBridge.shared.retryPending(); AgentUpdates.shared.refresh() }
      store.onReplyChange = { AgentUpdates.shared.updateReplies() }
      store.onRecordDeletion = { RecordReminders.shared.cancelRecords($0) }
      await store.configure(); await SystemCaptureBridge.shared.resume(store); await RecordReminders.shared.bind(SystemCaptureBridge.shared.context?.account)
      await WatchPhoneBridge.shared.resume()
    }
    .task(id: store.identity?.storageKey) {
      if store.identity != nil { await SystemCaptureBridge.shared.resume(store) }
    }
    .task(id: store.connectionOwnerEpoch) {
      guard let epoch = store.connectionOwnerEpoch else { return }
      let monitor = NWPathMonitor()
      defer { monitor.cancel() }
      for await path in monitor {
        guard !Task.isCancelled, store.connectionOwnerEpoch == epoch else { return }
        store.networkPathChanged(available: path.status != .unsatisfied, epoch: epoch)
      }
    }
    .onOpenURL { url in
      if url.absoluteString == "tormie://plans" || AgentDestination(url: url) != nil { AgentUpdates.shared.open(url) }
      else if let mode = SystemCaptureMode(url: url) { SystemCaptureBridge.shared.open(mode) }
      else if let id = SystemRecordingLink.sessionID(url: url) { SystemCaptureBridge.shared.openRecording(id) }
      else { Task { await store.receiveConversationEntry(url) } }
    }
    .onReceive(NotificationCenter.default.publisher(for: .agentPlansChanged)) { _ in AgentUpdates.shared.refresh(force: true) }
    .onChange(of: store.onboarding.progress?.proactive?.enabled) { _, _ in AgentUpdates.shared.refresh(force: true) }
    .onReceive(NotificationCenter.default.publisher(for: .tormieSystemCapture)) { _ in
      Task { await SystemCaptureBridge.shared.resume(store) }
    }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
      if phase == .active { resumeIfReady() }
      else if store.session != nil { Task { await SystemCaptureBridge.shared.resume(store) } }
    }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataWillBecomeUnavailableNotification)) { _ in
      store.endRecordingWindow()
    }
    .onChange(of: phase) { _, next in
      if next == .active { store.endRecordingWindow(); resumeIfReady(); return }
      resumeID = nil
      if next == .inactive { RecordingBackgroundTime.request(for: store) }
      if next == .background {
        AgentUpdates.shared.background()
        store.pause()
      }
    }
  }
  // Scene activation and protected-data availability can arrive in either
  // order. Run one foreground pass, and retire it before a later background.
  private func resumeIfReady() {
    guard phase == .active, UIApplication.shared.isProtectedDataAvailable, resumeID == nil else { return }
    let id = UUID(), account = store.connectionOwnerEpoch
    resumeID = id
    Task {
      if store.session != nil {
        await SystemCaptureBridge.shared.resume(store)
        guard resumeID == id, phase == .active, UIApplication.shared.isProtectedDataAvailable,
          store.connectionOwnerEpoch == account else { return }
        await store.resume()
      } else if store.config == nil { await store.configure() }
      guard resumeID == id, phase == .active else { return }
      await RecordReminders.shared.bind(SystemCaptureBridge.shared.context?.account)
      await WatchPhoneBridge.shared.resume()
    }
  }
}
struct AccountSignIn: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @State private var email = ""
  @State private var password = ""
  @State private var register = false
  @State private var showEmail = false
  @State private var authenticating = false
  @State private var oauth = NativeOAuth()
  @FocusState private var signInField: SignInField?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  private enum SignInField { case email, password }
  private var busy: Bool { store.busy || store.discoveringConfiguration || authenticating }
  private var providers: [String: Bool] {
    if store.welcomeOffersHostedLogin {
      if store.serverAddress == ProductionEndpoint.production, let config = store.config { return config.auth.providers }
      return ["apple":true, "google":true, "email":true]
    }
    return store.config?.auth.providers ?? [:]
  }
  var body: some View {
    NavigationStack {
      GeometryReader { frame in
        ScrollView {
          VStack(spacing: 0) {
            Spacer(minLength: 14)
            WelcomeMoment()
            Spacer(minLength: 32)
            VStack(spacing: 13) {
              if store.needsSessionRenewal {
                WorkspaceStateView(kind: .paused, title: language.text(.iosSyncSignIn),
                  message: language.text(.iosSyncSignInNote), compact: true)
                  .accessibilityIdentifier("auth-resume-sync")
              }
              if store.showsProductionWorkspaceNotice {
                WorkspaceStateView(kind: .notice, title: language.text(.iosLiveFreshWorkspace),
                  message: language.text(.iosLiveFreshWorkspaceBody),
                  compact: true, actionTitle: language.text(.iosLiveGotIt), action: { store.dismissProductionWorkspaceNotice() })
                  .accessibilityIdentifier("auth-fresh-workspace-notice")
              }
              if providers["apple"] == true {
                AppleSignInControl(enabled: !busy, reduceMotion: reduceMotion) { signIn(provider: "apple") }
                  .frame(height: 55).accessibilityIdentifier("auth-apple")
              }
              if providers["google"] == true {
                Button { signIn(provider: "google") } label: {
                  HStack(spacing: 10) {
                    GoogleSignInMark().frame(width: 20, height: 20).accessibilityHidden(true)
                    Text(language.text(.authGoogle))
                  }.font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 55)
                    .contentShape(Rectangle()).overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.secondary.opacity(0.44), lineWidth: 1))
                }.foregroundStyle(.primary).buttonStyle(TormiePressStyle()).disabled(busy).accessibilityIdentifier("auth-google")
              }
              if providers["email"] == true {
                if showEmail || providers["apple"] != true && providers["google"] != true {
                  emailForm
                } else {
                  Button {
                    withAnimation(reduceMotion ? nil : .smooth(duration: 0.22)) { showEmail = true }
                  } label: {
                    Label(language.pair("Continue with email","使用邮箱登录","使用電子郵件登入","メールで続ける"), systemImage:"envelope")
                      .font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 55)
                  }.background(PairStyle.wash, in: RoundedRectangle(cornerRadius: 16))
                    .foregroundStyle(.primary).buttonStyle(TormiePressStyle()).disabled(busy)
                }
              }
              if authenticating || store.discoveringConfiguration {
                ProgressView().accessibilityLabel(language.text(.authWait))
              }
              if let error = store.error {
                WorkspaceStateView(kind: .error, title: language.text(.iosLiveCantSignIn), message: signInMessage(error), compact: true)
                  .accessibilityIdentifier("auth-error")
                if store.config == nil {
                  Button(language.text(.authRetry)) {
                    store.error = nil
                    Task { await store.discoverConfiguration() }
                  }.font(.subheadline.weight(.semibold)).frame(minHeight: 44).disabled(busy)
                    .accessibilityIdentifier("auth-retry")
                }
              }
              if let notice = store.notice {
                WorkspaceStateView(kind: .notice, title: language.workspaceMessageText(notice), compact: true)
              }
              NavigationLink {
                PhoneConnectionView(store: store)
              } label: {
                HStack(spacing: 13) {
                  PairRule()
                  Label(language.phoneTitle, systemImage:"server.rack").layoutPriority(2)
                  Image(systemName:"chevron.right").font(.caption).fixedSize()
                  PairRule()
                }.font(.subheadline.weight(.medium)).foregroundStyle(liveGreen).frame(minHeight: 48).contentShape(Rectangle())
              }.buttonStyle(.plain).padding(.top, 9).disabled(busy).accessibilityIdentifier("auth-self-host")
            }
            Spacer(minLength: 12).frame(maxHeight: 46)
          }.padding(.horizontal, 27).frame(maxWidth: 460).frame(maxWidth: .infinity, minHeight: frame.size.height)
        }.scrollDismissesKeyboard(.interactively).background(Color(.systemBackground))
      }
      .toolbar(.hidden, for: .navigationBar)
    }
  }
  private var emailForm: some View {
    VStack(alignment: .leading, spacing: 12) {
      TextField(language.text(.authEmail), text: $email).textContentType(.emailAddress).keyboardType(.emailAddress)
        .textInputAutocapitalization(.never).autocorrectionDisabled().focused($signInField, equals: .email)
        .submitLabel(.next).onSubmit { signInField = .password }
        .padding(16).background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityLabel(language.text(.authEmail)).accessibilityIdentifier("auth-email")
      SecureField(language.text(.authPassword), text: $password).textContentType(register ? .newPassword : .password)
        .focused($signInField, equals: .password).submitLabel(.go).onSubmit { submitEmail() }
        .padding(16).background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityLabel(language.text(.authPassword)).accessibilityIdentifier("auth-password")
      Button(action: submitEmail) {
        HStack(spacing: 10) {
          if store.busy { ProgressView().tint(Color(.systemBackground)) }
          Text(store.busy ? language.text(register ? .authCreating : .authWait) : language.text(register ? .authRegister : .authLogin))
        }.font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 52)
          .background(liveGreen, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(Color(.systemBackground))
      }.buttonStyle(TormiePressStyle()).disabled(busy || email.isEmpty || password.isEmpty)
        .accessibilityIdentifier("auth-submit")
      Button(register ? language.text(.authReturnMobile) : language.text(.authCreate)) {
        register.toggle()
        store.error = nil
      }.font(.subheadline).foregroundStyle(liveGreen).frame(maxWidth: .infinity, minHeight: 44)
        .buttonStyle(TormiePressStyle())
    }
  }
  private func submitEmail() {
    guard !busy, !email.isEmpty, !password.isEmpty else { return }
    signInField = nil
    Task {
      await store.prepareHostedLogin()
      guard store.config?.auth.providers["email"] == true else { return }
      await store.login(email: email, password: password, register: register)
      password = ""
    }
  }
  private func signIn(provider: String) {
    guard !busy else { return }
    authenticating = true
    store.error = nil
    store.notice = nil
    Task {
      defer { authenticating = false }
      do {
        await store.prepareHostedLogin()
        guard store.config?.auth.providers[provider] == true, let url = URL(string: store.serverAddress) else { throw WorkspaceError.invalidServer }
        let code = try await oauth.code(baseURL: url, provider: provider)
        await store.exchange(code: code)
      } catch {
        let failure = error as NSError
        if failure.domain != ASWebAuthenticationSessionErrorDomain || failure.code != 1 {
          store.error = language.text(.iosLiveSignInIncomplete)
        }
      }
    }
  }
  private func signInMessage(_ error: String) -> String {
    if store.config == nil { return language.text(.iosLiveConnectFailed) }
    if error == WorkspaceError.notAuthenticated.localizedDescription {
      return language.text(.iosLiveCheckSignIn)
    }
    // Account/linking explanations are allowed here when they are the actual error.
    if error.contains("http") || error.contains("JSON") || error.contains("server address") {
      return language.text(.iosLiveSignInIncomplete)
    }
    return language.workspaceMessageText(error)
  }
}
// Keep gesture accumulation outside SwiftUI observation to avoid rebuilding
// the mounted pages during a reading gesture.
@MainActor private final class ReadingControlsTracker {
  var editIntent = RecordEditIntent()
}

private struct WorkspaceMenuRows<Content: View>: View {
  @ViewBuilder let content: () -> Content

  var body: some View {
    VStack(spacing: 0, content: content)
      .labelStyle(WorkspaceMenuLabel())
      .buttonStyle(TormiePressStyle())
      .padding(.horizontal, 24)
      .padding(.bottom, 12)
  }
}

private struct WorkspaceMenuSheet<Content: View>: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.verticalSizeClass) private var verticalSize
  @State private var rowsHeight: CGFloat
  @State private var expanded = false
  let store: WorkspaceStore
  let choose: (UUID, DateInterval) -> Void
  @ViewBuilder let content: () -> Content

  init(store: WorkspaceStore, estimatedRowsHeight: CGFloat,
       choose: @escaping (UUID, DateInterval) -> Void,
       @ViewBuilder content: @escaping () -> Content) {
    self.store = store
    self.choose = choose
    self.content = content
    // The menu rows are fixed-height at standard text sizes. Starting at a
    // measured-looking default (350) made a seven-row menu grow the compact
    // detent by nearly 100 pt right after presentation, which read as a jump.
    // Measure onGeometryChange still corrects rare wrapping or accessibility
    // sizes; this estimate only removes the visible first-frame resize.
    _rowsHeight = State(initialValue: estimatedRowsHeight)
  }

  var body: some View {
    let needsBar = typeSize.isAccessibilitySize || voiceOver
    let singleHeight = needsBar || verticalSize == .compact
    let epoch = store.connectionOwnerEpoch
    let top: CGFloat = needsBar ? 0 : 22
    let divider: CGFloat = 12
    let restingHeight = rowsHeight + (epoch == nil ? 28 : top + NoteMenuCalendar.previewHeight + divider + 1)
    let compact = PresentationDetent.height(restingHeight)
    let selection = Binding<PresentationDetent>(
      get: { expanded || singleHeight ? .large : compact },
      set: { if !singleHeight { expanded = $0 == .large } })
    return NavigationStack {
      GeometryReader { viewport in
        ScrollView {
          VStack(spacing: 0) {
            if let epoch {
              NoteMenuCalendar(store: store, epoch: epoch, expanded: $expanded,
                available: singleHeight ? 0 : max(0, viewport.size.height - restingHeight),
                singleHeight: singleHeight, choose: { choose(epoch, $0) })
                .id(epoch)
                .padding(.top, top)
              Divider().padding(.horizontal, 24).padding(.bottom, divider)
            }
            WorkspaceMenuRows(content: content)
              .onGeometryChange(for: CGFloat.self, of: { ceil($0.size.height) }) { rowsHeight = $0 }
              .padding(.top, epoch == nil ? 28 : 0)
          }
        }
        // The grid expands above the menu rows. Keep the first week at
        // the top as the sheet resizes, then allow ordinary scrolling.
        .defaultScrollAnchor(.top, for: .sizeChanges)
        .scrollBounceBehavior(.basedOnSize)
      }
      .navigationTitle(language.text(.iosMenu))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar(needsBar ? .visible : .hidden, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(role: .close) { dismiss() }
        }
      }
      .accessibilityAction(.escape) { dismiss() }
    }
    .presentationDetents(singleHeight ? [.large] : [compact, .large], selection: selection)
    .presentationContentInteraction(.resizes)
    .presentationDragIndicator(.visible)
    .presentationBackground(livePaper)
  }
}

private struct WorkspaceMenuLabel: LabelStyle {
  var prominent = false
  @ScaledMetric(relativeTo: .body) private var iconWidth = 26.0

  func makeBody(configuration: Configuration) -> some View {
    if prominent {
      VStack(spacing: 8) {
        configuration.icon.font(.title2.weight(.medium)).foregroundStyle(liveGreen)
          .frame(width: iconWidth * 2, height: iconWidth * 2)
          .background(liveGreen.opacity(0.09), in: Circle())
        configuration.title.font(.subheadline.weight(.medium)).foregroundStyle(liveInk)
          .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
      }.frame(maxWidth: .infinity).contentShape(Rectangle())
    } else {
      HStack(spacing: 14) {
        configuration.icon.font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
          .foregroundStyle(liveReadingAnnotation).frame(width: min(iconWidth, 38))
        configuration.title.font(.body).foregroundStyle(liveInk)
          .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
      }
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
      .contentShape(Rectangle())
    }
  }
}

private struct WorkspacePageSwitch: View {
  let scope: RecordTagScope
  @State private var showOptions = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var hasUpdate = false
  @Environment(\.interfaceLanguage) private var language
  let selection: Int
  let select: (Int) -> Void

  var body: some View {
    ViewThatFits(in: .horizontal) {
      choices(symbolsOnly: false).fixedSize(horizontal: true, vertical: false)
      choices(symbolsOnly: true)
    }.accessibilityElement(children: .contain)
  }

  private func choices(symbolsOnly: Bool) -> some View {
    HStack(spacing: 2) {
      button(language.text(.navNotes), symbol: "rectangle.stack", page: 0, id: "workspace-page-notes", symbolsOnly: symbolsOnly)
        .popover(isPresented: $showOptions, attachmentAnchor: .rect(.bounds), arrowEdge: .top) {
          NoteViewOptions(scope: scope)
            .presentationCompactAdaptation(horizontal: .popover, vertical: .sheet)
        }
      button(language.text(.navConversation), symbol: "bubble.left.and.bubble.right", page: 1, id: "workspace-page-chat", symbolsOnly: symbolsOnly)
    }
  }

  private func button(_ title: String, symbol: String, page: Int, id: String, symbolsOnly: Bool) -> some View {
    let selected = selection == page
    let options = selected && page == 0
    return Button {
      if options { showOptions.toggle() } else { select(page) }
    } label: {
      HStack(spacing: 4) {
        if symbolsOnly { Image(systemName: symbol) }
        else { Text(title).fixedSize() }
        if page == 0 {
          Image(systemName: "chevron.down")
            .font(.caption2.weight(.semibold))
            .rotationEffect(.degrees(showOptions && !reduceMotion ? 180 : 0))
            .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: showOptions)
            .opacity(options ? 1 : 0).accessibilityHidden(true)
        }
      }.font(.subheadline.weight(selected ? .semibold : .medium))
        .foregroundStyle(selected ? liveGreen : liveInk.opacity(0.72))
        .padding(.horizontal, 10)
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .overlay(alignment: .topTrailing) {
          if page == 1 && hasUpdate { Circle().fill(liveGreen).frame(width: 6, height: 6).padding(.top, 9) }
        }
    }.buttonStyle(TormiePressStyle())
      .accessibilityLabel(Text(title))
      .accessibilityHint(options ? language.text(.notesFilter) + ", " + language.text(.notesSort) : "")
      .accessibilityValue(options ? scope.kind.title(language) + ", " + language.text(scope.oldestFirst ? .notesOldest : .notesNewest)
        : (page == 1 && hasUpdate ? language.text(.modeUpdate) : ""))
      .accessibilityAddTraits(selected ? .isSelected : [])
      .accessibilityIdentifier(id)
  }
}

private struct WorkspaceReadingHeader<Content: View>: View {
  let chrome: ReadingChromeState
  let onNotes: Bool
  let interactive: Bool
  let height: CGFloat
  @ViewBuilder let content: () -> Content
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

  var body: some View {
    let hidden = onNotes && !voiceOver && chrome.headerCollapsed
    content()
      .offset(y: hidden && !reduceMotion ? -height : 0)
      .opacity(hidden ? 0 : 1)
      .clipped()
      .allowsHitTesting(interactive && !hidden)
      .accessibilityHidden(!interactive || hidden)
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: hidden)
  }
}

struct SystemRecordingPresentation: Identifiable {
  let id = UUID()
  var requestedID: UUID? = nil
  let startsRecording: Bool
  var destination: SystemRecordingDestination = .notes
  var delivery: SystemRecordingDelivery? = nil
}

// The pager mounts each page in its own UIHostingController. Forward the
// account preferences and service capabilities across both hosting roots.
private struct WorkspacePageStyle: ViewModifier {
  let language: InterfaceLanguage
  let capabilities: ServiceConfig.Capabilities?
  func body(content: Content) -> some View {
    content.environment(\.interfaceLanguage, language)
      .environment(\.voiceWaveformsEnabled, capabilities?.voiceWaveforms == true)
      .environment(\.sharedVoiceJobsEnabled, capabilities?.voiceJobs == true)
      .tint(liveGreen)
      .menuOrder(.fixed)
  }
}

struct AccountWorkspace: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @State private var systemCapture = SystemCaptureBridge.shared
  @State private var systemCaptureSheet: SystemCaptureRoute?
  @State private var systemRecording: SystemRecordingPresentation?
  @State private var reminders = RecordReminders.shared
  @State private var remindedRecord: RecordReminder?
  private var tab: Int { store.onboarding.page ?? 0 }
  @State private var sheet: WorkspaceSheet?
  @State private var revealAfterDismiss: SyncNoteTarget?
  @State private var revealInFeed: SyncNoteTarget?
  @State private var chatLatestRequest = 0
  @State private var discussion: CardDiscussion?
  @State private var editorRegistration = RecordEditorRegistration()
  @State private var detailRegistration = RecordEditorRegistration()
  @State private var editingRecord: ServiceRecord?
  @State private var focusedRecord: RecordCardItem?
  @State private var focusedIdentity: WorkspaceIdentity?
  @State private var recordShare: RecordShareRequest?
  @State private var voiceCapture = VoiceCapture()
  @State private var chatVoice = ChatVoiceController()
  // The composer can be recreated when changing conversations.
  @State private var callAfterSwitch: UUID?
  @State private var setupAssistant = SetupAssistantModel()
  @State private var chatVoiceHeight: CGFloat = 420
  @State private var voiceStartTask: Task<Void, Never>?
  @State private var reviewVoice = false
  @State private var voiceCancelArmed = false
  @State private var voiceHolding = false
  @State private var voiceLocked = false
  @State private var voiceGesture = VoiceGestureProgress()
  @State private var showCaptureAttachments = false
  @State private var captureAttachmentDestination: WorkspaceSheet?
  @State private var recentCaptureDraft: QueuedCapture?
  @State private var capturePickerOwner: WorkspaceIdentity?
  @State private var preparingCapturePhoto = false
  @State private var voicePanelHeight: CGFloat = 620
  @State private var voiceNotice: String?
  @State private var showingMenu = false
  @State private var menuAction: (() -> Void)?
  @State private var composerResignToken = 0
  @Environment(\.scenePhase) private var scenePhase
  @State private var controls = ReadingControlsTracker()
  @State private var readingChrome = ReadingChromeState()
  @State private var workspaceHeaderHeight: CGFloat = 44
  @AppStorage(CaptureShortcuts.key) private var storedShortcuts = ""
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.dynamicTypeSize) private var typeSize
  private let captureDockHeight: CGFloat = 46
  private let captureDockBottomPadding: CGFloat = 6
  private var captureDockClearance: CGFloat { captureDockHeight + captureDockBottomPadding }
  private var workspaceCanvas: Color { tab == 0 ? notesCanvas : conversationCanvas }
  private var voiceActive: Bool { voiceCapture.starting || voiceCapture.recording }
  private var canSuggestScreenshotShare: Bool {
    tab == 0 && store.identity != nil && !voiceActive && !showingMenu && sheet == nil && editingRecord == nil
      && systemCaptureSheet == nil && remindedRecord == nil
      && systemRecording == nil && !showCaptureAttachments && !reviewVoice
      && store.selectedRecord == nil && recordShare == nil
  }
  private var recordsPage: some View {
    let owner = store.identity, session = store.writingSessionID
    return LiveRecords(store: store, isActive: tab == 0, syncTarget: $revealInFeed,
        headerClearance: voiceOver ? 0 : workspaceHeaderHeight, readingChrome: readingChrome,
        captureDockClearance: captureDockClearance,
        screenshotSharingEnabled: canSuggestScreenshotShare && focusedRecord == nil,
        onReference: discussRecord,
        onDiscuss: { context in
          guard let session = store.cardSession(context) else { return }
          discussion = session
          changePage(1)
        },
        onOpen: { record in Task { await store.open(record) } },
        onEdit: { record in
          guard let owner, owner == store.identity, session == store.writingSessionID,
            controls.editIntent.mayEdit(at: ProcessInfo.processInfo.systemUptime) else { return }
          editingRecord = record
        },
        onFocus: { item in
          stopVoiceForNavigation()
          focusedIdentity = store.identity
          withAnimation(reduceMotion ? .easeOut(duration: 0.16) : .smooth(duration: 0.24)) { focusedRecord = item }
        },
        onShareLocal: { document in
          stopVoiceForNavigation()
          presentShare(document, owner: owner, session: session)
        },
        onScrollActivity: scrollActivity)
        .overlay {
          if voiceActive {
            Color.clear.contentShape(Rectangle()).onTapGesture {}
              .accessibilityHidden(true)
          }
        }
        .padding(.top, voiceOver ? workspaceHeaderHeight : 0)
    .background(notesCanvas)
    .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) {
      voicePanelHeight = max(140, $0 - workspaceHeaderHeight - 24)
    }
    .clipped()
    .overlay(alignment: .bottom) {
      // Records scroll under the floating dock; fading them out makes that read as
      // intended depth instead of text colliding with the controls.
      LinearGradient(colors: [notesCanvas.opacity(0), notesCanvas], startPoint: .top, endPoint: .bottom)
        .frame(height: captureDockClearance + 28).allowsHitTesting(false).accessibilityHidden(true)
    }
    .overlay(alignment: .bottom) {
      // Keep the UIKit control mounted until the current press ends.
      captureDock.padding(.bottom, captureDockBottomPadding)
        .opacity(voiceActive ? 0 : 1).accessibilityHidden(voiceActive)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: voiceActive)
    }
    .overlay(alignment: .bottom) {
      captureAccessory.padding(.bottom, voiceActive ? 8 : captureDockClearance + 8)
    }
    .accessibilityElement(children: .contain).accessibilityIdentifier("workspace-records").environment(\.dynamicTypeSize, typeSize)
    .environment(\.beforeOriginalPresentation, stopVoiceForNavigation)
  }
  private var workspaceNavigation: some View {
    NavigationStack {
      WorkspacePager(selection: Binding(get: { tab }, set: { changePage($0) }), reduceMotion: reduceMotion) {
        recordsPage.modifier(WorkspacePageStyle(language: language, capabilities: store.config?.capabilities))
      } conversation: {
        if let discussion, store.currentDiscussion(discussion) {
          NoteDiscussionView(store: store, session: discussion)
            .safeAreaInset(edge: .bottom, spacing: 0) { systemRecordingBanner }
            .id(discussion.context.id)
            .padding(.top, workspaceHeaderHeight)
            .background(conversationCanvas)
            .modifier(WorkspacePageStyle(language: language, capabilities: store.config?.capabilities))
        } else {
          mainConversation
        }
      }
        // A sheet's keyboard must not resize the background List and pager.
        // Chat still avoids the keyboard when it is the active workspace page.
        .ignoresSafeArea(tab == 0 ? .keyboard : [], edges: .bottom)
        .background { workspaceCanvas.ignoresSafeArea(.container, edges: [.top, .bottom]) }
        // Move the header without resizing the list or shifting its current record.
        .overlay(alignment: .top) {
          WorkspaceReadingHeader(chrome: readingChrome, onNotes: tab == 0,
            interactive: !voiceActive, height: workspaceHeaderHeight) {
            workspaceHeader
              .background(workspaceCanvas.opacity(tab == 0 && !reduceTransparency ? 0.92 : 1))
              .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { workspaceHeaderHeight = $0 }
          }
        }

        .overlay(alignment: .top) {
          if let due = reminders.foregroundReminder {
            Button(language.text(.iosLiveReminderReady)) { reminders.open(due) }
              .font(.subheadline).padding(12).glassEffect(.regular.interactive(), in: .capsule).padding(.top, 8)
          }
        }
      .toolbar(.hidden, for: .navigationBar)
    }
  }
  private var mainConversation: some View {
        LiveConversation(store: store, setupAssistant: setupAssistant, isActive: tab == 1 && discussion == nil, latestRequest: chatLatestRequest, onCapture: { action in
          switch action {
          case .text: sheet = .capture
          case .voice: openRecorder(destination: .chat)
          case .photo: sheet = .photos
          }
        })
          .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { chatVoiceHeight = max(140, $0 - 100) }
          .safeAreaInset(edge: .bottom, spacing: 0) {
            if !store.selectingMessages {
              VStack(spacing: 4) {
                systemRecordingBanner
                LiveMessageComposer(store: store, chatVoice: chatVoice, setupAssistant: setupAssistant,
                  callAfterSwitch: $callAfterSwitch, isActive: tab == 1 && discussion == nil,
                  maximumVoiceHeight: chatVoiceHeight, resignToken: composerResignToken,
                  onBeginEditing: { chatLatestRequest &+= 1 },
                  openRecorder: { openRecorder(destination: .chat) })
              }.padding(.vertical, 8)
                // Opaque, like the records dock: the list viewport reaches the bottom of the
                // screen, so messages stayed readable through the input bar and in the
                // home-indicator area below it.
                .background { conversationCanvas.ignoresSafeArea(.container, edges: .bottom) }
            }
          }
          .padding(.top, workspaceHeaderHeight)
          .background(conversationCanvas)
          .id(store.conversationPresentationKey)
          .accessibilityElement(children: .contain).accessibilityIdentifier("workspace-conversation").environment(\.dynamicTypeSize, typeSize)
          .environment(\.beforeOriginalPresentation, stopVoiceForNavigation)
          .modifier(WorkspacePageStyle(language: language, capabilities: store.config?.capabilities))
  }
  @Sendable private func loadRecordPhoto(_ asset: ServiceAsset, owner: WorkspaceIdentity) async throws -> Data? {
    do {
      if let bytes = try await systemCapture.photoBytes(asset, owner: owner) { return bytes }
    } catch is CancellationError { throw CancellationError() }
    catch {
      // Acknowledging a share can retire its app-group file in flight. The
      // verified retained original is written before the journal is retired.
      if let bytes = try await store.recordPhotoBytes(asset, owner: owner) { return bytes }
      throw error
    }
    return try await store.recordPhotoBytes(asset, owner: owner)
  }
  private var workspacePresentation: some View {
    // Every sheet already tints its actions liveGreen; the workspace was the one surface on
    // near-black, which left unstyled buttons, links and alert actions reading as body text.
    workspaceNavigation.tint(liveGreen)
    .overlay(alignment: .bottom) {
      RecordTrashFeedback(store: store, onOpenTrash: { sheet = .trash }).padding(.horizontal, 16).padding(.bottom, 82)
    }
    .allowsHitTesting(focusedRecord == nil).accessibilityHidden(focusedRecord != nil)
    .overlay { recordFocusOverlay.allowsHitTesting(focusedRecord != nil).accessibilityHidden(focusedRecord == nil) }
    .environment(\.beforeOriginalPresentation, stopVoiceForNavigation)
    .environment(\.selectRecordTag, { tag in
      stopVoiceForNavigation()
      sheet = nil; editingRecord = nil; store.selectedRecord = nil; focusedRecord = nil
      changePage(0)
      let epoch = store.connectionOwnerEpoch
      Task {
        guard let epoch, store.connectionOwnerEpoch == epoch else { return }
        await store.recordTagScope.toggleTag(tag)
      }
    })
    .onChange(of:store.requestedConnectionSetup){_,requested in
      if requested { sheet=nil;consumeConnectionSetup() }
    }
    .onChange(of:store.setupAssistantContext){_,_ in setupAssistant.retire()}
    .onChange(of:store.requestedProcessingPrivacy) { _, requested in
      if requested { stopVoiceForNavigation();sheet = .privacy;store.requestedProcessingPrivacy=false }
    }
    .onChange(of: store.requestedPersonalReplies) { _, requested in
      if requested {
        store.requestedPersonalReplies = false
        stopVoiceForNavigation()
        sheet = .personalReplies
      }
    }
    .sheet(item: $sheet, onDismiss: {
      if let destination = revealAfterDismiss {
        revealAfterDismiss = nil
        revealSyncNote(destination)
      } else { consumePendingEntry() }
    }) { workspaceSheet($0) }
    .sheet(isPresented: $showingMenu, onDismiss: finishMenuDismissal) { workspaceMenuSheet }
    .sheet(item: $editingRecord, onDismiss: { editorRegistration.close(); consumePendingEntry() }) { record in
      LiveRecordEditor(store: store, record: record, registration: editorRegistration).presentationDragIndicator(.visible)
    }
    .sheet(item: $systemCaptureSheet, onDismiss: { systemCapture.finishRoute(); consumePendingEntry() }) { request in SystemCaptureEditor(request: request) }
    .sheet(item: $remindedRecord, onDismiss: { reminders.finishOpen(); consumePendingEntry() }) { reminder in
      ReminderOriginalView(store: store, reminder: reminder) { LiveAssetView(client: store.client, asset: $0, identity: store.identity) }
    }
    .fullScreenCover(item: $systemRecording, onDismiss: { consumePendingEntry() }) { presentation in
      SystemRecordingView(requestedID: presentation.requestedID, startImmediately: presentation.startsRecording,
        destination: presentation.destination, delivery: presentation.delivery, store: store)
    }
    .sheet(item: $store.selectedRecord, onDismiss: { detailRegistration.close(); consumePendingEntry() }) { record in
      LiveRecordDetail(registration: detailRegistration, store: store, record: record)
    }
    .sheet(item: $recordShare) { request in
      if request.isCurrent(in: store) {
        ShareCardStudio(document: request.document, client: store.client, owner: request.owner, nearby: { store.records },
          isCurrent: { request.isCurrent(in: store) })
      }
    }
    .sheet(isPresented: $showCaptureAttachments, onDismiss: {
      guard capturePickerOwner == store.identity else {
        captureAttachmentDestination = nil; recentCaptureDraft = nil; return
      }
      if let draft = recentCaptureDraft { recentCaptureDraft = nil; sheet = .recentPhoto(draft.id) }
      else if let destination = captureAttachmentDestination { captureAttachmentDestination = nil; sheet = destination }
      else { consumePendingEntry() }
    }) {
      NativeAttachmentPanel(title: language.text(.iosAddRecord), textTitle: language.text(.iosAttachWrite), disabled: preparingCapturePhoto,
        photos: { captureAttachmentDestination = .photos; showCaptureAttachments = false },
        files: { captureAttachmentDestination = .attachment; showCaptureAttachments = false },
        text: { captureAttachmentDestination = .capture; showCaptureAttachments = false },
        selectRecent: { url, mime in
          guard let owner = capturePickerOwner, owner == store.identity else { return }
          if let draft = await store.stageRecordAttachment(url, mime: mime, owner: owner, input: .photoPicker), store.identity == owner {
            recentCaptureDraft = draft; showCaptureAttachments = false
          }
        }, onPreparing: { preparingCapturePhoto = $0 }, isNote: true, canvas: notesCanvas)
    }
    .sheet(isPresented: $reviewVoice, onDismiss: { consumePendingEntry() }) { LiveVoiceSheet(store: store, capture: voiceCapture, compactReview: true) }
    .environment(\.recordPhotoLoader, loadRecordPhoto)
  }
  private var workspaceCaptureLifecycle: some View {
    workspacePresentation.task(id: store.voiceCaptionContextKey) { voiceCapture.bind(identity: store.identity, client: store.client, liveCaptionsAvailable: store.canUseLiveCaptions) }
    .onChange(of: tab) { _, next in
      readingChrome.setReading(false)
      readingChrome.restoreHeader()
      stopVoiceForNavigation()
      store.setChatVoiceActive(next == 1 && discussion == nil && scenePhase == .active)
    }
    .onChange(of: voiceOver) { _, _ in readingChrome.restoreHeader() }
    .onChange(of: sheet) { _, next in if next != nil { stopVoiceForNavigation() } }
    .onChange(of: systemCapture.route?.id) { _, _ in consumePendingEntry() }
    .onChange(of: AgentUpdates.shared.pending) { _, _ in consumePendingEntry() }
    .onChange(of: systemCapture.context?.generation) { _, _ in consumePendingEntry() }
    .onChange(of: reminders.pendingOpen?.id) { _, _ in consumePendingEntry() }
    .onChange(of: systemCaptureSheet?.id) { _, next in if next != nil { stopVoiceForNavigation() } }
    .onAppear { voiceCapture.language = language; chatVoice.language = language; chatVoice.capture.language = language; store.setChatVoiceActive(tab == 1 && discussion == nil && scenePhase == .active); consumePendingEntry() }
    .onChange(of: language) { _, next in voiceCapture.language = next; chatVoice.language = next; chatVoice.capture.language = next }
    .onChange(of: editingRecord?.id) { _, next in if next != nil { stopVoiceForNavigation() } }
    .onChange(of: store.selectedRecord?.id) { _, next in if next != nil { stopVoiceForNavigation() } }
    .onChange(of: voiceActive) { _, active in
      if !active { voiceHolding = false; voiceLocked = false }
    }
  }
  var body: some View {
    // The recovery scene also mounts AccountWorkspace directly. Supply the
    // same verified capabilities to its overlay, sheets and hosted pages.
    workspaceCaptureLifecycle
    .environment(\.voiceWaveformsEnabled, store.config?.capabilities.voiceWaveforms == true)
    .environment(\.sharedVoiceJobsEnabled, store.config?.capabilities.voiceJobs == true)
    .onChange(of: scenePhase) { _, next in
      let waitingForPermission = next == .inactive &&
        (voiceCapture.requestingMicrophonePermission || chatVoice.capture.requestingMicrophonePermission)
      store.setChatVoiceActive((next == .active || waitingForPermission) && tab == 1 && discussion == nil)
      if next != .active {
        if !waitingForPermission { stopVoiceForNavigation() }
        Task { await store.saveWritingDraft() }
      }
      if next == .background { focusedRecord = nil }
    }
    .onChange(of: store.requestedNoteChat?.id) { _, _ in
      guard let context = store.requestedNoteChat else { return }
      store.requestedNoteChat = nil
      guard store.isCurrentRecordReplyContext(context) else { return }
      discussRecord(context.record)
    }
    .onChange(of: store.referenceSelectionRevision) { _, _ in discussion = nil; changePage(1) }
    .onChange(of: store.conversationEntryRevision) { _, _ in discussion = nil }
    .onChange(of: discussion?.context.id) { _, _ in
      store.setChatVoiceActive(tab == 1 && discussion == nil && scenePhase == .active)
    }
    .onChange(of: store.identity) { _, _ in
      readingChrome.restoreHeader()
      chatVoice.interrupt(); store.invalidateChatVoice()
      menuAction = nil; showingMenu = false
      editingRecord = nil; focusedRecord = nil; focusedIdentity = nil; recordShare = nil; showCaptureAttachments = false
      captureAttachmentDestination = nil; recentCaptureDraft = nil; capturePickerOwner = nil; preparingCapturePhoto = false
    }
    .onChange(of: tab) { old, new in
      if old != new { focusedRecord = nil }
      if new == 0 { discussion = nil }
    }
    .onChange(of: store.searchDeletedRecordIDs) { _, deleted in
      if let focusedRecord, deleted.contains(focusedRecord.id) { closeFocusedRecord() }
    }
    .onChange(of: store.writingSessionID) { _, _ in
      revealAfterDismiss = nil; revealInFeed = nil
      discussion = nil
      editingRecord = nil; recordShare = nil; focusedRecord = nil; focusedIdentity = nil
    }
    .onDisappear { voiceStartTask?.cancel(); voiceCapture.stop(); chatVoice.interrupt(); store.setChatVoiceActive(false) }
  }
  @ViewBuilder private func workspaceSheet(_ item: WorkspaceSheet) -> some View {
    switch item {
    case .capture:
      LiveCaptureSheet(store: store).presentationDetents([.medium, .large])
    case .attachment:
      NoteWritingEntry(store: store, entry: .files).presentationDetents([.medium, .large])
    case .photos:
      NoteWritingEntry(store: store, entry: .photos).presentationDetents([.medium, .large])
    case .recentPhoto(let id):
      NoteWritingEntry(store: store, entry: .recent(id)).presentationDetents([.medium, .large])
    case .video: VideoDiarySheet(store: store)
    case .voice: LiveVoiceSheet(store: store)
    case .settings:
      let session = store.writingSessionID
      LiveSettings(store: store) { id in
        guard session == store.writingSessionID, store.identity != nil else { return }
        revealAfterDismiss = SyncNoteTarget(recordID: id, session: session)
        sheet = nil
      }.environment(\.dynamicTypeSize, typeSize)
    case .syncSettings:
      let session = store.writingSessionID
      NavigationStack {
        DevicesSyncSettings(store: store, isRoot: true) { id in
          guard session == store.writingSessionID, store.identity != nil else { return }
          revealAfterDismiss = SyncNoteTarget(recordID: id, session: session)
          sheet = nil
        }
      }.tint(liveGreen)
        .environment(\.closeSettings, { sheet = nil })
    case .privacy: NavigationStack { PrivacyAccountSettings(store: store, processingOnly: true) }
    case .personalReplies:
      PersonalReplySetup(store: store, reviewPermissions: { sheet = .privacy })
        .presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.medium, .large])
        .presentationDragIndicator(.visible)
    case .trash: RecordTrashSheet(store: store)
    case .places(let epoch): NotePlacesSheet(access: NotePlacesAccess(store: store, epoch: epoch))
    case .placeEditor(let recordID, let epoch):
      NotePlaceEditor(access: NotePlacesAccess(store: store, epoch: epoch), recordID: recordID)
    case .library(let epoch):
      SharedLibrarySheet(access: LibraryAccess(store: store, epoch: epoch))
    case .plans(let target):
      NavigationStack {
        if let target {
          AutomationTasks(store: store, agentID: target.agentID, taskID: target.taskID).settingsDone()
        } else { AutomationSettings(store: store) }
      }
      .environment(\.closeSettings, { sheet = nil })
    case .agentSpace(let agentID): TormieAgentSpace(store: store, agentID: agentID).environment(\.dynamicTypeSize, typeSize)
    case .conversationAgents:
      ConversationAgentPicker(store: store, onSelected: { changePage(1) }, onOpenSpace: { sheet = store.selectedAgentSettings })
        .presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.medium, .large]).presentationDragIndicator(.visible)
        .presentationBackground(conversationCanvas)
    case .connections: AgentConnectionsSheet(store: store)
    case .captureDrafts: CaptureDraftLibrary(store: store)
    case .search:
      LiveSearch(store: store, epoch: store.connectionOwnerEpoch, destination: .browse { record in
        sheet = nil
        // Search explicitly quotes into the current draft. Its selection
        // revision opens Chat without starting a separate card discussion.
        store.referenceRecord(record)
      }, onSearchQuestionSent: {
        sheet = nil
        chatLatestRequest &+= 1
        changePage(1)
      })
    }
  }
  @ViewBuilder private var recordFocusOverlay: some View {
      if let focused = focusedRecord, let owner = focusedIdentity, owner == store.identity,
        !store.searchDeletedRecordIDs.contains(focused.id) {
        let item = store.records.first { $0.id == focused.id && $0.version == focused.record.version }
          .map(RecordCardItem.init) ?? focused
        let session = store.writingSessionID
        FocusedRecordView(item: item, client: store.client, identity: owner,
          onClose: closeFocusedRecord,
          onReference: { closeFocusedRecord(); discussRecord(item.record) },
          onOpen: { closeFocusedRecord(); Task { await store.open(item.record) } },
          onEdit: { closeFocusedRecord(); editingRecord = item.record },
          onRetryTranscription: { request in
            guard store.identity == owner, session == store.writingSessionID else { return false }
            return await store.transcribeSavedVoice(item.record, requestID: request)
          }, transcriptionState: store.voiceTextState(for: item.record),
          voiceAccess: store.voiceCardAccess(for: item.record), audioStore: store,
          onShare: { presentShare($0, owner: owner, session: session) },
          onManagePlaces: item.record.version > 0 && store.config?.capabilities.notePlaces == true ? {
            guard let epoch = store.connectionOwnerEpoch, epoch == session else { return }
            closeFocusedRecord()
            sheet = .placeEditor(recordID: item.id, epoch: epoch)
          } : nil,
          onDelete: store.canRequestRecordTrash && !store.deferredDeletions.contains(where: { $0.recordID == item.id }) ? {
            closeFocusedRecord()
            Task { await store.deleteRecord(item.record, owner: owner) }
          } : nil, deletionBusy: store.recordTrashBusy.contains(item.id),
          screenshotSession: canSuggestScreenshotShare ? session : nil)
          .onChange(of: store.voiceTextState(for: item.record)) { old, next in
            if old.isPending, next == .idle, focusedRecord?.id == item.id,
              let updated = store.records.first(where: { $0.id == item.id }), updated.version > item.record.version {
              focusedRecord = RecordCardItem(updated)
            }
          }
          .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.97)))
      }
  }
  private func closeFocusedRecord() {
    withAnimation(reduceMotion ? .easeOut(duration: 0.16) : .smooth(duration: 0.22)) { focusedRecord = nil }
  }
  private func presentShare(_ document: ShareCardDocument, owner: WorkspaceIdentity?, session: UUID) {
    guard let owner else { return }
    let request = RecordShareRequest(document: document, owner: owner, session: session)
    if request.isCurrent(in: store) { recordShare = request }
  }
  private func revealSyncNote(_ target: SyncNoteTarget) {
    guard store.identity != nil, store.writingSessionID == target.session else { return }
    changePage(0)
    readingChrome.restoreHeader()
    if let current = store.localNoteCaptures.first(where: { $0.recordID == target.recordID }),
       current.conflictedTextRevision != nil, store.canEditPendingRecord(current) {
      editingRecord = current.localRecord
    } else { revealInFeed = target }
  }
  private var hasSyncNotice: Bool { store.syncIssue != nil || store.savedPendingCount > 0 || store.hasSyncNoteActivity }
  private var syncNoticeValue: String {
    if store.hasSyncNoteIssue { return language.text(.iosSyncReview) }
    if store.syncIssue != nil { return language.text(.iosSyncWillRetry) }
    if store.savedPendingCount > 0 { return language.text(.iosLiveWaitingSync) }
    return store.hasSyncNoteActivity ? language.text(.iosSyncTranscripts) : ""
  }
  private var workspaceHeader: some View {
    HStack(spacing: 8) {
      Button {
        stopVoiceForNavigation()
        composerResignToken &+= 1
        showingMenu = true
      } label: {
        headerSymbol("line.3.horizontal").overlay(alignment: .topTrailing) {
          if hasSyncNotice {
            Image(systemName: store.hasSyncNoteIssue ? "exclamationmark.circle.fill" :
              (store.syncIssue == nil ? "clock.fill" : "arrow.triangle.2.circlepath"))
              .font(.system(size: 11, weight: .medium)).foregroundStyle(store.hasSyncNoteIssue ? liveGreen : Color.secondary)
              .contentTransition(.opacity)
              .padding(3).background(.regularMaterial, in: .circle)
              .accessibilityHidden(true).allowsHitTesting(false)
              .transition(.opacity)
          }
        }.animation(.easeOut(duration: 0.16), value: hasSyncNotice)
      }
        .buttonStyle(.plain).frame(width: 44, height: 44)
        .accessibilityLabel(language.text(.iosMenu))
        .accessibilityValue(syncNoticeValue)
        .accessibilityIdentifier("workspace-menu")
      WorkspacePageSwitch(scope: store.recordTagScope, hasUpdate: store.onboarding.hasProactiveUpdate, selection: tab, select: changePage)
        .frame(maxWidth: .infinity)
      if tab == 1, discussion != nil {
        Button { discussion = nil } label: { headerSymbol("xmark") }
          .buttonStyle(.plain).frame(width: 44, height: 44)
          .accessibilityLabel(language.text(.chatBack)).accessibilityIdentifier("close-note-discussion")
      } else if tab == 1 {
        Button { sheet = .identityButton(onChat: true, agentID: store.selectedConversationAgentID) } label: {
          ConversationAgentMark(agentID: store.selectedConversationAgentID, name: store.selectedConversationAgentName,
            kind: store.selectedConversationAgent?.kind, size: 26,
            muted: store.selectedConversationAgentIsMac && !store.selectedConversationAvailability.canSend)
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(TormiePressStyle())
          .accessibilityLabel(language.text(.iosAgentSpaceButton).replacingOccurrences(of: "{name}", with: store.selectedConversationAgentName))
          .accessibilityIdentifier("conversation-agent-picker")
      } else {
        Button { sheet = .search } label: { headerSymbol("magnifyingglass") }
          .buttonStyle(.plain).frame(width: 44, height: 44)
          .keyboardShortcut("f", modifiers: .command)
          .accessibilityLabel(language.text(.iosSearch)).accessibilityIdentifier("workspace-search")
      }
    }.padding(.horizontal, 16)
  }
  private var menuEstimatedRowsHeight: CGFloat {
    let canOpenLibrary = store.config?.capabilities.sharedLibrary == true
    let canOpenPlaces = store.config?.capabilities.notePlaces == true
    let epoch = store.connectionOwnerEpoch
    let stack = typeSize.isAccessibilitySize || epoch == nil || !(canOpenLibrary || canOpenPlaces)
    let destinationRows = 1 + (epoch != nil && canOpenLibrary ? 1 : 0) + (epoch != nil && canOpenPlaces ? 1 : 0)
    var noteRows = 1 + (tab == 1 ? 1 : 0)
    if SystemRecordingCoordinator.shared.hasDraftsToReview { noteRows += 1 }
    if !store.recoverableCaptures.isEmpty { noteRows += 1 }
    if store.showsRecordTrash { noteRows += 1 }
    var preferenceRows = 1
    if tab == 0 { preferenceRows += 1 }
    else if store.config?.capabilities.setupSuggestions == true, store.setupAssistantContext != nil { preferenceRows += 1 }
    if hasSyncNotice || store.hasHeldRecordings { preferenceRows += 1 }
    let dividerHeight: CGFloat = 17
    let bottomPadding: CGFloat = 12
    if stack {
      return CGFloat(destinationRows + noteRows + preferenceRows) * 52 + 2 * dividerHeight + bottomPadding
    }
    return 90 + 2 * dividerHeight + CGFloat(noteRows + preferenceRows) * 52 + bottomPadding
  }
  private var workspaceMenuSheet: some View {
    WorkspaceMenuSheet(store: store, estimatedRowsHeight: menuEstimatedRowsHeight, choose: { epoch, day in
      closeMenu {
        guard store.connectionOwnerEpoch == epoch else { return }
        changePage(0)
        Task {
          guard store.connectionOwnerEpoch == epoch else { return }
          await store.recordTagScope.toggleDay(day)
        }
      }
    }) {
      menuDestinations
      menuDivider
      menuNotes
      menuDivider
      menuPreferences
    }
  }

  private var menuDivider: some View {
    Divider().padding(.vertical, 8)
  }

  private var menuDestinations: some View {
    let canOpenLibrary = store.config?.capabilities.sharedLibrary == true
    let canOpenPlaces = store.config?.capabilities.notePlaces == true
    let epoch = store.connectionOwnerEpoch
    let stack = typeSize.isAccessibilitySize || epoch == nil || !(canOpenLibrary || canOpenPlaces)
    let layout = stack ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 8))
    let onChat = tab == 1
    return layout {
      Button(language.text(onChat ? .navNotes : .navConversation),
        systemImage: onChat ? "rectangle.stack" : "bubble.left.and.bubble.right") {
        closeMenu { changePage(onChat ? 0 : 1) }
      }.accessibilityIdentifier(onChat ? "workspace-menu-notes" : "workspace-menu-chat")
      if let epoch, canOpenLibrary {
        Button(language.text(.navLibrary), systemImage: "books.vertical") {
          closeMenu { sheet = .library(epoch) }
        }.accessibilityIdentifier("workspace-library")
      }
      if let epoch, canOpenPlaces {
        Button(language.text(.navPlaces), systemImage: "map") {
          closeMenu { sheet = .places(epoch) }
        }.accessibilityIdentifier("workspace-places")
      }
    }
    .labelStyle(WorkspaceMenuLabel(prominent: !stack))
    .padding(.bottom, stack ? 0 : 10)
  }

  @ViewBuilder private var menuNotes: some View {
    if tab == 1 {
      Button(language.text(.iosSearch), systemImage: "magnifyingglass") { closeMenu { sheet = .search } }
        .keyboardShortcut("f", modifiers: .command)
        .accessibilityIdentifier("workspace-menu-search")
    }
    NavigationLink {
      captureMenuPage
    } label: {
      HStack {
        Label(language.text(.notesNew), systemImage: "square.and.pencil")
        Image(systemName: "chevron.forward").font(.footnote.weight(.semibold))
          .foregroundStyle(.tertiary).accessibilityHidden(true)
      }.contentShape(Rectangle())
    }.accessibilityIdentifier("workspace-menu-new-note")
    if SystemRecordingCoordinator.shared.hasDraftsToReview {
      Button(language.text(.iosRecordings), systemImage: "waveform") {
        closeMenu { systemRecording = .init(startsRecording: false) }
      }.accessibilityIdentifier("workspace-menu-recordings")
    }
    if !store.recoverableCaptures.isEmpty {
      Button(language.text(.iosUnsent), systemImage: "tray") { closeMenu { sheet = .captureDrafts } }
    }
    if store.showsRecordTrash {
      Button(language.text(.navTrash), systemImage: "trash") { closeMenu { sheet = .trash } }
        .accessibilityIdentifier("workspace-trash")
    }
  }

  @ViewBuilder private var menuPreferences: some View {
    if tab == 0 {
      Button(language.text(.iosAgent), systemImage: "person.crop.circle") {
        closeMenu { sheet = .identityButton(onChat: false) }
      }.accessibilityIdentifier("workspace-menu-agent")
    } else if store.config?.capabilities.setupSuggestions == true, let context = store.setupAssistantContext {
      // Chat already has a direct route to the current Agent Space in its header.
      Button(language.text(.iosSetup), systemImage: "slider.horizontal.3") {
        closeMenu { setupAssistant.start(context: context) }
      }.disabled(store.savingMessage || store.preparingChatMedia || chatVoice.active || chatVoice.finishing)
        .accessibilityIdentifier("conversation-setup")
    }
    if hasSyncNotice || store.hasHeldRecordings {
      let heldOnly = !hasSyncNotice
      let count = store.syncNoteItems.count + store.isolatedCaptures.count
      Button {
        closeMenu { sheet = .syncSettings }
      } label: {
        Label {
          HStack {
            Text(language.text(heldOnly ? .iosSyncHeldRecordings : .iosSync))
            if count > 0 {
              Spacer()
              Text(count.formatted()).monospacedDigit().foregroundStyle(.secondary).accessibilityHidden(true)
            }
          }
        } icon: { Image(systemName: heldOnly ? "pause.circle" : (store.hasSyncNoteIssue ? "exclamationmark.circle" : "arrow.triangle.2.circlepath")) }
      }.accessibilityValue(heldOnly ? language.text(.iosOutboxHeld) : count == 0 ? syncNoticeValue :
        language.text(.iosSyncTaskCount).replacingOccurrences(of: "{count}", with: count.formatted()))
        .accessibilityIdentifier("workspace-menu-sync")
    }
    Button(language.text(.navSettings), systemImage: "gearshape") { closeMenu { sheet = .settings } }
      .accessibilityIdentifier("workspace-menu-settings")
  }

  private func closeMenu(_ action: @escaping () -> Void) {
    guard showingMenu, menuAction == nil else { return }
    let session = store.writingSessionID
    menuAction = { if store.writingSessionID == session { action() } }
    showingMenu = false
  }
  private func finishMenuDismissal() {
    let action = menuAction
    menuAction = nil
    action?()
    consumePendingEntry()
  }
  private func consumeSystemRoute() {
    guard let route = systemCapture.route, sheet == nil, editingRecord == nil,
      store.selectedRecord == nil, systemCaptureSheet == nil, remindedRecord == nil, systemRecording == nil, !reviewVoice else { return }
    switch route.mode {
    case .write, .attachment: systemCaptureSheet = route
    case .voice:
      if !voiceActive {
        if let id = route.recordingID {
          systemRecording = .init(requestedID: id, startsRecording: false)
        } else {
          openRecorder()
        }
      }
      systemCapture.finishRoute()
    case .search: sheet = .search; systemCapture.finishRoute()
    }
  }
  private func consumeConnectionSetup() {
    guard store.requestedConnectionSetup,let context=store.setupAssistantContext else{return}
    store.requestedConnectionSetup=false;stopVoiceForNavigation();changePage(1);setupAssistant.start(context:context)
  }
  private func consumePendingEntry() {
    guard !showingMenu, menuAction == nil else { return }
    consumeConnectionSetup(); consumeReminder(); consumeSystemRoute()
    guard let destination = AgentUpdates.shared.pending, let context = systemCapture.context,
      destination.generation == context.generation, store.identity?.storageKey == context.account.key,
      sheet == nil, editingRecord == nil, store.selectedRecord == nil, systemCaptureSheet == nil,
      remindedRecord == nil, systemRecording == nil, !reviewVoice, !voiceActive else { return }
    let route = AgentUpdates.shared.consume(destination)
    if destination.kind == .plan { sheet = .plans(route) }
    else if let record = store.records.first(where: {
      AgentDestination(.reply, generation: context.generation, id: $0.id) == destination
    }) { discussRecord(record) }
    else { changePage(0) }
  }
  private func consumeReminder() {
    guard let next = reminders.pendingOpen, store.identity?.storageKey == next.account.key,
      sheet == nil, editingRecord == nil, store.selectedRecord == nil,
      systemCaptureSheet == nil, remindedRecord == nil, systemRecording == nil, !reviewVoice else { return }
    stopVoiceForNavigation(); remindedRecord = next
  }
  private func headerSymbol(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 16, weight: .medium)).foregroundStyle(liveInk)
      .frame(width: 44, height: 44).contentShape(Rectangle())
  }
  // A pushed page keeps every capture type available with a customized dock.
  private var captureMenuPage: some View {
    ScrollView {
      WorkspaceMenuRows {
        Button(language.text(.navCapture), systemImage: "keyboard") { closeMenu { sheet = .capture } }
        Button(language.text(.iosNoteVoice), systemImage: "mic") { closeMenu { openShortcut(.voice) } }
          .accessibilityIdentifier("workspace-menu-voice")
        Button(language.text(.iosNoteMedia), systemImage: "photo.on.rectangle") { closeMenu { sheet = .photos } }
        Button(language.text(.iosNoteVideo), systemImage: "video") { closeMenu { sheet = .video } }
        Button(language.text(.iosNoteFiles), systemImage: "folder") { closeMenu { sheet = .attachment } }
      }.padding(.top, 8)
    }
    .scrollBounceBehavior(.basedOnSize)
    .navigationTitle(language.text(.notesNew)).navigationBarTitleDisplayMode(.inline)
  }
  private var captureDock: some View {
    let shortcuts = CaptureShortcuts.decode(storedShortcuts)
    return HStack(spacing: 4) {
      ForEach(shortcuts) { action in shortcut(action) }
    }
      .padding(.horizontal, 4)
      // Opaque with a shadow: at 86% the record text underneath stayed readable
      // through the dock and the controls lost their figure.
      .background(notesCaptureSurface, in: Capsule())
      .overlay { Capsule().strokeBorder(liveInk.opacity(0.12)).allowsHitTesting(false) }
      .shadow(color: liveInk.opacity(0.14), radius: 14, x: 0, y: 5)
      .sensoryFeedback(.impact(weight: .light), trigger: voiceCapture.recording) { _, recording in recording }
      .task(id: voiceNotice) {
        guard let notice = voiceNotice else { return }
        do { try await Task.sleep(for: .milliseconds(1600)) } catch { return }
        if voiceNotice == notice { voiceNotice = nil }
      }
  }
  private var captureAccessory: some View {
    Group {
      if voiceActive {
        VoiceRecordingModule(capture: voiceCapture, store: store, cancelArmed: voiceCancelArmed,
          holding: voiceHolding, locked: voiceLocked, maximumHeight: voicePanelHeight, progress: voiceGesture,
          finish: finishVoice, cancel: { handleVoice(.cancel) }, allowAuthorizedOfflineTranscription: true)
          .frame(maxWidth: 440).padding(.horizontal, 14)
          .transition(reduceMotion ? .opacity : .offset(y: 8).combined(with: .opacity))
      } else if SystemRecordingCoordinator.shared.isActive || SystemRecordingCoordinator.shared.result?.isSaved == false {
        systemRecordingBanner
      } else if let error = voiceCapture.error {
        VStack(spacing: 4) {
          Text(error).font(.footnote).fixedSize(horizontal: false, vertical: true)
          Button(language.text(.iosRecordings)) { sheet = .voice }.frame(minHeight: 44)
        }.padding(12).frame(width: 280).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
      } else if let voiceNotice {
        Text(voiceNotice).font(.footnote).padding(.horizontal, 16).padding(.vertical, 10)
          .glassEffect(.regular, in: .capsule)
          .accessibilityIdentifier("capture-voice-notice")
      }
    }.animation(reduceMotion ? nil : .smooth(duration: 0.24, extraBounce: 0), value: voiceActive)
  }
  private var systemRecordingBanner: some View {
    SystemRecordingBanner { systemRecording = .init(startsRecording: false) }
  }
  private func shortcut(_ action: CaptureShortcut) -> some View {
    let voice = action == .voice
    let finishing = voice && voiceActive
    let available = voice || !voiceActive
    let tint = voice ? liveVoiceTint : Color.primary
    return Image(systemName: finishing ? "stop.fill" : action.symbol)
      .font(.system(size: 21, weight: .medium))
      .foregroundStyle(tint)
      .opacity(available ? 1 : 0.45)
      .frame(width: captureDockHeight, height: captureDockHeight)
      .background(voice ? liveVoiceTint.opacity(0.10) : .clear, in: Circle())
      .accessibilityHidden(true)
      .overlay {
        DirectVoiceControl(shortcut: action, active: voiceActive, recording: voiceCapture.recording, action: handleVoice,
          cancelArmed: { voiceCancelArmed = $0 }, holding: { voiceHolding = $0 },
          progress: { voiceGesture = $0 }, tap: { openShortcut(action) }, activation: voice ? .hold : nil,
          showsSymbol: false, highlightsOnPress: true, acceptsNewTouches: !voiceActive)
          .accessibilityHidden(voiceActive)
      }
  }
  private func openShortcut(_ action: CaptureShortcut) {
    guard !voiceActive else { return }
    switch action {
    case .write: sheet = .capture
    case .voice: openRecorder()
    case .add: capturePickerOwner = store.identity; showCaptureAttachments = true
    case .video: sheet = .video
    case .conversation: changePage(1)
    case .search: sheet = .search
    }
  }
  private func openRecorder(destination: SystemRecordingDestination = .notes) {
    let recorder = SystemRecordingCoordinator.shared
    if recorder.isActive || recorder.result?.isSaved == false {
      systemRecording = .init(requestedID: recorder.state.id ?? recorder.result?.id, startsRecording: false)
      return
    }
    guard let owner = store.identity else { return }
    let conversation = store.conversationPresentationKey
    let delivery = SystemRecordingDelivery { draft, original, duration, transcript, transcribe in
      guard draft.account.origin == owner.origin, draft.account.userID == owner.userID, store.identity == owner else { return false }
      let capturedAt = ISO8601DateFormatter().string(from: draft.createdAt)
      switch destination {
      case .writing:
        // Only the writer can provide a document-bound recording delivery.
        return false
      case .notes:
        return await store.queueMediaCapture(original, owner: owner, mime: "audio/mp4", id: draft.id,
          createdAt: capturedAt, timezone: draft.timezone, text: transcript?.text ?? "", transcriptProvider: transcript?.provider,
          recordingBytes: draft.finishedBytes, transcribe: transcribe && transcript == nil && store.shouldTranscribeNewVoice, duration: duration)
      case .chat:
        guard store.conversationPresentationKey == conversation else { return false }
        return await store.stageChatMedia(original, mime: "audio/mp4", createdAt: capturedAt,
          timezone: draft.timezone, recordingID: draft.id, recordingBytes: draft.finishedBytes, transcript: transcript,
          transcribe: transcribe && transcript == nil && store.shouldTranscribeNewVoice, duration: duration, keepDraft: true)
      }
    }
    systemRecording = .init(startsRecording: true, destination: destination, delivery: delivery)
  }
  private func handleVoice(_ action: VoicePressIntent.Action) {
    switch action {
    case .start:
      guard !voiceActive else { return }
      voiceNotice = nil; voiceLocked = false
      voiceStartTask = Task { await voiceCapture.start() }
    case .cancel:
      voiceStartTask?.cancel(); voiceCapture.cancel(); voiceCancelArmed = false
      voiceHolding = false; voiceLocked = false; voiceNotice = language.text(.iosLiveRecordingCanceled)
    case .finish: finishVoice()
    case .lock: voiceLocked = true; voiceCancelArmed = false
    case .none, .shortcut: break
    }
  }
  private func finishVoice() {
    // Release can precede microphone permission or engine startup. Cancel the
    // pending start so a microphone never begins after the finger has lifted.
    guard voiceCapture.recording else { stopVoiceForNavigation(); return }
    voiceStartTask?.cancel(); voiceCancelArmed = false; voiceHolding = false; voiceLocked = false
    let finishedID = voiceCapture.selectedID
    voiceCapture.stop()
    guard voiceCapture.selectedID == finishedID, voiceCapture.savedURL != nil else {
      voiceCapture.error = language.text(.iosLiveRecordingFailed)
      return
    }
    reviewVoice = true
  }
  private func stopVoiceForNavigation() {
    chatVoice.interrupt(); store.invalidateChatVoice()
    voiceStartTask?.cancel(); voiceCapture.stop(); voiceCancelArmed = false
    voiceHolding = false; voiceLocked = false; voiceNotice = nil
  }
  private func changePage(_ next: Int) {
    guard tab != next else { return }
    // Both UIKit settlement and menu routes revoke voice synchronously before
    // publishing a page. Mounted hidden composers retain no microphone authority.
    stopVoiceForNavigation()
    store.setChatVoiceActive(next == 1 && discussion == nil && scenePhase == .active)
    store.onboarding.choosePage(next)
  }
  private func discussRecord(_ record: ServiceRecord) {
    guard let owner = store.identity,
      let session = store.cardSession(RecordReplyContext(record: record, owner: owner, sessionID: store.writingSessionID))
    else { return }
    discussion = session
    changePage(1)
  }
  private func scrollActivity(_ active: Bool) {
    controls.editIntent.scrollActivity(active, at: ProcessInfo.processInfo.systemUptime)
  }
}
struct WorkspaceRetryControl: View {
  let title: String
  var symbol = "arrow.clockwise"
  var action: () -> Void

  var body: some View {
    Button(action: action) {
      Label(title, systemImage: symbol).font(.footnote.weight(.medium))
        .frame(minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain).foregroundStyle(.secondary)
  }
}

struct WorkspaceStatus: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      // Only a deliberate action can put a message in the reading surface.
      if let error = store.workspaceActionError, !store.replyErrors.values.contains(error) {
        HStack(spacing: 8) {
          Image(systemName: "exclamationmark.circle").accessibilityHidden(true)
          Text(language.workspaceMessageText(error)).font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
          Button { store.error = nil } label: {
            Image(systemName: "xmark").font(.caption.weight(.semibold)).frame(width: 44, height: 44)
          }.buttonStyle(.plain).accessibilityLabel(language.text(.iosLiveDismissMessage))
        }.foregroundStyle(.secondary).padding(.leading, 12)
      } else if let notice = store.notice,
        !["Saved and synced.", "Saved on this device. Waiting to sync."].contains(notice),
        store.workspaceActionError == nil,
        !notice.hasPrefix("Pending items remain on this device.") {
        Label(language.workspaceMessageText(notice), systemImage: "checkmark.circle").font(.footnote)
          .foregroundStyle(.secondary).padding(.horizontal, 12)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
}
@MainActor private final class RecordPagingTracker { var policy = RecordPagingPolicy() }
// Each mounted page keeps a stable interaction context. Compare only the
// inputs from the parent. Observable state read inside the content (receipts,
// playback, reactions, etc.) can still invalidate that row independently.
private struct WorkspaceRow<Value: Equatable, Content: View>: View, Equatable {
  let value: Value
  let session: UUID
  @ViewBuilder let content: () -> Content
  nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.session == rhs.session && lhs.value == rhs.value
  }
  var body: some View { content() }
}

private struct NoteRowInput: Equatable {
  let item: RecordCardItem
  let owner: WorkspaceIdentity?
  let scopeKey: String
  let active: Bool
  let reply: RecordReplySummary?
  let local: QueuedCapture?
  let pending: Bool
}

struct SyncNoteTarget: Equatable {
  let recordID: String
  let session: UUID
  let request = UUID()
}

private struct SyncNoteLocator: Equatable {
  let target: SyncNoteTarget
  let scopeKey: String
  let visible: Bool
}

private struct SyncNoteHighlight: View {
  let active: Bool
  var body: some View {
    if active {
      RoundedRectangle(cornerRadius: 16, style: .continuous)
        .strokeBorder(liveGreen.opacity(0.54), lineWidth: 1.5)
        .allowsHitTesting(false).accessibilityHidden(true)
        .transition(.opacity)
    }
  }
}

struct LiveRecords: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var isActive = true
  @Binding var syncTarget: SyncNoteTarget?
  @State private var highlightID: String?
  @AccessibilityFocusState private var focusedSyncID: String?
  let headerClearance: CGFloat
  let readingChrome: ReadingChromeState
  let captureDockClearance: CGFloat
  var screenshotSharingEnabled = false
  var onReference: (ServiceRecord) -> Void
  var onDiscuss: ((RecordReplyContext) -> Void)? = nil
  var onOpen: (ServiceRecord) -> Void
  var onEdit: (ServiceRecord) -> Void = { _ in }
  var onFocus: (RecordCardItem) -> Void = { _ in }
  var onShareLocal: (ShareCardDocument) -> Void = { _ in }
  var onScrollActivity: (Bool) -> Void = { _ in }
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var latest = LatestScrollState()
  @State private var systemCapture = SystemCaptureBridge.shared
  @State private var paging = RecordPagingTracker()
  @State private var earlierPageVisible = false
  @State private var returnRecordID: String?
  @State private var replyContext: RecordReplyContext?
  @State private var screenshotRows = NSMapTable<NSString, SwipePriorityView>.strongToWeakObjects()
  @Environment(\.selectRecordTag) private var selectTag
  private var scope: RecordTagScope { store.recordTagScope }
  private var feed: RecordFeedSnapshot { !scope.isActive ? store.recordFeed : scope.snapshot }

  var body: some View {
    let replyIndex = store.recordReplyIndex
    let owner = feed.identity ?? store.identity
    // Apply the same day, kind and tag tests to unsent recordings as to
    // their receipts. The stable ID replaces a stale server row in either list.
    let localNotes = owner == store.identity ? store.localFeedCaptures : []
    let systemNotes = owner != nil &&
      systemCapture.context?.account.key == owner?.storageKey ? systemCapture.pending : []
    let localRecords = localNotes.map(\.localRecord) + systemNotes.compactMap(\.localRecord)
    let localIDs = Set(localRecords.map(\.id))
    let replacements = Set(localNotes.filter { $0.acknowledgedOriginal != nil || $0.hasPendingVoicePlayer || store.canEditPendingRecord($0) }
      .map(\.recordID))
    let rows = scope.isActive
      ? scope.rows(including: localRecords, replacing: replacements)
      : feed.rows(including: localRecords.map(RecordCardItem.init), replacingWithLocal: replacements)
    ScrollViewReader { proxy in
    List {
        Color.clear.frame(height: scope.isActive ? headerClearance + 1 : 1).id("records-start").accessibilityHidden(true)
          .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
        WorkspaceStatus(store: store)
          .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
        if scope.isActive {
          RecordTagScopeHeader(scope: scope)
            .noteCardListRow()
        }
        if !scope.isActive { PendingRecordSection(store: store, highlightID: highlightID) }
        ForEach(rows) { item in
          let pending = item.record.version == 0 && localIDs.contains(item.id)
          let local = pending ? localNotes.first { $0.recordID == item.id } : nil
          WorkspaceRow(value: NoteRowInput(item: item, owner: owner, scopeKey: scope.scopeKey,
            active: isActive, reply: replyIndex[item.id], local: local, pending: pending),
            session: store.writingSessionID) {
            recordRow(item, owner: owner, isLocal: pending, localNotes: localNotes, replySummary: replyIndex[item.id])
          }.equatable()
          .overlay { SyncNoteHighlight(active: highlightID == item.id) }
          .accessibilityFocused($focusedSyncID, equals: item.id)
          .noteCardListRow()
          .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if !pending {
              Button {
                guard let owner, let session = store.cardSession(RecordReplyContext(record: item.record,
                  owner: owner, sessionID: store.writingSessionID)), !session.busy else { return }
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                session.perform(.insight(language.text(.iosInsight)), store: store)
              } label: {
                Label(language.text(.iosInsight), systemImage: "sparkles")
              }.tint(liveGreen).accessibilityIdentifier("record-insight-" + item.id)
            }
          }
        }
        if scope.isActive, rows.isEmpty, !scope.loading, scope.nextCursor == nil {
          Text(language.text(scope.cachedOnly ? .calendarCachedEmpty : .notesEmpty))
            .font(.subheadline).foregroundStyle(.secondary).padding(.vertical, 20)
            .listRowSeparator(.hidden).listRowBackground(Color.clear)
            .accessibilityIdentifier("record-tag-empty")
        }
        if scope.isActive, scope.nextCursor != nil, !scope.cachedOnly {
          Button { Task { await scope.loadMore() } } label: {
            HStack {
              if scope.loading { ProgressView().controlSize(.small) }
              else if scope.error != nil { Image(systemName: "arrow.clockwise") }
              Text(language.text(rows.isEmpty ? .notesKeepSearching : .notesLoadNext))
            }.frame(maxWidth: .infinity, minHeight: 48)
          }.disabled(scope.loading).foregroundStyle(liveGreen)
            .accessibilityIdentifier("record-scope-more")
            .listRowSeparator(.hidden).listRowBackground(Color.clear)
        } else if !scope.isActive, store.hasEarlierRecords {
          VStack(spacing: 8) {
            if store.networkPathOffline && !store.loadingRecords {
              Label(language.text(.iosEarlierNotesOffline), systemImage: "wifi.slash")
                .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("earlier-notes-offline")
            }
            Button { Task { await store.loadMoreRecords() } } label: {
              HStack {
                Spacer()
                if store.loadingRecords { ProgressView() }
                else { Label(language.text(store.recordPageError == nil ? .iosLiveLoadEarlierRecords : .iosLiveRetryEarlierRecords),
                  systemImage: store.recordPageError == nil ? "arrow.down" : "arrow.clockwise") }
                Spacer()
              }.frame(minHeight: 48)
            }.disabled(store.loadingRecords)
          }.onScrollVisibilityChange(threshold: 0.1) { earlierPageVisible = $0 }
          .onChange(of: store.recordPageRecovery) { _, _ in
            guard !store.networkPathOffline, earlierPageVisible, isActive, !scope.isActive, store.recordPageError == nil,
              let cursor = store.nextRecordCursor, let owner = store.connectionOwnerEpoch else { return }
            Task {
              guard earlierPageVisible, isActive, owner == store.connectionOwnerEpoch, cursor == store.nextRecordCursor else { return }
              await store.loadMoreRecords(automatically: true)
            }
          }.listRowSeparator(.hidden).listRowBackground(Color.clear)
        }
    }.listStyle(.plain).environment(\.defaultMinListRowHeight, 0)
      .scrollContentBackground(.hidden)
      .scrollEdgeEffectHidden(true, for: .bottom)
      .contentMargins(.vertical, EdgeInsets(top: scope.isActive ? 0 : headerClearance, leading: 0,
        bottom: captureDockClearance + 8, trailing: 0), for: .scrollContent)
      .onScrollGeometryChange(for: ReadingScrollMetrics.self, of: {
      ReadingScrollMetrics(
        offset: Double($0.contentOffset.y + $0.contentInsets.top),
        topInset: Double($0.contentInsets.top), bottomInset: Double($0.contentInsets.bottom),
        viewportHeight: Double($0.containerSize.height), contentHeight: Double($0.contentSize.height)).clampedAtTop
    }) { old, new in
      if isActive, let travel = readingChrome.recordScroll(from: old, to: new),
        !reduceMotion, travel > 0, travel <= 24 {
        let anchors = screenshotRows.objectEnumerator()
        while let anchor = anchors?.nextObject() as? SwipePriorityView {
          anchor.revealReadingEntrance()
        }
      }
      latest.update(distance: new.offset, viewport: new.viewportHeight - new.topInset - new.bottomInset)
      let scoped = scope.isActive
      let cursor = scoped ? scope.nextCursor : (store.hasEarlierRecords ? store.nextRecordCursor : nil)
      if isActive, (scoped ? (!scope.cachedOnly && scope.error == nil) : !store.networkPathOffline),
        paging.policy.request(cursor: cursor, loading: scoped ? scope.loading : store.loadingRecords,
          offset: new.offset, previousOffset: old.offset, viewport: new.viewportHeight,
          content: new.contentHeight, bottomInset: new.bottomInset) {
        if scoped {
          let key = scope.scopeKey
          Task {
            guard key == scope.scopeKey, cursor == scope.nextCursor else { return }
            await scope.loadMore()
          }
        } else {
          Task { await store.loadMoreRecords(automatically: true) }
        }
      }
    }.onChange(of: store.recordFeed.identity) { _, _ in paging.policy = RecordPagingPolicy(); replyContext = nil }
      .sheet(item: $replyContext) { context in RecordRepliesSheet(store: store, context: context) }
    .onScrollPhaseChange { _, phase in
      let reading = phase == .interacting || phase == .decelerating
      if isActive { readingChrome.setReading(reading) }
      onScrollActivity(reading)
    }.overlay { if !scope.isActive && rows.isEmpty { RecordListPlaceholder(store: store) } }
      .refreshable {
        if scope.isActive { await scope.reload(pulling: true) }
        else { await store.refreshNotes() }
      }.scrollDismissesKeyboard(.interactively)
      .task(id: locator(in: rows)) {
        guard let destination = locator(in: rows) else { return }
        let target = destination.target
        guard target.session == store.writingSessionID, store.identity != nil else { syncTarget = nil; return }
        if !destination.visible, scope.isActive {
          returnRecordID = nil
          scope.clear()
          return
        }
        // The receipt can replace the local original while the sheet
        // dismisses. Wait for the feed snapshot rather than scrolling past it.
        guard destination.visible else {
          try? await Task.sleep(for: .seconds(2))
          if !Task.isCancelled, syncTarget == target { syncTarget = nil }
          return
        }
        await Task.yield()
        guard !Task.isCancelled, syncTarget == target, target.session == store.writingSessionID else { return }
        readingChrome.restoreHeader()
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.28)) {
          proxy.scrollTo(target.recordID, anchor: .center)
        }
        withAnimation(.easeOut(duration: 0.16)) { highlightID = target.recordID }
        try? await Task.sleep(for: .milliseconds(reduceMotion ? 80 : 320))
        guard !Task.isCancelled, syncTarget == target else { return }
        focusedSyncID = target.recordID
        try? await Task.sleep(for: .milliseconds(1200))
        guard !Task.isCancelled, syncTarget == target else { return }
        withAnimation(.easeOut(duration: 0.26)) { highlightID = nil }
        syncTarget = nil
      }
      .onChange(of: isActive) { _, active in
        if !active { highlightID = nil; syncTarget = nil }
      }
      .onChange(of: syncTarget) { _, target in if target == nil { highlightID = nil } }
      .onChange(of: store.reviewedRecordingID) { _, id in
        guard let id else { return }
        store.reviewedRecordingID = nil
        guard isActive, let owner, owner == store.identity else { return }
        syncTarget = SyncNoteTarget(recordID: id, session: store.writingSessionID)
      }
      .onChange(of: scope.scopeKey) { _, next in
        readingChrome.restoreHeader()
        paging.policy = RecordPagingPolicy()
        if syncTarget != nil { return }
        if next.isEmpty, let id = returnRecordID { proxy.scrollTo(id, anchor: .top); returnRecordID = nil }
        else { proxy.scrollTo("records-start", anchor: .top) }
      }
      .overlay(alignment: .bottomTrailing) {
        ReturnToLatestButton(state: latest, symbol: "arrow.up", identifier: "records-latest") {
          if reduceMotion { proxy.scrollTo("records-start", anchor: .top) }
          else { withAnimation(.smooth(duration: 0.32)) { proxy.scrollTo("records-start", anchor: .top) } }
        }.padding(.trailing, 20).padding(.bottom, captureDockClearance + 8)
      }
    }
    .modifier(ScreenshotShareSuggestion(enabled: screenshotSharingEnabled && replyContext == nil,
      session: store.writingSessionID, surface: scope.scopeKey, bottomInset: captureDockClearance + 16,
      records: {
        let inset = readingChrome.headerCollapsed ? 0 : headerClearance
        return rows.compactMap { item in
          screenshotRows.object(forKey: item.id as NSString)?
            .isVisibleForScreenshot(recordID: item.id, topInset: inset, bottomInset: captureDockClearance) == true
            ? item.record : nil
        }
      },
      share: onShareLocal))
  }
  private func locator(in rows: [RecordCardItem]) -> SyncNoteLocator? {
    guard isActive, let target = syncTarget else { return nil }
    let present = rows.contains { $0.id == target.recordID } || (!scope.isActive && store.pending.contains {
      $0.recordID == target.recordID && !$0.presentsInRecordFeed && !$0.hasPendingVoicePlayer
    })
    return SyncNoteLocator(target: target, scopeKey: scope.scopeKey, visible: present)
  }
  private func recordRow(_ item: RecordCardItem, owner: WorkspaceIdentity?, isLocal: Bool,
    localNotes: [QueuedCapture], replySummary: RecordReplySummary?) -> some View {
    let recording = isLocal ? localNotes.first { $0.recordID == item.id && $0.hasPendingVoicePlayer } : nil
    let hasSyncedOriginal = isLocal && localNotes.contains {
      $0.acknowledgedOriginal?.id == item.id && $0.recordOriginals.isEmpty
    }
    let row = LiveRecordRow(
      item: item, client: !isLocal || hasSyncedOriginal ? store.client : nil, identity: owner, isActive: isActive,
      onReference: { onReference(item.record) }, onOpen: { onOpen(item.record) },
      onEdit: { onEdit(item.record) }, onFocus: { onFocus(item) },
      replyState: store.recordFeedbackIndicator(item.id, local: isLocal ? localNotes.first { $0.localRecord.id == item.id } : nil),
      replySummary: replySummary,
      replyUnread: replySummary?.hasUnread(lastReadMessageID: store.recordReplyReadIDs[item.id]) == true,
      onReplies: isLocal ? nil : {
        guard let owner, owner == store.state?.identity else { return }
        let context = RecordReplyContext(record: item.record, owner: owner, sessionID: store.writingSessionID)
        if let onDiscuss { onDiscuss(context) }
        else { replyContext = context }
      },
      onRetryTranscription: { [session = store.writingSessionID] request in
        guard session == store.writingSessionID, store.identity == owner else { return false }
        return await store.transcribeSavedVoice(item.record, requestID: request)
      },
      // Only the audio control renders recovery state. Other cells should
      // not observe the entire record collection for transcription changes.
      transcriptionState: item.record.hasOriginalAudio ? store.voiceTextState(for: item.record) : .idle,
      voiceAccess: item.record.hasOriginalAudio ? store.voiceCardAccess(for: item.record) : .unavailable,
      localActions: isLocal ? localActions(for: item, native: localNotes) : nil,
      audioStore: item.record.hasOriginalAudio ? store : nil, pendingRecording: recording,
      deletionStore: isLocal ? nil : store,
      onRecordAnchor: { screenshotRows.setObject($0, forKey: item.id as NSString) })
    return row
      .onDisappear { screenshotRows.removeObject(forKey: item.id as NSString) }
      // ForEach already supplies the stable record ID. An additional
      // row ID forces List to discover IDs through the row content.
      .task(id: !isLocal && isActive && !scope.isActive) {
        if !isLocal { await store.prefetchRecords(near: item.id, isActive: isActive && !scope.isActive) }
      }
      .environment(\.selectRecordTag, { tag in
        if !scope.isActive { returnRecordID = item.id }
        selectTag(tag)
      })
  }
  private func localActions(for item: RecordCardItem, native: [QueuedCapture]) -> LocalRecordActions? {
    guard let id = UUID(uuidString: item.id) else { return nil }
    let document = ShareCardDocument.record(item.record)
    let share: (() -> Void)? = document.hasContent ? { onShareLocal(document) } : nil
    if let capture = native.first(where: { $0.recordID == item.id }) {
      let id = capture.id
      if capture.conflictedTextRevision != nil, store.canEditPendingRecord(capture) {
        let edit = { onEdit(item.record) }
        return LocalRecordActions(status: language.text(capture.originalUnavailable == true ? .iosReviewLocalDraft : .iosReviewTwoVersions),
          share: share, edit: edit, review: edit)
      }
      let retry: (() -> Void)? = store.canRetryCapture(capture)
        ? { Task { await store.retryCapture(id) } } : nil
      let epoch = store.connectionOwnerEpoch
      let quote: (() -> Void)? = store.localQuote(for: capture).map { source in
        { store.selectLocalQuote(source, epoch: epoch) }
      }
      return LocalRecordActions(status: store.pendingStatus(capture, language), share: share, retry: retry,
        edit: store.canEditPendingRecord(capture) ? { onEdit(item.record) } : nil,
        original: capture.acknowledgedOriginal.map { original in { onOpen(original) } }, quote: quote)
    }
    let failed = systemCapture.failedID == id || systemCapture.damagedOriginals.contains(id)
    let status = systemCapture.deliveringID == id ? language.text(.iosSyncing) :
      failed ? language.text(.iosLiveSavedNeedsAttention) : language.text(.iosLiveSavedWaitingSync)
    return LocalRecordActions(status: status, share: share,
      retry: failed ? { systemCapture.retryPending(immediately: true) } : nil)
  }
}

private extension WorkspaceStore {
  func pendingStatus(_ capture: QueuedCapture, _ language: InterfaceLanguage) -> String {
    if capture.isHeldVoiceDraft { return language.text(.iosOutboxHeld) }
    if capture.blockedBySize { return language.text(.iosOutboxSizeLimit) }
    if capture.waitingForLocalRecording { return language.text(.iosOutboxWaitingForFile) }
    return switch captureWaitReason(capture) {
    case .connection:
      if capture.syncBlocked != true, let media = capture.localMedia, media.kind == "audio", media.owner == identity {
        language.text(media.transcribeOnSend == true && media.transcript == nil && canQueueVoiceTranscription
          ? .iosOutboxSpeechConnection : .iosOutboxVoiceConnection)
      } else {
        language.text(.iosOutboxConnection)
      }
    case .dataRestricted: language.text(.iosOutboxDataRestricted)
    case .unverifiedConnection: language.text(.iosOutboxSecure)
    case .service: language.text(.iosOutboxService)
    case .rateLimited: capture.retryDeadline.map { language.retryMessage(at: $0) } ?? language.text(.iosOutboxRateLimited)
    case .earlierCapture: language.text(.iosOutboxEarlier)
    case .unconfirmed: language.text(.iosOutboxUnconfirmed)
    case nil: localizedDeliveryStatus(deliveryStatus(capture.id), language)
    }
  }
}

func localizedDeliveryStatus(_ raw: String, _ language: InterfaceLanguage) -> String {
  switch raw {
  case "Saving on this device…": return language.text(.captureSaving)
  case "Uploading…": return language.text(.iosLiveUploading)
  case "Transcribing…": return language.text(.watchProgress)
  case "Sending…": return language.text(.iosRecSending)
  case "Syncing…": return language.text(.iosSyncing)
  case "Saved here · waiting to send": return language.text(.iosLiveSavedWaitingSend)
  case "Saved here · waiting to sync": return language.text(.iosLiveSavedWaitingSync)
  case "Saved here · needs attention": return language.text(.iosLiveSavedNeedsAttention)
  default: return raw
  }
}

struct RecordShareRequest: Identifiable {
  let document: ShareCardDocument
  let owner: WorkspaceIdentity
  let session: UUID
  var id: UUID { document.id }

  @MainActor func isCurrent(in store: WorkspaceStore) -> Bool {
    store.identity == owner && store.writingSessionID == session
  }
}

/// The system owns the screenshot and its editor. Use the notification only
/// to offer a fresh share card for the notes visible when it was taken.
struct ScreenshotShareSuggestion: ViewModifier {
  let enabled: Bool
  let session: UUID?
  let surface: String
  let bottomInset: CGFloat
  let records: () -> [ServiceRecord]
  let share: (ShareCardDocument) -> Void
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.timeZone) private var timeZone
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.interfaceLanguage) private var language
  @State private var suggestion: Suggestion?
  @State private var choosing = false

  private struct Suggestion: Identifiable {
    let id = UUID()
    let session: UUID?
    let surface: String
    let records: [ServiceRecord]
  }

  func body(content: Content) -> some View {
    content.overlay(alignment: .bottomTrailing) {
      if let suggestion, isCurrent(suggestion) {
        HStack(spacing: 0) {
          Button {
            if suggestion.records.count == 1, let record = suggestion.records.first {
              open(record, from: suggestion)
            } else { choosing = true }
          } label: {
            Label(language.text(suggestion.records.count == 1 ? .iosCardShare : .iosLiveShareNote),
              systemImage: "square.and.arrow.up")
              .font(.subheadline.weight(.semibold))
              .padding(.horizontal, 12).frame(minHeight: 44)
          }.accessibilityIdentifier("screenshot-share-suggestion")
            .confirmationDialog(language.text(.iosLiveChooseNote), isPresented: $choosing, titleVisibility: .visible) {
              ForEach(suggestion.records) { record in
                Button(choiceLabel(record, among: suggestion.records)) { open(record, from: suggestion) }
              }
              Button(language.text(.iosCancel), role: .cancel) {}
            }
          Button(language.text(.iosLiveDismissShareSuggestion), systemImage: "xmark") { clear() }
            .labelStyle(.iconOnly).frame(width: 44, height: 44)
        }.buttonStyle(.plain).foregroundStyle(.primary)
          .background(.regularMaterial, in: Capsule())
          .overlay { Capsule().strokeBorder(.primary.opacity(0.12)) }
          .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
          .padding(.horizontal, 16).padding(.bottom, bottomInset)
      }
    }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.userDidTakeScreenshotNotification)) { _ in
      guard enabled, !choosing, scenePhase != .background else { return }
      let candidates = records().filter { ShareCardDocument.record($0).hasContent }
      if !candidates.isEmpty {
        suggestion = Suggestion(session: session, surface: surface, records: candidates)
      }
    }
    .task(id: scenePhase == .active && !voiceOver && !choosing ? suggestion?.id : nil) {
      guard scenePhase == .active, !voiceOver, !choosing, let id = suggestion?.id else { return }
      do { try await Task.sleep(for: .seconds(10)) } catch { return }
      if suggestion?.id == id { clear() }
    }
    .onChange(of: scenePhase) { _, next in if next == .background { clear() } }
    .onChange(of: enabled) { _, next in if !next { clear() } }
    .onChange(of: session) { _, _ in clear() }
    .onChange(of: surface) { _, _ in clear() }
  }

  private func isCurrent(_ offer: Suggestion) -> Bool {
    enabled && offer.session == session && offer.surface == surface
  }

  private func open(_ record: ServiceRecord, from offer: Suggestion) {
    guard isCurrent(offer), suggestion?.id == offer.id else { return }
    clear()
    share(.record(record))
  }

  private func clear() { suggestion = nil; choosing = false }

  private func choiceLabel(_ record: ServiceRecord, among records: [ServiceRecord]) -> String {
    let caption = choiceExcerpt(record)
    guard records.contains(where: { $0.id != record.id && choiceExcerpt($0) == caption }),
      let date = RecordTimestamp.date(record.capturedAt) else { return caption }
    let clock = DateFormatter()
    clock.timeZone = timeZone
    clock.dateStyle = .short
    clock.timeStyle = .medium
    return caption + " · " + clock.string(from: date)
  }

  private func choiceExcerpt(_ record: ServiceRecord) -> String {
    let line = record.text.split(whereSeparator: \.isNewline)
      .map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
    if let line { return String(line.prefix(54)) + (line.count > 54 ? "…" : "") }
    return RecordTimestamp.date(record.capturedAt).map { language.text(.trashKindPhotos) + " · " + RecordTimestamp.cardLabel($0, timeZone: timeZone) }
      ?? language.text(.trashKindPhotos)
  }
}

private struct PendingRecordSection: View {
  @Bindable var store: WorkspaceStore
  let highlightID: String?
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.timeZone) private var timeZone
  var body: some View {
    let recordings = store.pending.filter { !$0.presentsInRecordFeed && !$0.hasPendingVoicePlayer }
    if !recordings.isEmpty {
      Section {
        ForEach(recordings) { capture in
          VStack(alignment: .leading, spacing: 8) {
            if let date = RecordTimestamp.date(capture.createdAt) {
              Text(RecordTimestamp.noteLabel(date, timeZone: timeZone))
                .monospacedDigit().font(.caption).foregroundStyle(.secondary)
                .accessibilityIdentifier("record-timestamp-" + capture.id.uuidString.lowercased())
            }
            if !capture.localRecord.text.isEmpty {
              Text(capture.localRecord.text).font(.body).foregroundStyle(liveInk).textSelection(.enabled)
            }
            if capture.kind == "video", let media = capture.localMedia {
              PendingVideoPlayer(store: store, media: media)
            } else if capture.text.isEmpty {
              Label(capture.localMedia?.filename ?? "Attachment", systemImage: "doc")
                .font(.body).foregroundStyle(liveInk)
            }
            if let label = capture.captureContext?.savedLocationLabel { RecordPlaceLabel(label: label) }
            PendingMediaStatus(store: store, capture: capture)
          }.padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("pending-record-" + capture.id.uuidString.lowercased())
            .noteCardSurface()
            .overlay { SyncNoteHighlight(active: highlightID == capture.recordID) }
            .id(capture.recordID)
            .noteCardListRow()
        }
      } header: { Text(language.text(.notesOnThisDevice)).font(.caption).textCase(nil) }
    }
  }
}
struct VoiceDraftAction: View {
  let store: WorkspaceStore
  let capture: QueuedCapture
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    let epoch = store.writingSessionID
    let hold = !capture.isHeldVoiceDraft
    Button {
      Task { @MainActor in
        let saved = await store.setVoiceHold(hold, capture: capture, sessionID: epoch)
        if !saved, store.writingSessionID == epoch {
          store.error = hold ? "Couldn’t pause sync. Check the recording’s latest status." :
            "Sync couldn’t resume. Your draft is still here."
        }
      }
    } label: {
      Label(language.text(hold ? .iosOutboxKeepDraft : .iosOutboxResumeDraft),
        systemImage: hold ? "pause.circle" : "arrow.up.circle")
    }
    .accessibilityIdentifier(hold ? "pending-keep-draft" : "pending-resume-sync")
    .disabled(!store.canChangeVoiceHold(capture))
  }
}

struct PendingMediaStatus: View {
  let store: WorkspaceStore
  let capture: QueuedCapture
  var audioReadAttempt: UInt = 0
  var measuredDuration: Double? = nil
  var addCaption: (() -> Void)? = nil
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var expanded = false
  @State private var original: URL?
  @State private var unavailable = false
  @Environment(\.timeZone) private var timeZone
  @Environment(\.colorSchemeContrast) private var contrast

  // Rotor users can reach Retry directly. Give it the same recording context
  // as the disclosure without speaking the private caption or a file name.
  private var recordingContext: String {
    guard let media = capture.localMedia, media.kind == "audio", media.owner == store.identity else { return "" }
    let locale = Locale(identifier: language.rawValue)
    var parts: [String] = []
    if let date = RecordTimestamp.date(capture.createdAt) {
      let format = Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale, timeZone: timeZone)
      parts.append(date.formatted(format))
    }
    if let duration = measuredDuration ?? media.durationSeconds, duration.isFinite, duration > 0, duration <= 86_400 {
      parts.append(Duration.seconds(max(1, duration.rounded())).formatted(
        .units(allowed: [.hours, .minutes, .seconds], width: .wide).locale(locale)))
    }
    return parts.joined(separator: ", ")
  }

  private var symbol: String {
    if capture.isHeldVoiceDraft { return "pause.circle" }
    if capture.syncBlocked == true { return "exclamationmark.circle" }
    switch store.captureWaitReason(capture) {
    case .connection: return "wifi.slash"
    case .dataRestricted: return "antenna.radiowaves.left.and.right.slash"
    case .unverifiedConnection: return "lock.trianglebadge.exclamationmark"
    case .service, .unconfirmed: return "icloud.slash"
    case .rateLimited, .earlierCapture: return "clock"
    case nil: return store.lastCaptureAttempt[capture.id] == nil ? "clock" : "arrow.up.circle"
    }
  }

  var body: some View {
    let status = store.pendingStatus(capture, language)
    let context = recordingContext
    let ink = contrast == .increased ? liveInk : liveReadingAnnotation
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
      : AnyLayout(HStackLayout(spacing: 8))
    VStack(alignment: .leading, spacing: 2) {
      layout {
        Button {
          // List centers the entire audio row during an animated height
          // change. Keep playback anchored and animate the disclosure only.
          expanded.toggle()
        } label: {
          HStack(spacing: 7) {
            Image(systemName: symbol).frame(minWidth: 16)
              .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
              .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: symbol)
            Text(status).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            Image(systemName: "chevron.right").font(.caption2.weight(.semibold))
              .rotationEffect(.degrees(expanded ? 90 : 0))
              .animation(reduceMotion ? nil : .easeInOut(duration: 0.16), value: expanded)
          }.font(.caption).foregroundStyle(ink)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(status + ", " + language.text(.iosSyncDetails))
        .accessibilityValue([language.text(expanded ? .iosExpanded : .iosCollapsed), context]
          .filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityIdentifier("capture-delivery-status")
        if capture.isHeldVoiceDraft {
          VoiceDraftAction(store: store, capture: capture)
            .labelStyle(.titleOnly).buttonStyle(.plain).font(.footnote.weight(.medium))
            .fixedSize(horizontal: false, vertical: true)
            .frame(minWidth: 44, minHeight: 44).foregroundStyle(liveGreen)
        } else if store.canRetryCapture(capture) {
          Button { Task { await store.retryCapture(capture.id) } } label: {
            Text(language.text(.iosCardRetry)).font(.footnote.weight(.medium))
              .fixedSize().frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain).foregroundStyle(liveGreen)
            .accessibilityLabel(language.text(capture.kind == "audio" ? .iosOutboxRetryVoice : .iosCardRetrySync))
            .accessibilityValue(context)
            .accessibilityIdentifier("pending-capture-retry")
        } else if let addCaption {
          Button(action: addCaption) {
            Text(language.text(.iosVoiceAddCaption)).font(.footnote.weight(.medium))
              .fixedSize(horizontal: false, vertical: true)
              .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain).foregroundStyle(liveGreen)
            .accessibilityIdentifier("pending-add-caption")
        }
      }
      if capture.syncBlocked == true, !capture.isHeldVoiceDraft, !capture.blockedBySize, !capture.waitingForLocalRecording,
        let failure = store.deliveryFailures[capture.id] {
        Text(language.workspaceMessageText(failure)).font(.caption).foregroundStyle(.secondary).padding(.bottom, 8)
      }
      if expanded {
        details.transition(reduceMotion ? .identity :
          .asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.14)), removal: .identity))
      }
    }
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: 6) {
      if capture.isHeldVoiceDraft {
        Text(language.text(.iosOutboxHeldDetail))
      } else if capture.blockedBySize {
        Text(language.text(.iosOutboxSizeLimitDetail))
      } else if store.captureWaitReason(capture) == .unverifiedConnection {
        Text(language.text(.iosOutboxSecureDetail))
      } else if capture.syncBlocked != true { Text(language.text(.iosOutboxResume)) }
      if let attempt = store.lastCaptureAttempt[capture.id] {
        Text(language.text(.iosOutboxLastAttempt).replacingOccurrences(of: "{time}",
          with: attempt.formatted(date: .omitted, time: .standard))).monospacedDigit()
      }
      if let media = capture.localMedia, media.kind == "audio", media.owner == store.identity {
        if media.transcript == nil, !capture.isHeldVoiceDraft {
          Text(language.text(media.transcribeOnSend == true ? .iosOutboxTranscribe : .iosOutboxOriginal))
            .accessibilityIdentifier("pending-transcription-intent")
        }
        if store.canChangeVoiceHold(capture) || capture.isHeldVoiceDraft {
          if store.lastCaptureAttempt[capture.id] != nil {
            Text(language.text(.iosOutboxFileInFlight))
          }
          if !capture.isHeldVoiceDraft {
            VoiceDraftAction(store: store, capture: capture)
              .buttonStyle(.borderless).foregroundStyle(liveGreen).frame(minHeight: 44)
          }
        }
        if let original {
          ShareLink(item: original) {
            Label(language.text(.iosRecShare), systemImage: "square.and.arrow.up")
              .font(.footnote).foregroundStyle(liveGreen).frame(minHeight: 44)
          }.buttonStyle(.borderless).accessibilityIdentifier("pending-share-original")
        } else if unavailable && !capture.hasPendingVoicePlayer {
          Text(language.text(.iosOutboxUnavailable))
        }
      }
    }.font(.footnote).foregroundStyle(contrast == .increased ? liveInk : liveReadingAnnotation)
      .fixedSize(horizontal: false, vertical: true).padding(.bottom, 8)
      .task(id: PendingAudioReadKey(session: store.connectionOwnerEpoch, media: capture.localMedia?.id, attempt: audioReadAttempt)) {
        original = nil; unavailable = false
        guard capture.kind == "audio", capture.localMedia != nil else { return }
        do { original = try await store.pendingAudioURL(capture.id) }
        catch is CancellationError { return }
        catch { if !Task.isCancelled { unavailable = true } }
      }
  }
}

struct PendingVideoPlayer: View {
  let store: WorkspaceStore
  let media: ChatMediaDraft
  @Environment(\.scenePhase) private var phase
  @Environment(\.interfaceLanguage) private var language
  @State private var file: URL?
  @State private var player: AVPlayer?
  @State private var presenting = false
  @State private var unavailable = false
  var body: some View {
    Group {
      if store.identity == media.owner {
        Button {
          guard let file else { return }
          player = AVPlayer(url: file); presenting = true
        } label: {
          Label(language.text(.iosLivePlaySavedVideo), systemImage: "play.rectangle")
            .frame(minHeight: 44).frame(maxWidth: .infinity, alignment: .leading)
        }.disabled(file == nil).accessibilityIdentifier("pending-video-play")
        if unavailable { Text(language.text(.iosLiveVideoUnavailable)).font(.caption).foregroundStyle(.secondary) }
      }
    }.task(id: media.id) {
      do {
        let resolved = try await store.chatMediaURL(media)
        guard !Task.isCancelled, store.identity == media.owner else { return }
        guard FileManager.default.fileExists(atPath: resolved.path) else { unavailable = true; return }
        file = resolved
      } catch { if store.identity == media.owner { unavailable = true } }
    }.sheet(isPresented: $presenting, onDismiss: { player?.pause(); player = nil }) {
      NavigationStack {
        if store.identity == media.owner, let player {
          VideoPlayer(player: player).navigationTitle(language.text(.iosLiveSavedVideo)).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(language.text(.iosDone)) { presenting = false } } }
        }
      }
    }.onChange(of: store.identity) { _, owner in
      if owner != media.owner { player?.pause(); player = nil; file = nil; presenting = false }
    }.onChange(of: phase) { _, next in if next != .active { player?.pause() } }
      .onDisappear { player?.pause(); player = nil }
  }
}
private struct RecordListPlaceholder: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  var body: some View {
      if store.recordFeed.isEmpty && store.pending.isEmpty {
        if !store.hasLoadedRecordPage, store.workspaceRefreshIssue != nil {
          WorkspaceRetryControl(title: language.text(.iosLiveReloadNotes), symbol: "icloud.slash") { Task { await store.refresh() } }
        } else if !store.hasLoadedRecordPage {
          ProgressView().accessibilityLabel(language.text(.iosLiveOpeningNotes))
        } else {
          WorkspaceStateView(kind: .empty, title: language.text(.iosNotesEmpty),
            message: language.text(.iosNotesStart))
        }
      }
  }
}

struct SourcePresentation: Identifiable {
  let reference: SourceReference
  let originID: String
  var noteEditEpoch: UUID? = nil
  var id: String { originID }
}
@MainActor private final class ConversationScrollTracker {
  var policy = ChatFollowPolicy()
  var interactionRevision = 0
  var active = false
  var settlement: Task<Void, Never>?
  var viewport: ConversationScrollMetrics?
}
private struct ConversationListInput: Equatable {
  let conversation: String
  let rows: [ChatTimelineRow]
  let timeGroups: [String: Date]
  let selection: Set<String>
  let selecting: Bool
  let foregroundContent: Bool
}

private struct ChatRowInput: Equatable {
  let row: ChatTimelineRow
  let date: Date?
  let owner: WorkspaceIdentity?
  let conversation: String
  let selecting: Bool
  let selected: Bool
  let animating: Bool
}

struct LiveConversation: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  @Bindable var setupAssistant: SetupAssistantModel
  var isActive = true
  var latestRequest = 0
  var onCapture: (OnboardingCaptureAction) -> Void = { _ in }
  @State private var tracker = ConversationScrollTracker()
  @State private var source: SourcePresentation?
  @State private var latest = LatestScrollState()
  @State private var quotedExcerpt: ChatReplyText?
  @State private var reacting: ServiceMessage?
  @State private var voiceMove: WorkspaceStore.VoiceDraftMove?
  @State private var reviewingVoiceDrafts = false
  private var selecting: Bool { store.selectingMessages }
  @State private var selectedMessages: Set<String> = []
  @State private var sharingMessages: ShareCardDocument?
  @Environment(\.calendar) private var calendar
  @Environment(\.timeZone) private var timeZone
  @State private var following = true
  @State private var nativeScroll = ConversationScrollControl()
  @State private var presentationOwner: String?
  @State private var preparedOwner: String?
  @State private var groupCache = ChatTimeGroupCache()
  @Namespace private var sourceZoom
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  private var rows: [ChatTimelineRow] { store.conversationTimelineRows }
  var body: some View {
    // Read presentation state in this view's body, before the deferred reader
    // and inset builders, so native scroll callbacks invalidate its shelf.
    let followsLatest = following
    let showsLatest = latest.visible && !followsLatest
    return VStack(spacing:0) {
      Group {
      if preparedOwner == store.identity?.storageKey, preparedOwner != nil {
        ScrollViewReader { proxy in conversationContent(proxy, showsLatest: showsLatest) }
      } else {
        WorkspaceStateView(kind: .loading, title: language.text(.iosChatOpening))
      }
      }
    }.task(id:isActive) {
      guard isActive else{return}
      while !Task.isCancelled {
        store.updateConversationPresence();await store.refreshConversationAgents()
        do {try await Task.sleep(for:.seconds(8))} catch {return}
      }
    }.task(id: store.identity?.storageKey) {
      let owner = store.identity?.storageKey
      bindConversationPresentation(to: owner)
      await Task.yield()
      if await store.prepareOpeningConversation(), !Task.isCancelled, store.identity?.storageKey == owner { preparedOwner = owner }
    }.task(id: isActive ? store.onboardingOriginalRequestKey : nil) {
      if isActive { await store.loadFirstOnboardingOriginal() }
    }.onChange(of: store.identity) { _, _ in bindConversationPresentation(to: store.identity?.storageKey) }
  }
  private func bindConversationPresentation(to owner: String?) {
    guard presentationOwner != owner else { return }
    presentationOwner = owner
    tracker.active = false
    cancelSettlement(); nativeScroll.disconnect()
    store.selectingMessages = false; selectedMessages = []; reacting = nil; sharingMessages = nil
    source = nil; quotedExcerpt = nil; preparedOwner = nil; following = true
    tracker = ConversationScrollTracker(); latest = LatestScrollState(); groupCache = ChatTimeGroupCache()
  }
  @ViewBuilder private func conversationRow(_ row: ChatTimelineRow, timeGroup: Date?, replyOwner: WorkspaceIdentity?, proxy: ScrollViewProxy) -> some View {
    let onQuote: (() -> Void)? = row.message.flatMap { message in
      guard message.canPrepareReply, let owner = replyOwner else { return nil }
      let messageID = message.id
      return {
        guard tracker.active else { return }
        store.prepareReply(messageID: messageID, owner: owner)
      }
    }
    VStack(spacing: 6) {
    if let date = timeGroup {
      Text(date, format: .dateTime.year().month().day().hour().minute())
        .font(.caption2).foregroundStyle(.secondary).frame(maxWidth: .infinity)
        .padding(.vertical, 6).accessibilityIdentifier("chat-time-group-" + row.id)
    }
    ChatSelectableRow(selecting: selecting && row.message != nil, selected: selectedMessages.contains(row.message?.id ?? ""), summary: selecting ? (row.fromUser ? "You. " : row.message.map { store.messageAuthor($0) + ". " } ?? "Agent. ") + String((row.message.map(ChatMessageShare.text) ?? "Message").prefix(200)) : "", toggle: {
      guard let message = row.message else { return }
      if !selectedMessages.insert(message.id).inserted { selectedMessages.remove(message.id) }
    }) {
    // The pager owns hit testing. Keep the row gesture mounted across tabs;
    // tracker.active still gates the reply callback after a page change.
    ChatTimestampReveal(timestamp: row.timestamp, active: !selecting,
      context: (presentationOwner ?? "") + "|" + (row.message?.id ?? row.id), onReply: onQuote) {
    Group {
    if !row.fromUser {
      LiveAssistantBubble(store: store, isActive: isActive, message: row.message, partialText: row.partialText, failure: row.failure,
        runID: String(row.id.dropFirst(row.id.hasPrefix("run:") ? 4 : 0)),
        onSource: { reference in
          beforeOriginalPresentation()
          source = SourcePresentation(reference: reference,
            originID: "message:" + (row.message?.id ?? row.id) + ":" + reference.contextKey,
            noteEditEpoch: store.connectionOwnerEpoch)
        }, onQuote: onQuote, onSelect: { beginSelection(row.message) }, onReact: { beforeOriginalPresentation(); reacting = row.message })
    } else {
    switch row.content {
    case .message(let message):
    LiveMessageBubble(store: store, message: message, sourceZoom: sourceZoom,
      onSource: { reference in
        beforeOriginalPresentation()
        source = SourcePresentation(reference: reference,
          originID: "message:" + message.id + ":" + reference.contextKey, noteEditEpoch: store.connectionOwnerEpoch)
      }, onQuote: onQuote, onOpenQuote: { openQuote($0, proxy: proxy) },
      onShowReply: { id in
        guard store.messages.contains(where: { $0.id == id }) else { return }
        tracker.policy.pause()
        following = false
        proxy.scrollTo(store.chatRowID(id), anchor: .center)
      },
      onSelect: { beginSelection(message) }, onReact: { beforeOriginalPresentation(); reacting = message })
    case .pending(let message):
    pendingRow(message, proxy: proxy)
    case .replying: EmptyView()
    }
    }
    }
    }
    }
    }
  }
  @ViewBuilder private func pendingRow(_ message: QueuedMessage, proxy: ScrollViewProxy) -> some View {
    ChatMessageSurface(fromUser: true, indicator: {
      PendingChatStatus(store: store, message: message)
    }) {
      ChatSentText(text: message.displayText, onOpenQuote: { openQuote($0, proxy: proxy) })
      ForEach(message.attachments ?? []) { media in
        HStack(spacing: 10) {
          if media.kind == "image" { ChatLocalImage(store: store, media: media).frame(width: 92) }
          else if media.kind == "audio" { LocalVoicePlayer(store: store, media: media) }
          else { Label(media.kind == "audio" ? language.text(.iosAttVoiceMessage) : media.filename, systemImage: media.kind == "audio" ? "waveform" : "doc") }
          if media.source != nil {
            Image(systemName: "checkmark.circle").foregroundStyle(.secondary)
          }
        }.padding(10).background(liveSurface, in: RoundedRectangle(cornerRadius: 14))
      }
      ForEach(message.sources) { ref in
        pendingSourceButton(ref, message: message)
      }
      if store.canKeepVoiceMessage(message) {
        Button {
          let key = store.conversationPresentationKey, owner = store.identity
          Task {
            let result = await store.keepVoiceMessage(message.id)
            guard key == store.conversationPresentationKey, owner == store.identity else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { voiceMove = result }
          }
        } label: {
          Label(language.text(.iosVoiceMoveDraft), systemImage: "tray.and.arrow.down")
            .font(.footnote.weight(.medium)).frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(TormiePressStyle()).foregroundStyle(liveGreen)
          .accessibilityHint(language.text(.iosVoiceMoveHint))
          .accessibilityIdentifier("voice-to-drafts-" + message.id.uuidString.lowercased())
      }
    }
  }
  @ViewBuilder private var voiceMoveReceipt: some View {
    if let voiceMove {
      HStack(spacing: 8) {
        switch voiceMove {
        case let .saved(id):
          if store.conversationUnsentMessageDrafts.contains(where: { $0.id == id }) {
            Button {
              self.voiceMove = nil
              reviewingVoiceDrafts = true
            } label: {
              Label(language.text(.iosVoiceMovedDraft), systemImage: "tray")
                .frame(minHeight: 44)
            }.buttonStyle(TormiePressStyle()).foregroundStyle(liveGreen)
              .accessibilityIdentifier("open-unsent-voice")
          }
        case .failed: Text(language.text(.iosVoiceMoveFailed))
        case .tooLate: Text(language.text(.iosVoiceMoveLate))
        }
        Button { self.voiceMove = nil } label: {
          Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(language.text(.settingsClose))
      }.font(.footnote.weight(.medium)).multilineTextAlignment(.leading)
        .padding(.leading, 14).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
        .padding(.horizontal, 12).transition(.opacity)
    }
  }
  private func pendingSourceButton(_ ref: SourceReference, message: QueuedMessage) -> some View {
    let originID = "pending:" + message.id.uuidString + ":" + ref.contextKey
    let resolved = store.confirmedReference(ref) ?? ref
    let title = resolved.localOperation == nil ? language.text(.iosLiveOpenPendingSource)
      .replacingOccurrences(of: "{version}", with: String(resolved.version)) : language.text(.iosReferenceLocalWaiting)
    let available = store.canQueueQuote(ref)
    let label = available ? title + " " + ref.quote : language.text(.iosSearchNoteUnavailable)
    return Button {
      beforeOriginalPresentation()
      source = SourcePresentation(reference: resolved, originID: originID)
    } label: {
      ReferencePreviewContent(store: store, reference: resolved)
        .padding(12).background(liveSurface, in: RoundedRectangle(cornerRadius: 13))
    }
    .buttonStyle(TormiePressStyle())
    .matchedTransitionSource(id: originID, in: sourceZoom)
    .disabled(!available)
    .accessibilityLabel(label)
  }
  private func conversationList(_ proxy: ScrollViewProxy, displayRows: [ChatTimelineRow], replyOwner: WorkspaceIdentity?, timeGroups: [String: Date]) -> some View {
    let tools = ChatTimeline.toolActivity(rows: displayRows, runs: store.conversationToolRuns)
    return List {
      Group {
        WorkspaceStatus(store: store)
        if store.nextMessageCursor != nil {
          Button(language.text(store.conversationHistoryIssue == nil ? .iosLiveLoadOlderMessages : .iosLiveRetryOlderMessages),
            systemImage: store.conversationHistoryIssue == nil ? "arrow.up" : "arrow.clockwise") {
            let anchor = store.messages.first?.id
            let owner = store.identity
            let interaction = tracker.interactionRevision
            tracker.policy.pause()
            following = false
            Task {
              await store.loadOlderMessages()
              guard tracker.active, tracker.interactionRevision == interaction,
                store.identity == owner, let anchor,
                store.messages.first?.id != anchor,
                store.messages.contains(where: { $0.id == anchor }) else { return }
              proxy.scrollTo(store.chatRowID(anchor), anchor: .top)
            }
          }.frame(maxWidth: .infinity, minHeight: 44).disabled(store.loadingMessages)
        }
        ForEach(ChatListCell.cells(displayRows, tools: tools)) { cell in
          VStack(alignment: .leading, spacing: 0) {
            switch cell {
            case .bubble(let row):
              let input = ChatRowInput(row: row, date: timeGroups[row.id], owner: replyOwner,
                conversation: store.conversationPresentationKey, selecting: selecting,
                selected: selectedMessages.contains(row.message?.id ?? ""),
                animating: row.message == nil && isActive)
              WorkspaceRow(value: input, session: store.writingSessionID) {
                conversationRow(row, timeGroup: input.date, replyOwner: replyOwner, proxy: proxy)
              }.equatable()
            case .activity(_, let actions):
              ForEach(actions) { entry in ChatRunToolCards(activity: entry, store: store) }
            }
          }
        }
        ForEach(tools.unplaced) { entry in
          ForEach(entry.requests.filter(\.needsApproval)) { request in
            ChatToolCard(runID: entry.id, request: request, store: store)
          }
        }
        let history = tools.unplaced.compactMap { entry -> ChatRunActivity? in
          let requests = entry.requests.filter { !$0.needsApproval }
          return requests.isEmpty ? nil : ChatRunActivity(id: entry.id, requests: requests)
        }
        if !history.isEmpty {
          EarlierToolActivity(history: history, store: store)
        }
        SetupAssistantConversation(store:store,model:setupAssistant)
        if store.onboarding.isActive, isActive, store.selectedConversationAgentID == "tormie", !setupAssistant.active,
          !selecting, !store.conversationComposerBusy, !store.savingMessage,
          store.messageDraft.isEmpty, store.references.isEmpty, store.chatMedia.isEmpty,
          store.conversationPendingMessages.isEmpty, store.conversationActiveRuns.isEmpty,
          !store.onboarding.awaitingFirstOriginal || store.onboarding.reopened || store.messages.isEmpty {
          OnboardingGuidance(model: store.onboarding, original: store.firstOnboardingOriginal,
            suggestion: store.firstRecordSuggestion, onCapture: onCapture, onOriginal: { original in
              beforeOriginalPresentation()
              if original.kind == "audio" {
                Task { await store.open(original) }
              } else {
                let reference = original.kind == "text" ? original.reference : original.attachmentReference
                source = SourcePresentation(reference: reference, originID: "onboarding:" + reference.contextKey)
              }
            }, onGenerate: { suggestion in Task { await store.generateFirstRecordSuggestion(suggestion) } })
        }
        if !store.selectedConversationAgentIsMac, store.config?.capabilities.ai == false,
          !store.savesPersonalChatWithoutReplies, !store.messages.isEmpty {
          Text(language.text(.iosChatUnavailable).replacingOccurrences(of: "{name}", with: store.selectedConversationAgentName))
            .font(.footnote).foregroundStyle(.secondary)
        }
      }.listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 8, trailing: 12))
        .listRowSeparator(.hidden).listRowBackground(Color.clear)
      Color.clear.frame(height: 2).id("bottom")
        .background(ConversationScrollBridge(control: nativeScroll,
          onGeometry: { metrics in
            let old = tracker.viewport
            tracker.viewport = metrics
            latest.update(distance: metrics.distance, viewport: metrics.height)
            tracker.policy.geometry(distance: metrics.distance)
            if old?.height != metrics.height || old?.contentHeight != metrics.contentHeight { settleViewport(proxy) }
          }, onInteraction: { active in
            if active { tracker.interactionRevision &+= 1; cancelSettlement() }
            tracker.policy.userPhase(scrolling: active)
            following = tracker.policy.mayFollow
          }).frame(width: 0, height: 0))
        .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
  }
  private func conversationContent(_ proxy: ScrollViewProxy, showsLatest: Bool) -> some View {
    let displayRows = rows
    let replyOwner = store.identity
    var localCalendar = calendar
    localCalendar.timeZone = timeZone
    let timeGroups = groupCache.groups(displayRows, calendar: localCalendar)
    // Switching tabs should move the mounted list, not republish its data.
    // Only the guide and in-flight replies change their content on activation.
    let input = ConversationListInput(conversation: store.conversationPresentationKey,
      rows: displayRows, timeGroups: timeGroups, selection: selectedMessages, selecting: selecting,
      foregroundContent: isActive && (store.onboarding.isActive || displayRows.contains { $0.message == nil }))
    return WorkspaceRow(value: input, session: store.writingSessionID) {
      conversationList(proxy, displayRows: displayRows, replyOwner: replyOwner, timeGroups: timeGroups)
    }.equatable()
    .listStyle(.plain).listRowSpacing(0).buttonStyle(.plain)
    .environment(\.defaultMinListRowHeight, 0)
    .scrollContentBackground(.hidden)
    .contentMargins(.horizontal, 0, for: .scrollContent)
    .contentMargins(.top, 8, for: .scrollContent)
    .contentMargins(.bottom, 0, for: .scrollContent)
    .defaultScrollAnchor(.bottom, for: .alignment)
    .defaultScrollAnchor(nil, for: .sizeChanges)
    .scrollDismissesKeyboard(.immediately)
    .overlay {
      if !setupAssistant.active && (!store.onboarding.isActive || store.selectedConversationAgentID != "tormie") && store.messages.isEmpty && store.conversationPendingMessages.isEmpty && store.conversationActiveRuns.isEmpty && store.conversationToolRuns.isEmpty {
        if (!store.hasLoadedConversationPage && store.workspaceRefreshIssue != nil) || store.conversationHistoryIssue != nil {
          WorkspaceRetryControl(title: language.text(.iosLiveReloadConversation), symbol: "icloud.slash") { Task { await store.refresh() } }
        } else if !store.hasLoadedConversationPage {
          ProgressView().accessibilityLabel(language.text(.iosChatOpening))
        } else if store.messageDraft.isEmpty && store.references.isEmpty && store.chatMedia.isEmpty {
          let name = store.selectedConversationAgentName
          let savingOnly = store.savesPersonalChatWithoutReplies
          VStack(spacing: 10) {
            ConversationAgentMark(agentID: store.selectedConversationAgentID, name: store.selectedConversationAgentName, kind: store.selectedConversationAgent?.kind, size: 48)
            Text(savingOnly ? name : language.text(.iosChatTo).replacingOccurrences(of: "{name}", with: name))
              .font(.title3.weight(.semibold)).foregroundStyle(liveInk)
            if store.conversationSendDisabledReason == nil {
              let copy: InterfaceMessage = savingOnly ? .iosChatStorage : (store.selectedConversationCanReply ? .iosChatStart : .iosChatUnavailable)
              Text(language.text(copy).replacingOccurrences(of: "{name}", with: name))
                .font(.subheadline).foregroundStyle(liveReadingAnnotation)
                .frame(maxWidth: 282).fixedSize(horizontal: false, vertical: true)
            }
            if savingOnly {
              Button(language.text(.iosSetupReplies)) { store.requestedPersonalReplies = true }
                .buttonStyle(.bordered).controlSize(.large).tint(liveGreen)
                .accessibilityIdentifier("chat-setup-replies")
            } else if store.config?.capabilities.phoneCodeV1 == true, !store.selectedConversationAgentIsMac,
              !store.aiProcessingAllowed {
              Button(language.text(.iosReviewProcessing)) { store.requestedProcessingPrivacy = true }
                .buttonStyle(.bordered).controlSize(.large).tint(liveGreen)
            }
          }.multilineTextAlignment(.center).padding(24)
        }
      }
    }
    .onAppear { tracker.active = isActive; settleViewport(proxy) }
    .onChange(of: isActive) { _, active in
      tracker.active = active
      if active { settleViewport(proxy) }
      if !active {
        if store.selectingMessages { store.selectingMessages = false; selectedMessages = [] }
        cancelSettlement()
        tracker.policy.userPhase(scrolling: false)
        following = tracker.policy.mayFollow
        tracker.interactionRevision &+= 1
      }
    }
    .onDisappear {
      cancelSettlement()
      nativeScroll.disconnect()
      tracker.policy.userPhase(scrolling: false)
      tracker.active = false
      tracker.interactionRevision &+= 1
    }
    .onChange(of: latestRequest) { _, _ in resumeFollowing(proxy) }
    .onChange(of:setupAssistant.active){_,active in
      if active, isActive {
        tracker.interactionRevision &+= 1
        tracker.policy.resume(); following = true
        proxy.scrollTo("bottom",anchor:.bottom)
        settleViewport(proxy)
      }
    }
    .onChange(of:setupAssistant.submittedGoal){_,_ in if tracker.active{proxy.scrollTo("bottom",anchor:.bottom)}}
    .onChange(of:setupAssistant.proposal?.id){_,_ in if tracker.active{proxy.scrollTo("bottom",anchor:.bottom)}}
    .onChange(of: store.conversationEntryRevision) { _, _ in
      tracker.interactionRevision &+= 1; tracker.policy.pause(); following = false
      if let id = store.conversationTargetMessageID { proxy.scrollTo(store.chatRowID(id), anchor: .center) }
      else { proxy.scrollTo("bottom", anchor: .bottom) }
    }
    .onChange(of: store.onboarding.progress?.step) { _, _ in settleViewport(proxy) }
    .onChange(of: store.replyRevision) { _, _ in settleViewport(proxy) }
    .onChange(of: store.messages.last?.id) { _, _ in settleViewport(proxy) }
    .onChange(of: store.conversationPendingMessages.count) { old, new in
      if new > old, tracker.active { resumeFollowing(proxy) }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if showsLatest && !displayRows.isEmpty && !selecting {
        HStack {
          Spacer()
          Button {
            resumeFollowing(proxy)
          } label: {
            Label(language.text(.iosRecLatest), systemImage: "arrow.down").font(.footnote.weight(.semibold))
              .padding(.horizontal, 14).padding(.vertical, 8)
              .background(Color(.secondarySystemBackground), in: Capsule()).overlay { Capsule().strokeBorder(liveGreen.opacity(0.12), lineWidth: 0.5) }
          }.buttonStyle(TormiePressStyle()).frame(minHeight: 44)
            .accessibilityLabel(language.text(.iosLiveReturnLatest)).accessibilityIdentifier("chat-latest")
        }.padding(.horizontal, 16)
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if selecting { selectionShelf }
      else { voiceMoveReceipt }
    }
    .onChange(of: store.conversationPresentationKey) { _, _ in voiceMove = nil; reviewingVoiceDrafts = false }
    .sheet(isPresented: $reviewingVoiceDrafts) { CaptureDraftLibrary(store: store) }
    .sheet(item: $reacting) { message in ChatReactionSheet(store: store, message: message) }
    .sheet(item: $sharingMessages) { document in
      let owner = store.identity, epoch = store.connectionOwnerEpoch
      ShareCardStudio(document: document, owner: owner,
        isCurrent: { store.identity == owner && store.connectionOwnerEpoch == epoch })
    }
    .sheet(item: $source) { selected in
      if reduceMotion || selected.originID.hasPrefix("onboarding:") {
        LiveSourceSheet(store: store, source: selected.reference,
          referencedAssets: store.referenceAssets(for: selected.reference), presentedFromChat: true,
          noteEditEpoch: selected.noteEditEpoch)
      } else {
        LiveSourceSheet(store: store, source: selected.reference,
          referencedAssets: store.referenceAssets(for: selected.reference), presentedFromChat: true,
          noteEditEpoch: selected.noteEditEpoch)
          .navigationTransition(.zoom(sourceID: selected.originID, in: sourceZoom))
      }
    }
    .sheet(item: $quotedExcerpt) { reply in
      NavigationStack {
        ScrollView {
          VStack(alignment: .leading, spacing: 16) {
            Text(language.text(.iosLiveEarlierReplyMissing))
              .font(.footnote).foregroundStyle(.secondary)
            AssistantMarkdown(text: reply.quote)
          }.padding(20)
        }.navigationTitle(language.text(.iosLiveQuotedReply)).navigationBarTitleDisplayMode(.inline)
          .toolbar { ToolbarItem(placement: .confirmationAction) { Button(language.text(.iosDone)) { quotedExcerpt = nil } } }
      }.presentationDetents([.medium, .large]).presentationBackground(conversationCanvas)
    }
  }
  private func beginSelection(_ message: ServiceMessage?) {
    guard let message else { return }
    beforeOriginalPresentation()
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    store.selectingMessages = true; selectedMessages = [message.id]
  }
  private var selectedText: String {
    rows.compactMap(\.message).filter { selectedMessages.contains($0.id) }.map {
      store.messageAuthor($0) + "\n" + ChatMessageShare.text($0)
    }.joined(separator: "\n\n")
  }
  private var selectionShelf: some View {
    HStack(spacing: 16) {
      Button(language.text(.iosDone)) { store.selectingMessages = false; selectedMessages = [] }.frame(minHeight: 44)
      Text(language.text(.iosLiveSelectedCount).replacingOccurrences(of: "{count}", with: String(selectedMessages.count))).font(.footnote).foregroundStyle(.secondary)
      Spacer(minLength: 0)
      Button { UIPasteboard.general.string = selectedText } label: { Image(systemName: "doc.on.doc").frame(width: 44, height: 44) }
        .accessibilityLabel(language.text(.iosLiveCopySelected)).disabled(selectedMessages.isEmpty)
      Button { beforeOriginalPresentation(); sharingMessages = .messages(rows.compactMap(\.message), selected: selectedMessages) } label: { Image(systemName: "square.and.arrow.up").frame(width: 44, height: 44) }
        .accessibilityLabel(language.text(.iosLiveShareSelected)).disabled(selectedMessages.isEmpty)
    }.padding(.horizontal, 16).background(.regularMaterial)
  }
  private func openQuote(_ reply: ChatReplyText, proxy: ScrollViewProxy) {
    let id = reply.messageID
    guard store.messages.contains(where: { $0.id.lowercased() == id.lowercased() }) else {
      beforeOriginalPresentation()
      quotedExcerpt = reply
      return
    }
    tracker.policy.pause()
    following = false
    cancelSettlement()
    tracker.interactionRevision &+= 1
    if reduceMotion { proxy.scrollTo(store.chatRowID(id), anchor: .top) }
    else { withAnimation(.smooth(duration: 0.28)) { proxy.scrollTo(store.chatRowID(id), anchor: .top) } }
  }
  private func cancelSettlement() {
    tracker.settlement?.cancel()
    tracker.settlement = nil
  }
  private func resumeFollowing(_ proxy: ScrollViewProxy) {
    tracker.interactionRevision &+= 1
    tracker.policy.resume()
    following = true
    settleViewport(proxy)
  }
  private func settleViewport(_ proxy: ScrollViewProxy) {
    guard tracker.active, tracker.policy.mayFollow else { return }
    cancelSettlement()
    let revision = tracker.interactionRevision
    tracker.settlement = Task { @MainActor in
      await Task.yield()
      guard !Task.isCancelled, tracker.active, tracker.policy.mayFollow,
        tracker.interactionRevision == revision else { return }
      var transaction = Transaction(animation: nil)
      transaction.disablesAnimations = true
      withTransaction(transaction) {
        if !nativeScroll.bottom() { proxy.scrollTo("bottom", anchor: .bottom) }
      }
    }
  }
}

private struct ReturnToLatestButton: View {
  let state: LatestScrollState
  let symbol: String
  let identifier: String
  let action: () -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    Group {
      if state.visible {
        Button(action: action) {
          Image(systemName: symbol).font(.body.weight(.semibold)).foregroundStyle(liveGreen)
            .frame(width: 48, height: 48).contentShape(Circle())
            .glassEffect(.regular.interactive(), in: .circle)
        }.buttonStyle(TormiePressStyle()).accessibilityLabel(language.text(.iosLiveReturnLatest))
          .accessibilityIdentifier(identifier)
          .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 8)))
      }
    }.animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: state.visible)
  }
}
extension SourceReference: Identifiable { var id: String { contextKey } }

/// A source stays a source: never render a selected original as a sent message.
struct ReferencePreviewContent: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  let reference: SourceReference
  var draft = false
  var compact = false
  var noteUpdate = false
  private var assets: [ServiceAsset] { store.referenceAssets(for: reference) }
  private var image: ServiceAsset? {
    assets.first { $0.mimeType?.lowercased().hasPrefix("image/") == true }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      let label: InterfaceMessage = noteUpdate ? .iosReferenceUpdate : draft ? .iosReferenceDraft : .iosReferenceSent
      let title = reference.localOperation == nil
        ? language.text(label).replacingOccurrences(of: "{version}", with: String(reference.version))
        : language.text(draft ? .iosReferenceLocalDraft : .iosReferenceLocalWaiting)
      Text(title)
        .font(.caption.weight(.medium)).foregroundStyle(.secondary)
      if compact {
        HStack(alignment: .center, spacing: 12) {
          if let image {
            LiveImagePreview(client: store.client, identity: store.identity, asset: image,
              height: 64, compact: true).frame(width: 72)
          } else if let first = assets.first {
            Image(systemName: first.mimeType?.hasPrefix("audio/") == true ? "waveform" : "doc")
              .font(.title3).foregroundStyle(liveGreen).frame(width: 44, height: 52)
          }
          referenceWords
        }
      } else {
        if let image {
          LiveImagePreview(client: store.client, identity: store.identity, asset: image, height: 152)
        }
        referenceWords
        if image == nil, let name = assets.first?.filename {
          Label(name, systemImage: "paperclip").font(.caption).foregroundStyle(.secondary).lineLimit(2)
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
  private var referenceWords: some View {
    let needsWords = draft && store.canQueueQuote(reference) && reference.isRecordingWithoutWords(assets)
    let words = !store.canQueueQuote(reference) ? language.text(.iosSearchNoteUnavailable)
      : needsWords ? language.text(.iosReferenceRecordingNeedsWords)
      : reference.quote.isEmpty ? (assets.first?.filename ?? language.text(.chatOriginalAttachment)) : reference.quote
    return Text(words)
      .font(.footnote).lineSpacing(3).lineLimit(needsWords ? nil : (compact ? 2 : 3))
      .foregroundStyle(liveInk).frame(maxWidth: .infinity, alignment: .leading)
  }
}
struct ChatMessageSurface<Content: View, Indicator: View>: View {
  let fromUser: Bool
  var readingWidth = false
  @ViewBuilder var indicator: () -> Indicator
  @ViewBuilder var content: () -> Content
  var body: some View {
    HStack(alignment: .bottom, spacing: 0) {
      if fromUser {
        // Use the existing margin. A receipt must never stretch the bubble
        // or change the text wrapping when the server acknowledges a send.
        Spacer(minLength: 4)
        ZStack { indicator() }.frame(width: 44)
      }
      VStack(alignment: .leading, spacing: 6, content: content)
        .padding(.horizontal, 13).padding(.vertical, readingWidth ? 11 : 9)
        .frame(maxWidth: readingWidth ? 680 : nil, alignment: .leading)
        .foregroundStyle(liveInk)
        .background(fromUser ? userMessageSurface : incomingMessageSurface,
          in: RoundedRectangle(cornerRadius: 19, style: .continuous))
      if !fromUser { Spacer(minLength: readingWidth ? 12 : 44) }
    }.accessibilityElement(children: .contain)
  }
}
struct ChatReplyPreview: View {
  @Environment(\.interfaceLanguage) private var language
  let quote: String
  var caption: String? = nil
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(caption ?? language.text(.iosLiveQuoteCaption)).font(.caption.weight(.semibold)).foregroundStyle(liveGreen)
      Text(ChatMarkdown.previewText(quote)).font(.subheadline).foregroundStyle(liveInk.opacity(0.85)).lineLimit(3)
        .multilineTextAlignment(.leading)
    }.frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 12)
      .overlay(alignment: .leading) { Capsule().fill(liveGreen.opacity(0.45)).frame(width: 3) }
      .fixedSize(horizontal: false, vertical: true)
  }
}
struct ChatSentText: View {
  @Environment(\.dynamicTypeSize) private var proseSize
  @ScaledMetric(relativeTo: .body) private var lineSpacing = ReadingTypography.bodyLineSpacing
  @Environment(\.interfaceLanguage) private var language
  let text: String
  var onOpenQuote: ((ChatReplyText) -> Void)?
  var body: some View {
    let reply = ChatReplyText.split(text)
    VStack(alignment: .leading, spacing: 12) {
      if let reply {
        if let onOpenQuote {
          Button { onOpenQuote(reply) } label: { ChatReplyPreview(quote: reply.quote, caption: reply.author + " · " + language.text(.iosLiveQuotedMessage)).frame(minHeight: 44) }
            .buttonStyle(.plain).accessibilityLabel(language.text(.iosLiveOpenQuotedFrom) + " " + reply.author + ". " + ChatMarkdown.previewText(reply.quote))
            .accessibilityIdentifier("quoted-reply-" + reply.messageID)
        } else { ChatReplyPreview(quote: reply.quote, caption: reply.author + " · " + language.text(.iosLiveQuotedMessage)) }
      }
      if !(reply?.body ?? text).isEmpty {
        Text(reply?.body ?? text).font(.tormieProse(.body, size: proseSize)).lineSpacing(lineSpacing).textSelection(.enabled)
          .accessibilityLabel(language.text(.iosResearchYou) + ": " + (reply?.body ?? text))
      }
    }
  }
}
private struct PendingChatStatus: View {
  @Bindable var store: WorkspaceStore
  let message: QueuedMessage
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var showingIssue = false
  @State private var showProgress = false
  var body: some View {
    Group {
      if store.deliveryFailures[message.id] != nil {
        Button { showingIssue = true } label: {
          ReplyStateGlyph(state: .attention).frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(language.text(.iosLiveMessageNeedsAttention))
      } else {
        Group {
          if store.networkPathOffline {
            Image(systemName: "wifi.slash")
          } else if !store.isSendingMessage(message.id) || reduceMotion {
            Image(systemName: "arrow.up.circle")
          } else {
            ProgressView().controlSize(.mini).tint(liveReadingAnnotation)
          }
        }
        .font(.footnote).foregroundStyle(liveReadingAnnotation)
        .opacity(showProgress || store.networkPathOffline ? 1 : 0)
        .frame(width: 44, height: 38)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(localizedDeliveryStatus(store.deliveryStatus(message.id), language))
        .task(id: message.id) {
          showProgress = false
          do { try await Task.sleep(for: .milliseconds(450)) } catch { return }
          showProgress = true
        }
      }
    }.accessibilityIdentifier("pending-chat-status-" + message.id.uuidString.lowercased())
      .alert(language.text(.iosSendMessage), isPresented: $showingIssue) {
        Button(language.text(.iosLiveRetrySending)) { Task { await store.retryMessage(message.id) } }
        Button(language.text(.iosDone), role: .cancel) {}
      } message: { Text(store.deliveryFailures[message.id].map(language.workspaceMessageText) ?? language.text(.iosLiveMessageSavedHere)) }
  }
}

struct LiveMessageBubble: View {
  @Bindable var store: WorkspaceStore
  let message: ServiceMessage
  @Environment(\.interfaceLanguage) private var language
  let sourceZoom: Namespace.ID
  var onSource: (SourceReference) -> Void
  var onQuote: (() -> Void)? = nil
  var onOpenQuote: ((ChatReplyText) -> Void)? = nil
  var onShowReply: ((String) -> Void)? = nil
  var onSelect: (() -> Void)? = nil
  var onReact: (() -> Void)? = nil
  var discussionAnchor: SourceReference? = nil
  @State private var showReplyIssue = false
  private var fromUser: Bool { message.role == "user" }
  var body: some View {
    ChatMessageSurface(fromUser: fromUser, indicator: {
      if fromUser, discussionAnchor == nil, let state = store.sentReplyState(message),
        !store.waitingOnlyForNoteReview(store.sentReplyRun(message)),
        state == .attention || (state == .working && !store.hasLiveReply(for: message)) {
        replyStatus(state)
      }
    }) { bubbleContent }
    .modifier(ChatMessageActions(message: message, reactionsAvailable: discussionAnchor == nil && store.config?.capabilities.messageReactions == true,
      onQuote: onQuote, onSelect: onSelect, onReact: onReact, onSource: onSource, assistantName: store.messageAuthor(message),
      onShowReply: replyDestination, quickReaction: store.quickReaction(for: message),
      shareOwner: store.identity, shareEpoch: store.connectionOwnerEpoch,
      shareIsCurrent: { owner, epoch in store.identity == owner && store.connectionOwnerEpoch == epoch }))
      .alert(replyIssueTitle, isPresented: $showReplyIssue) {
        if store.canStopSentReply(message) {
          Button(language.text(.chatStopReply), role: .destructive) { Task { await store.changeSentReply(message, retry: false) } }
        }
        if store.canRetrySentReply(message) {
          Button(language.text(.chatRetryReply)) { Task { await store.changeSentReply(message, retry: true) } }
        }
        if let id = store.sentReplyRun(message), store.failedReplyMessage(id) != nil, store.sentReplyIssue(message) != nil {
          Button(language.text(.iosLiveOpenInComposer)) { store.editFailedReply(id) }
        }
        Button(language.text(.iosDone), role: .cancel) {}
      } message: { Text(store.sentReplyIssue(message) ?? language.text(.iosLiveCheckReplyIssue)) }
  }
  private var replyDestination: (() -> Void)? {
    guard let id = store.sentReplyResult(message), let onShowReply else { return nil }
    return { onShowReply(id) }
  }
  private var replyIssueTitle: String {
    switch store.sentReplyRunStatus(message) {
    case "cancelled": language.text(.iosLiveReplyCanceled)
    case "awaiting_approval": language.text(.iosLiveReplyNeedsApproval)
    case "failed": language.text(.notesWorkFailed)
    case "pending", "running", "waiting_for_agent": language.text(.iosLiveReplyInProgress)
    default: language.text(.chatReply)
    }
  }
  @ViewBuilder private var bubbleContent: some View {
    if fromUser {
      ChatSentText(text: message.replyTo.map {
        ChatReplyText.quoting(id: $0.messageId, text: $0.quote, draft: message.text, author: $0.author ?? ($0.role == "user" ? language.text(.iosResearchYou) : language.text(.autoFilter)))
      } ?? message.text, onOpenQuote: onOpenQuote)
    } else {
      if store.messageAuthor(message) != "Tormie" {
        Text(store.messageAuthor(message)).font(.caption.weight(.medium)).foregroundStyle(liveReadingAnnotation)
      }
      AssistantMarkdown(text: message.text, sources: message.inlineCitationSources,
        allowsTextSelection: false, onSource: onSource)
      if message.answerView != nil {
        AnswerView(message: message, onSource: onSource, draft: $store.messageDraft,
          onReply: { await store.sendReplyOption($0) },
          settled: store.hasLaterUserMessage(after: message)).id(message.id)
      }
      ForEach(message.contactCards ?? []) { card in ChatPersonCard(store: store, card: card) }
      ForEach(message.memoryCards ?? []) { card in ChatMemoryCard(store: store, card: card).id(card.id) }
      ForEach(message.collectionCards ?? []) { card in ChatCollectionCard(store: store, card: card, onSource: onSource).id(card.id) }
      ForEach(message.placeCards ?? []) { card in ChatPlaceCard(card: card, onSource: onSource).id(card.id) }
      ForEach(message.reminderCards ?? []) { card in ChatReminderCard(store: store, card: card, onSource: onSource).id(card.id) }
      ForEach(message.scheduleCards ?? []) { card in
        ChatScheduleButton(store:store,card:card)
      }
    }
    if fromUser, let sources = message.sources {
      ForEach(sources.filter { $0.citationKey != discussionAnchor?.citationKey }) { ref in
        if ref.purpose == "attachment" {
          ChatAttachmentReference(store: store, source: ref, onOpen: { onSource(ref) })
        } else {
        Button { onSource(ref) } label: {
          ReferencePreviewContent(store: store, reference: ref)
            .padding(12).background(livePaper, in: RoundedRectangle(cornerRadius: 13))
        }.buttonStyle(TormiePressStyle())
          .matchedTransitionSource(id: "message:" + message.id + ":" + ref.contextKey, in: sourceZoom)
          .accessibilityLabel(language.text(.iosLiveOpenSourceVersion).replacingOccurrences(of: "{version}", with: String(ref.version)) + " " + ref.quote)
        }
      }
    } else if !fromUser {
      SourcePreviewButton(sources: message.replySourceList,
        assets: { store.referenceAssets(for: $0) }, onOpen: onSource)
    }
    ChatReactionStrip(message: message, onReact: onReact, assistantName: store.messageAuthor(message))
  }
  @ViewBuilder private func replyStatus(_ state: ReplyIndicatorState) -> some View {
    Group {
      if state == .attention {
        replyStatusButton(state) { showReplyIssue = true }
      } else if store.canStopSentReply(message) {
        replyStatusButton(state, label: language.text(.iosLiveReplyInProgress)) { showReplyIssue = true }
      } else {
        ReplyStateGlyph(state: state).frame(height: 38)
      }
    }.accessibilityIdentifier("sent-reply-status-" + message.id)
  }
  private func replyStatusButton(_ state: ReplyIndicatorState, label: String? = nil,
                                 action: @escaping () -> Void) -> some View {
    Button(action: action) {
      ReplyStateGlyph(state: state)
        .frame(width: 44, height: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .modifier(OptionalAccessibilityLabel(label: label))
  }
}

/// Applies an accessibility label only when one is given, so the glyph keeps its own label otherwise.
private struct OptionalAccessibilityLabel: ViewModifier {
  let label: String?
  @ViewBuilder func body(content: Content) -> some View {
    if let label { content.accessibilityLabel(label) } else { content }
  }
}

struct LiveAssistantBubble: View {
  // A discussion has its own draft, activity and retry lifecycle.
  var discussion: CardDiscussion? = nil
  @Bindable var store: WorkspaceStore
  let isActive: Bool
  var message: ServiceMessage?
  let partialText: String?
  let failure: String?
  let runID: String
  var onSource: (SourceReference) -> Void
  var onQuote: (() -> Void)?
  var onSelect: (() -> Void)? = nil
  var onReact: (() -> Void)? = nil
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @Environment(\.interfaceLanguage) private var language
  @State private var noteEditReview: NoteEditReviewPresentation?
  @State private var stopTrigger: ServiceMessage?
  var body: some View {
    let text = message?.text ?? partialText ?? ""
    let readingWidth = text.prefix(241).count > 240 || text.contains(where: \.isNewline)
    let reviewing = discussion == nil && store.waitingOnlyForNoteReview(runID)
    if !reviewing || message != nil || !text.isEmpty || failure != nil {
      assistantSurface(text: text, readingWidth: readingWidth, reviewing: reviewing)
    }
  }
  @ViewBuilder private func assistantSurface(text: String, readingWidth: Bool, reviewing: Bool) -> some View {
    ChatMessageSurface(fromUser: false, readingWidth: readingWidth, indicator: { EmptyView() }) {
      let author = message.map(store.messageAuthor) ?? (discussion == nil ? store.runAuthor(runID) : "Tormie")
      if author != "Tormie" || (discussion == nil && store.selectedConversationAgentID != "tormie") {
        Text(author).font(.caption.weight(.semibold)).foregroundStyle(liveGreen)
      }
      if !text.isEmpty {
        AssistantMarkdown(text: text, sources: message?.inlineCitationSources ?? [],
          allowsTextSelection: false, fillsWidth: readingWidth, onSource: onSource)
      }
      if let message {
        if message.answerView != nil {
          if let discussion {
            @Bindable var discussion = discussion
            AnswerView(message: message, onSource: onSource, draft: $discussion.draft).id(message.id)
          } else {
            AnswerView(message: message, onSource: onSource, draft: $store.messageDraft,
              onReply: { await store.sendReplyOption($0) },
              settled: store.hasLaterUserMessage(after: message)).id(message.id)
          }
        }
        ForEach(message.contactCards ?? []) { card in ChatPersonCard(store: store, card: card) }
        ForEach(message.memoryCards ?? []) { card in ChatMemoryCard(store: store, card: card).id(card.id) }
        ForEach(message.collectionCards ?? []) { card in ChatCollectionCard(store: store, card: card, onSource: onSource).id(card.id) }
        ForEach(message.placeCards ?? []) { card in ChatPlaceCard(card: card, onSource: onSource).id(card.id) }
        ForEach(message.reminderCards ?? []) { card in ChatReminderCard(store: store, card: card, onSource: onSource).id(card.id) }
        ForEach(message.scheduleCards ?? []) { card in
          ChatScheduleButton(store:store,card:card)
        }
        if discussion == nil, store.canReviewNoteEdit(message) {
          Button(language.text(.notesReview), systemImage: "square.and.pencil") {
            guard let epoch = store.connectionOwnerEpoch else { return }
            beforeOriginalPresentation()
            noteEditReview = NoteEditReviewPresentation(message: message, epoch: epoch)
          }.font(.footnote).frame(minHeight: 44).accessibilityIdentifier("chat-review-note-update")
        }
        SourcePreviewButton(sources: message.replySourceList,
          assets: { store.referenceAssets(for: $0) }, onOpen: onSource)
        ChatReactionStrip(message: message, onReact: onReact, assistantName: store.messageAuthor(message))
      } else if discussion != nil {
        if text.isEmpty { ChatTypingDots(author: author, active: isActive) }
      } else {
        if let error = failure {
          Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.red)
            .fixedSize(horizontal: false, vertical: true)
          if store.failedReplyMessage(runID) != nil {
            // The list's .buttonStyle(.plain) leaves this as a caption, so the tint carries it.
            Button(language.text(.iosLiveEditMessageText)) { store.editFailedReply(runID) }
              .font(.footnote.weight(.semibold)).foregroundStyle(liveGreen).frame(minHeight: 44)
          }
        } else {
          if store.conversationToolRuns[runID]?.status == "awaiting_approval" {
            if !reviewing { Label(language.text(.iosLiveWaitingPermission), systemImage: "hand.raised").font(.footnote) }
          } else if store.activeRuns.contains(runID) {
            HStack(spacing: 8) {
              if text.isEmpty { ChatTypingDots(author: author, active: isActive) }
              if let trigger = store.stoppableReplyTrigger(runID) {
                Button { stopTrigger = trigger } label: {
                  Image(systemName: "stop.circle").font(.title3).foregroundStyle(liveGreen)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel(language.text(.chatStopReply))
              }
            }
          } else {
            Button { Task { await store.refresh() } } label: {
              Label(language.text(.iosLiveCheckReply), systemImage: "arrow.clockwise").font(.footnote).frame(minHeight: 44)
            }
          }
        }
      }
    }.modifier(ChatMessageActions(message: message, reactionsAvailable: store.config?.capabilities.messageReactions == true,
      onQuote: onQuote, onSelect: onSelect, onReact: onReact, onSource: onSource, assistantName: message.map(store.messageAuthor) ?? store.runAuthor(runID),
      quickReaction: message.flatMap { store.quickReaction(for: $0) },
      shareOwner: store.identity, shareEpoch: store.connectionOwnerEpoch,
      shareIsCurrent: { owner, epoch in store.identity == owner && store.connectionOwnerEpoch == epoch }))
      .confirmationDialog(language.text(.iosLiveStopReplyConfirm), isPresented: Binding(
        get: { stopTrigger != nil }, set: { if !$0 { stopTrigger = nil } }
      ), presenting: stopTrigger) { trigger in
        Button(language.text(.chatStopReply), role: .destructive) {
          guard store.sentReplyRun(trigger) == runID else { return }
          Task { await store.changeSentReply(trigger, retry: false) }
        }
      }
      .sheet(item: $noteEditReview) { review in
        LiveNoteEditReview(store: store, presentation: review)
      }
  }
}

// Animate just the small reply view. No display tick changes the conversation.
private struct ChatTypingDots: View {
  let author: String
  let active: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    let label = author + " " + language.text(.iosLiveIsReplying)
    Group {
      if reduceMotion || scenePhase != .active || !active {
        Text(label).font(.footnote).foregroundStyle(liveReadingAnnotation)
      } else {
        TimelineView(.animation(minimumInterval: 1.0 / 30)) { tick in
          let phase = tick.date.timeIntervalSinceReferenceDate * 5.6
          HStack(spacing: 4) {
            ForEach(0..<3, id: \.self) { index in
              let lift = max(0, sin(phase - Double(index) * 0.85))
              Circle().fill(liveGreen).frame(width: 6, height: 6)
                .opacity(0.42 + 0.58 * lift).offset(y: -3 * lift)
            }
          }.frame(height: 21)
        }
      }
    }.accessibilityElement(children: .ignore).accessibilityLabel(label)
      .accessibilityIdentifier("chat-replying")
  }
}

private struct PersonalReplySetup: View {
  let store: WorkspaceStore
  let reviewPermissions: () -> Void
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @State private var checking = false
  @State private var issue: InterfaceMessage?

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          Label(language.text(.iosMacSetup), systemImage: "macbook")
          Text("node scripts/self-host.mjs ai")
            .font(.callout.monospaced()).textSelection(.enabled)
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
          Label(language.text(.iosKeyHint), systemImage: "key")
          if let issue { Text(language.text(issue)).font(.footnote).foregroundStyle(.secondary) }
        }.font(.subheadline).labelStyle(.titleAndIcon).padding(22)
      }
      .safeAreaInset(edge: .bottom) {
        Button {
          guard !checking else { return }
          checking = true
          issue = nil
          Task {
            defer { checking = false }
            do {
              guard try await store.checkPersonalReplies() else { issue = .iosNoProvider; return }
              if store.aiProcessingAllowed { dismiss() } else { reviewPermissions() }
            } catch is CancellationError { return }
            catch { issue = .iosSetupOffline }
          }
        } label: {
          Group {
            if checking { ProgressView() }
            else { Text(language.text(.iosCheckReplies)).inverseFilledLabel() }
          }.frame(maxWidth: .infinity, minHeight: 32)
        }.buttonStyle(.borderedProminent).tint(liveGreen).disabled(checking)
          .padding(.horizontal, 22).padding(.bottom, 12).accessibilityIdentifier("chat-check-replies")
      }
      .navigationTitle(language.text(.iosSetupReplies)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(language.text(.iosNoteClose), systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly)
        }
      }
    }
  }
}


extension InterfaceLanguage {
 func workspaceMessageText(_ message:String)->String {
  switch message {
  case "Saved and synced.": return text(.iosSystemNoticeSynced)
  case "This note is no longer available.": return text(.iosPlacesNoteGone)
  case "This version changed. Open the note to quote it again.": return text(.iosReferenceLocalChanged)
  case "Review this question in Unsent captures before sending.": return text(.iosReferenceLocalReview)
  case "This local version can’t be confirmed. Remove the quote and choose the note again.": return text(.iosReferenceLocalMissing)
  case "Saved on this device. Waiting to sync.": return text(.iosSystemNoticeWaiting)
  case "This device could not save the record. Keep your draft and try again.": return text(.iosErrStorage)
  case "The service returned an unreadable response. Try again.": return text(.iosErrResponse)
  case "Enter an HTTPS service address, or a local development address.": return text(.iosErrServer)
  case "Your session expired. Sign in again; your pending records remain on this device.": return text(.iosErrSession)
  case "This sign-in provider is not configured on the service yet.": return text(.iosErrProvider)
  case "Sync stopped because the service did not advance its cursor. Your saved records remain here; try again.": return text(.iosErrSyncCursor)
  case "A preview couldn’t be prepared. You can still send the unchanged original.": return text(.iosStorePreviewUnavailable)
  case "A record can have at most 200 tags.": return text(.iosStoreTagLimit)
  case "AI could not finish. Your original and message are retained.": return text(.iosStoreAiUnfinished)
  case "Add text before saving a version without attachments.": return text(.iosStoreAddTextBeforeVersion)
  case "Add text or finish transcription before requesting an insight.": return text(.iosStoreInsightNeedsText)
  case "Allow AI processing in Settings before retrying.": return text(.iosStoreAllowAiBeforeRetry)
  case "Allow AI processing in Settings to ask Tormie.": return text(.iosStoreAllowAiToAsk)
  case "Allow AI processing to ask Tormie about your notes.": return text(.iosStoreAllowAiForNotes)
  case "Allow AI processing to resume this reply.": return text(.iosStoreAllowAiToResume)
  case "Allow AI processing to send this question.": return text(.iosStoreAllowAiToSend)
  case "Ask AI is unavailable on this service.": return text(.iosStoreAskAiUnavailable)
  case "Ask AI is unavailable on this service. Your question stays on this device.": return text(.iosStoreAskAiUnavailableKept)
  case "Attach up to four originals in one message.": return text(.iosStoreAttachFour)
  case "Audio saved. Its shared transcription request is waiting for the service.": return text(.iosStoreAudioSharedWaiting)
  case "Audio saved. Its shared transcription service is temporarily unavailable.": return text(.iosStoreAudioSharedUnavailable)
  case "Audio saved. Its text is still being prepared.": return text(.iosStoreAudioTextPreparing)
  case "Audio saved. Its transcription request is waiting for the service.": return text(.iosStoreAudioWaiting)
  case "Audio saved. Review transcription permission before trying again.": return text(.iosStoreAudioCheckPermission)
  case "Audio saved. Your requested AI feedback is still waiting to sync.": return text(.iosStoreAudioFeedbackWaiting)
  case "Cannot reach the service. Saved items remain on this device. Try again when connected.": return text(.iosStoreOffline)
  case "Could not verify a secure connection to this service.": return text(.iosOutboxSecureDetail)
  case "Changes saved on this device. Waiting to sync.": return text(.iosStoreSavedWaiting)
  case "Draft saved here": return text(.iosRecordingDraftSaved)
  case "Couldn’t pause sync. Check the recording’s latest status.": return text(.iosOutboxHoldFailed)
  case "Sync couldn’t resume. Your draft is still here.": return text(.iosOutboxResumeFailed)
  case "Check your email to confirm your account, then sign in.": return text(.iosStoreConfirmEmail)
  case "Choose Tormie in Main to send this note update.": return text(.iosStoreChooseTormieMain)
  case "Connect to a service that supports this shared conversation. Your draft stays here.": return text(.iosStoreSharedNeedsService)
  case "Connect to open this conversation before sending.": return text(.iosStoreConnectBeforeSend)
  case "Corrected text saved; previous versions retained.": return text(.iosStoreCorrectedSaved)
  case "Couldn’t load earlier messages.": return text(.iosStoreLoadEarlierFailed)
  case "Couldn’t load this discussion. Try refreshing.": return text(.iosStoreLoadDiscussionFailed)
  case "Couldn’t queue the original. It remains in this account’s saved recordings; try again.": return text(.iosStoreQueueFailed)
  case "Couldn’t save the discussion draft on this device.": return text(.iosStoreDraftSaveFailed)
  case "Couldn’t save the message on this device. Try again.": return text(.iosStoreMessageSaveFailed)
  case "Decision not confirmed. Refresh to check its current state. Retrying reuses this decision.": return text(.iosStoreDecisionUnconfirmed)
  case "Enter a question under 256 KB.": return text(.iosStoreQuestionTooLong)
  case "Enter a request for how to update this note.": return text(.iosStoreEnterNoteRequest)
  case "Enter message text without a reply quote.": return text(.iosStoreMessageWithoutQuote)
  case "Finish or clear the current message draft before starting a note update.": return text(.iosStoreClearDraftFirst)
  case "Keep the written note as the only reference for this update.": return text(.iosStoreNoteOnlyReference)
  case "Local data couldn’t be opened. Your drafts and pending changes were left in place.": return text(.iosStoreLocalDataOpenFailed)
  case "Mac conversations support text and quoted notes. Remove attachments to send.": return text(.iosStoreMacNoAttachments)
  case "Mac conversations support text and quoted notes. Review this unsent message.": return text(.iosStoreMacReviewMessage)
  case "New version saved; previous versions retained.": return text(.iosStoreVersionSaved)
  case "Note updates are unavailable on this service. Your draft stays on this device.": return text(.iosStoreNoteUpdatesUnavailable)
  case "Notes research is unavailable on this service.": return text(.iosStoreNotesResearchUnavailable)
  case "Open the current written note before sending.": return text(.iosStoreOpenNoteFirst)
  case "Open the current written note with Tormie in Main to draft an update.": return text(.iosStoreOpenNoteToUpdate)
  case "Open the main Tormie conversation on a service that can send only this message.": return text(.iosStoreOpenMainConversation)
  case "Open this Agent’s conversation before sending.": return text(.iosStoreOpenAgentConversation)
  case "Password saved for this account.": return text(.iosStorePasswordSaved)
  case "Pending items remain on this device. Sync retries while Tormie is open.": return text(.iosStorePendingRemain)
  case "Reactions aren’t available right now.": return text(.iosStoreReactionsUnavailable)
  case "Record synced. AI feedback did not start. You can request it later.": return text(.iosStoreRecordSyncedNoFeedback)
  case "Record text must be at most 1 MiB.": return text(.iosStoreRecordTooLong)
  case "Recording synced. AI feedback did not start; you can request it later.": return text(.iosStoreRecordingSyncedNoFeedback)
  case "Refresh Agents before sending to this conversation.": return text(.iosStoreRefreshAgents)
  case "Remove an attachment before adding more to this record.": return text(.iosStoreRemoveAttachmentFirst)
  case "Remove the current attachment before adding a different kind of original.": return text(.iosStoreRemoveCurrentAttachment)
  case "Remove the current quote before reopening this message.": return text(.iosStoreRemoveQuoteFirst)
  case "Reopen this conversation.": return text(.iosStoreReopenConversation)
  case "Review the current note version before sending.": return text(.iosStoreReviewCurrentNote)
  case "Review the note update before sending.": return text(.iosStoreReviewNoteUpdate)
  case "Saved on this device. Waiting to sync.": return text(.iosStoreSavedHereWaiting)
  case "Send without Notes is unavailable. Your message is saved as a draft.": return text(.iosStoreSendWithoutNotesUnavailable)
  case "Shared conversation delivery is unavailable. This message stays on this device.": return text(.iosStoreSharedDeliveryUnavailable)
  case "Signed out on this device. The service could not confirm session revocation.": return text(.iosStoreSignedOutUnconfirmed)
  case "Some data from a deleted account still needs to be removed from this device.": return text(.iosStoreDeletedAccountCleanup)
  case "That original is already attached.": return text(.iosStoreOriginalAttached)
  case "That photo is already attached.": return text(.iosStorePhotoAttached)
  case "The Agent couldn’t finish this reply.": return text(.iosStoreAgentReplyFailed)
  case "The account changed. Reopen this conversation.": return text(.iosStoreAccountChanged)
  case "The attachment couldn’t be removed. Try again.": return text(.iosStoreAttachmentRemoveFailed)
  case "The conversation link couldn’t be checked. Try again when connected.": return text(.iosStoreLinkCheckFailed)
  case "The corrected transcript couldn’t be prepared. Its original and draft remain here.": return text(.iosStoreCorrectedTranscriptFailed)
  case "The current written original is unavailable.": return text(.iosStoreWrittenOriginalUnavailable)
  case "The discussion changed. Review your message before sending.": return text(.iosStoreDiscussionChanged)
  case "The message is saved here. Delivery will retry when storage is available.": return text(.iosStoreMessageKeptRetry)
  case "The note changed. Review the current version in Unsent captures.": return text(.iosStoreNoteChangedUnsent)
  case "The original changed while text was being prepared. Review your unsent message before sending.": return text(.iosStoreOriginalChangedPreparing)
  case "The original changed. Review it before transcribing again.": return text(.iosStoreOriginalChangedRetranscribe)
  case "The original couldn’t be transcribed. Review your unsent message before sending.": return text(.iosStoreOriginalTranscribeFailed)
  case "The original is saved here. Delivery will retry when storage is available.": return text(.iosStoreOriginalKeptRetry)
  case "The record changed before Tormie could reply.": return text(.iosStoreRecordChangedBeforeReply)
  case "The record changed before your requested AI feedback. Review it and ask again when ready.": return text(.iosStoreRecordChangedFeedback)
  case "The recording is saved here. Try syncing again to finish transcription.": return text(.iosStoreRecordingSyncRetry)
  case "The recording is saved. Transcription didn’t finish; try again.": return text(.iosStoreRecordingTranscribeRetry)
  case "The recording is still here. Transcription didn’t finish; retry only when you choose.": return text(.iosStoreRecordingRetryOptional)
  case "The reply is taking longer than expected. Refresh to check it again.": return text(.iosStoreReplySlow)
  case "This Mac message is too long. Split it into smaller messages.": return text(.iosStoreMacMessageTooLong)
  case "This conversation is open, but its selection couldn’t be kept on this device.": return text(.iosStoreSelectionNotKept)
  case "This conversation isn’t available in the current workspace.": return text(.iosStoreConversationUnavailable)
  case "This draft can’t be sent without notes. It’s still saved on this device.": return text(.iosStoreDraftNeedsNotes)
  case "This draft couldn’t be kept on this device. Keep it open and try again.": return text(.iosStoreDraftNotKept)
  case "This message couldn’t be prepared. The restricted draft is still here.": return text(.iosStoreMessagePrepareFailed)
  case "This note already has a newer local edit. Reopen it before editing.": return text(.iosStoreNoteNewerEdit)
  case "This note changed on another device. Compare the latest version before syncing your edits.": return text(.iosStoreNoteChangedCompare)
  case "This note changed on another device. Open Trash to review its current state.": return text(.iosStoreNoteChangedTrash)
  case "This note changed on another device. Reopen it before deleting.": return text(.iosStoreNoteChangedReopen)
  case "Check this note online before deleting it.": return text(.iosTrashCheckOnline)
  case "Couldn’t save the deletion request. The note is still here.": return text(.iosTrashSaveFailed)
  case "Couldn’t save Undo. The request is still pending.": return text(.iosTrashUndoPendingFailed)
  case "Finish or keep your local edits before deleting this note.": return text(.iosTrashProtectDraft)
  case "This note changed while you were editing. Compare the latest version before saving.": return text(.iosStoreNoteChangedEditing)
  case "This note exceeds the sync request size limit.": return text(.iosStoreNoteTooLarge)
  case "This note is no longer waiting to sync. Reopen it before editing.": return text(.iosStoreNoteNotPending)
  case "This note is saved here. Try syncing again when the service is available.": return text(.iosStoreNoteSyncRetry)
  case "This note’s sync status changed. Reopen it before saving.": return text(.iosStoreNoteSyncChanged)
  case "This original couldn’t be saved on this device. Try again.": return text(.iosStoreOriginalNotSaved)
  case "This original is already being sent. Keep its saved version intact.": return text(.iosStoreOriginalSending)
  case "This quoted note is too long for a Mac conversation. Choose a shorter excerpt.": return text(.iosStoreQuoteTooLong)
  case "This reply couldn’t be opened. You can browse the conversation.": return text(.iosStoreReplyOpenFailed)
  case "This server doesn’t have Insight available.": return text(.iosStoreInsightUnavailable)
  case "This service hasn’t confirmed shared conversations. Your current conversation and draft stay here.": return text(.iosStoreSharedUnconfirmed)
  case "This sign-in belongs to a different account. Your current account was kept.": return text(.iosStoreSignInOtherAccount)
  case "Too much quoted text for one Mac message. Choose fewer excerpts.": return text(.iosStoreTooManyQuotes)
  case "Tormie couldn’t finish this reply.": return text(.iosStoreTormieReplyFailed)
  case "Undo couldn’t be saved. The original is still waiting to send.": return text(.iosStoreUndoFailedOriginal)
  case "Undo couldn’t be saved. Your message is still waiting to send.": return text(.iosStoreUndoFailedMessage)
  case "The move to drafts couldn’t be saved. Sending is paused here. Try again before closing the app.": return text(.iosVoiceMoveFailed)
  case "Use at most twenty note references and attachments.": return text(.iosStoreMaxReferences)
  case "Video saved and synced.": return text(.iosStoreVideoSynced)
  case "Wait for the conversation to sync, then try again.": return text(.iosStoreWaitConversationSync)
  case "Wait for the current reply before sending another message.": return text(.iosStoreWaitCurrentReply)
  case "Your account was deleted. Some data on this device couldn’t be removed.": return text(.iosStoreAccountDeletedCleanup)
  case "Your changes couldn’t be saved. Keep this draft open and try again.": return text(.iosStoreChangesNotSaved)
  case "Your draft couldn’t be reopened. Local originals remain on this device.": return text(.iosStoreDraftReopenFailed)
  case "Your latest draft edit couldn’t be saved. Keep it open and try again.": return text(.iosStoreDraftEditNotSaved)
  case "Your latest writing couldn’t be saved on this device.": return text(.iosStoreWritingNotSaved)
  case "Your latest writing couldn’t be saved on this device. Keep the editor open and try again.": return text(.iosStoreWritingNotSavedRetry)
  case "Your message draft couldn’t be saved. Keep it open and try again.": return text(.iosStoreMessageDraftNotSaved)
  case "That photo couldn’t be opened. Your other draft items remain here.": return text(.iosStorePhotoOpenFailed)
  case "Your location wasn’t available. You can keep writing and try again.": return text(.iosLocUnavailable)
  case "Location access is off. Enable it in Settings to add a place.": return text(.iosLocAccessOff)
  case "Location is unavailable on this device.": return text(.iosLocDeviceUnavailable)
  case "A fresh location wasn’t available. Please try again.": return text(.iosLocNotFresh)
  case "Couldn’t find a place name. Tap location to try again.": return text(.iosLocPlaceNotFound)
  case "Your location couldn’t be read. Your writing is still here; try again when you’re ready.": return text(.iosLocReadFailed)
  case "Watch connection could not be refreshed. Existing recordings are kept.": return text(.iosWatchRefreshFailed)
  case "Watch access could not be closed. Open Tormie again to retry.": return text(.iosWatchCloseFailed)
  case "The Watch connection is waiting. Recording originals are kept.": return text(.iosWatchConnectionWaiting)
  case "Some older Watch originals need recovery. Other recordings can still sync.": return text(.iosWatchRecoveryNeeded)
  case "Watch originals are kept. Sync will retry when Tormie reconnects.": return text(.iosWatchKept)
  case "The guide couldn’t be reached. Try again to continue.": return text(.iosGuideUnreachable)
  case "The guide wasn’t updated. Your saved originals are safe. Try again.": return text(.iosGuideNotUpdated)
  case "Choose an original smaller than 30 MB.": return text(.iosMediaTooLarge)
  case "This draft belongs to another account.": return text(.iosMediaWrongOwner)
  case "The local original is unavailable. Your other draft items remain here.": return text(.iosMediaMissing)
  case "This file cannot be attached.": return text(.iosMediaUnsupported)
  case "This recording belongs to another account or service.": return text(.iosAudioDraftWrongOwner)
  case "A recording recovery entry could not be read. Its audio has not been removed.": return text(.iosAudioDraftReadFailed)
  case "This recording already has a pending save. Retry that saved version.": return text(.iosAudioDraftPending)
  case "The original recording is unavailable on this device.": return text(.iosAudioDraftMissing)
  case "Open the app to continue signing in.": return text(.iosAuthOpenApp)
  case "Sign-in could not open. Please try again.": return text(.iosAuthOpenFailed)
  case "The service could not complete this request. Try again.": return text(.iosNetRequestFailed)
  case "This Skill already has a different pinned version. Adjust its version explicitly in Agent access.": return text(.iosSetupPinnedVersionChanged)
  case "Suggested tools or Skills changed or could not be verified. Ask for a fresh setup or choose them manually.": return text(.iosSetupSuggestionChanged)
  default:
   let secure="Secure sign-in storage is unavailable (",secureEnd="). Your session has not been saved."
   if message.hasPrefix(secure),message.hasSuffix(secureEnd){
    let status=String(message.dropFirst(secure.count).dropLast(secureEnd.count))
    return text(.iosErrSecureStorage).replacingOccurrences(of:"{status}",with:status)
   }
   return message
  }
 }
}
