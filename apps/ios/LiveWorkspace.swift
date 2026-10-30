import AuthenticationServices
import AVKit
import CryptoKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

let liveInk = Color(red: 0.145, green: 0.165, blue: 0.157)
let liveGreen = Color(red: 0.216, green: 0.353, blue: 0.294)
let liveSurface = Color(red: 0.961, green: 0.969, blue: 0.961)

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
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.45)
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.98 : 1)
      .animation(.spring(duration: 0.18, bounce: 0), value: configuration.isPressed)
      .sensoryFeedback(.impact(weight: .light), trigger: configuration.isPressed) { _, pressed in
        pressed && isEnabled
      }
  }
}

struct WorkspaceStateView: View {
  enum Kind { case empty, loading, error, notice }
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
    }
  }
  @ViewBuilder private var indicator: some View {
    if kind == .loading {
      ProgressView().tint(liveGreen).accessibilityHidden(true)
    } else {
      Image(systemName: symbol).font(compact ? .body : .largeTitle)
        .foregroundStyle(kind == .error ? Color(red: 0.55, green: 0.25, blue: 0.23) : liveGreen)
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
        Button(actionTitle, action: action).font(.body.weight(.semibold)).foregroundStyle(liveGreen)
          .frame(minHeight: 44).buttonStyle(TormiePressStyle())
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

struct LiveWorkspace: View {
  @State private var store = WorkspaceStore()
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  private var handoff: AnyTransition {
    if reduceMotion || reduceTransparency { return .opacity }
    return .modifier(
      active: AuthenticationHandoff(opacity: 0, blur: 4),
      identity: AuthenticationHandoff(opacity: 1, blur: 0))
  }
  var body: some View {
    ZStack {
      if store.session != nil {
        AccountWorkspace(store: store).id(store.state?.identity.storageKey).transition(handoff)
      } else {
        AccountSignIn(store: store).transition(handoff)
      }
    }
    .animation(reduceMotion ? .easeOut(duration: 0.16) : .spring(duration: 0.24, bounce: 0),
               value: store.session != nil)
    .sensoryFeedback(.success, trigger: store.session != nil) { _, signedIn in signedIn }
    .tint(liveGreen).preferredColorScheme(.light)
    .task { await store.configure() }
    .onChange(of: phase) { _, next in
      if next == .active, store.session != nil {
        Task { await store.resume() }
      } else if next == .background {
        store.pause()
      }
    }
  }
}
struct AccountSignIn: View {
  @Bindable var store: WorkspaceStore
  @State private var email = ""
  @State private var password = ""
  @State private var register = false
  @State private var showEmail = false
  @State private var appeared = false
  @State private var authenticating = false
  @State private var oauth = NativeOAuth()
  @FocusState private var focus: Field?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  private enum Field { case email, password }
  private var busy: Bool { store.busy || authenticating }
  private var providers: [String: Bool] { store.config?.auth.providers ?? [:] }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 32) {
          TormieCompanion(state: .wave, size: 104)
            .modifier(SignInEntrance(appeared: appeared, delay: 0, reduceMotion: reduceMotion))
          VStack(alignment: .leading, spacing: 12) {
            Text("Tormie").font(.largeTitle.weight(.semibold)).accessibilityAddTraits(.isHeader)
            Text("Leave something here.\nReturn to it together.").font(.title3)
              .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }.modifier(SignInEntrance(appeared: appeared, delay: 0.1, reduceMotion: reduceMotion))
          VStack(spacing: 16) {
            if store.config != nil {
              if providers["apple"] == true {
                AppleSignInControl(enabled: !busy, reduceMotion: reduceMotion) { signIn(provider: "apple") }
                  .frame(height: 52).accessibilityIdentifier("auth-apple")
              }
              if providers["google"] == true {
                Button("Continue with Google") { signIn(provider: "google") }
                  .font(.body.weight(.medium)).frame(maxWidth: .infinity, minHeight: 52)
                  .background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
                  .buttonStyle(TormiePressStyle()).disabled(busy).accessibilityIdentifier("auth-google")
              }
              if providers["email"] == true {
                DisclosureGroup(isExpanded: $showEmail) {
                  emailForm.padding(.top, 16)
                } label: {
                  Text("Continue with email").font(.body.weight(.medium)).frame(minHeight: 44)
                }.tint(liveGreen).disabled(busy)
              }
              if authenticating {
                WorkspaceStateView(kind: .loading, title: "Signing in…", compact: true)
              }
              if providers.values.allSatisfy({ !$0 }), store.error == nil {
                WorkspaceStateView(kind: .error, title: "Sign-in is unavailable",
                  message: "Please try again in a little while.", compact: true,
                  actionTitle: "Try again", action: { Task { await store.configure() } })
              }
            } else if store.busy {
              WorkspaceStateView(kind: .loading, title: "Getting ready…", compact: true)
            }
            if let error = store.error {
              WorkspaceStateView(kind: .error,
                title: store.config == nil ? "Couldn’t connect" : "Couldn’t sign in",
                message: signInMessage(error), compact: true,
                actionTitle: store.config == nil ? "Try again" : nil,
                action: store.config == nil ? { Task { await store.configure() } } : nil)
                .accessibilityIdentifier("auth-error")
            }
            if let notice = store.notice {
              WorkspaceStateView(kind: .notice, title: notice, compact: true)
            }
          }.modifier(SignInEntrance(appeared: appeared, delay: 0.2, reduceMotion: reduceMotion))
        }.padding(.horizontal, 24).padding(.top, 48).padding(.bottom, 32)
          .frame(maxWidth: 440).frame(maxWidth: .infinity)
      }.scrollDismissesKeyboard(.interactively).background(.white)
        .task { appeared = true }
    }
  }
  private var emailForm: some View {
    VStack(alignment: .leading, spacing: 12) {
      TextField("Email", text: $email).textContentType(.emailAddress).keyboardType(.emailAddress)
        .textInputAutocapitalization(.never).autocorrectionDisabled().focused($focus, equals: .email)
        .submitLabel(.next).onSubmit { focus = .password }
        .padding(16).background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityLabel("Email").accessibilityIdentifier("auth-email")
      SecureField("Password", text: $password).textContentType(register ? .newPassword : .password)
        .focused($focus, equals: .password).submitLabel(.go).onSubmit { submitEmail() }
        .padding(16).background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityLabel("Password").accessibilityIdentifier("auth-password")
      Button(action: submitEmail) {
        HStack(spacing: 10) {
          if store.busy { ProgressView().tint(.white) }
          Text(store.busy ? "Signing in…" : (register ? "Create account" : "Sign in"))
        }.font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 52)
          .background(liveGreen, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(.white)
      }.buttonStyle(TormiePressStyle()).disabled(busy || email.isEmpty || password.isEmpty)
        .accessibilityIdentifier("auth-submit")
      Button(register ? "Already have an account? Sign in" : "Create an account") {
        register.toggle()
        store.error = nil
      }.font(.subheadline).foregroundStyle(liveGreen).frame(maxWidth: .infinity, minHeight: 44)
        .buttonStyle(TormiePressStyle())
    }
  }
  private func submitEmail() {
    guard !busy, !email.isEmpty, !password.isEmpty else { return }
    focus = nil
    Task {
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
        guard let url = URL(string: store.serverAddress) else { throw WorkspaceError.invalidServer }
        let code = try await oauth.code(baseURL: url, provider: provider)
        await store.exchange(code: code)
      } catch {
        let failure = error as NSError
        if failure.domain != ASWebAuthenticationSessionErrorDomain || failure.code != 1 {
          store.error = "Sign-in didn’t finish. Please try again."
        }
      }
    }
  }
  private func signInMessage(_ error: String) -> String {
    if store.config == nil { return "Tormie couldn’t connect. Please try again in a moment." }
    if error == WorkspaceError.notAuthenticated.localizedDescription {
      return "Check your sign-in details and try again."
    }
    // Account/linking explanations are allowed here when they are the actual error.
    if error.contains("http") || error.contains("JSON") || error.contains("server address") {
      return "Sign-in didn’t finish. Please try again."
    }
    return error
  }
}
private struct SignInEntrance: ViewModifier {
  let appeared: Bool
  let delay: Double
  let reduceMotion: Bool
  func body(content: Content) -> some View {
    content.opacity(appeared ? 1 : 0).offset(y: appeared || reduceMotion ? 0 : 12)
      .animation(reduceMotion ? .easeOut(duration: 0.16)
        : .spring(duration: 0.24, bounce: 0).delay(delay), value: appeared)
  }
}
private enum WorkspaceSheet: String, Identifiable {
  case capture, attachment, voice, settings, search
  var id: String { rawValue }
}
// Gesture accumulation is deliberately unobserved. Only visible state changes
// invalidate the workspace, not every point of a reading gesture.
@MainActor private final class ReadingControlsTracker {
  var dock = DockPolicy()
  var header = DockPolicy()
}
struct AccountWorkspace: View {
  @Bindable var store: WorkspaceStore
  @State private var tab = 0
  @State private var sheet: WorkspaceSheet?
  @State private var controls = ReadingControlsTracker()
  @State private var dockCollapsed = false
  @State private var headerCollapsed = false
  @Namespace private var captureGlass
  @State private var reading = false
  @State private var atStart = true
  @State private var restoreDock: Task<Void, Never>?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  private var captureCollapsed: Bool { dockCollapsed && !voiceOver }
  private var compactVoice: Bool { captureCollapsed || typeSize >= .xxxLarge }
  private var navigationHidden: Bool { tab == 0 && headerCollapsed && !voiceOver && !reduceMotion }
  var body: some View {
    NavigationStack {
      TabView(selection: $tab) {
        LiveRecords(store: store,
          onReference: reference,
          onOpen: { record in Task { await store.open(record) } },
          onScrollGeometry: scrollGeometry,
          onScrollActivity: scrollActivity)
          .overlay(alignment: .bottom) { captureDock.padding(.bottom, 8) }
          .tag(0).accessibilityIdentifier("workspace-records")
        LiveConversation(store: store, isActive: tab == 1)
          .safeAreaInset(edge: .bottom, spacing: 0) {
            LiveMessageComposer(store: store).padding(.vertical, 8)
          }.tag(1).accessibilityIdentifier("workspace-conversation")
      }.tabViewStyle(.page(indexDisplayMode: .never))
        .navigationTitle("Tormie").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .topBarLeading) {
            Menu {
              Button("Account", systemImage: "person.crop.circle") { sheet = .settings }
              Button("Search records", systemImage: "magnifyingglass") { sheet = .search }
              Button("Refresh", systemImage: "arrow.clockwise") { Task { await store.refresh() } }
            } label: {
              Image(systemName: "line.3.horizontal")
            }.accessibilityLabel("Open menu")
          }
          ToolbarItem(placement: .principal) {
            Button { sheet = .settings } label: {
              HStack(spacing: 8) {
                TormieMark(size: 26)
                Text("Tormie").font(.headline.weight(.semibold)).foregroundStyle(liveInk)
              }.frame(minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("Tormie, open account settings")
              .accessibilityValue(tab == 0 ? "Records" : "Conversation")
          }
          ToolbarItem(placement: .topBarTrailing) {
            Button { changePage(tab == 0 ? 1 : 0) } label: {
              Image(systemName: tab == 0 ? "bubble.left.and.bubble.right" : "rectangle.stack")
            }.accessibilityLabel(tab == 0 ? "Open conversation" : "Back to records")
          }
        }
        .toolbarVisibility(navigationHidden ? .hidden : .visible, for: .navigationBar)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: navigationHidden)
    }.sheet(item: $sheet) { item in
      switch item {
      case .capture:
        LiveCaptureSheet(store: store).presentationDetents([.medium, .large])
      case .attachment:
        LiveCaptureSheet(store: store, startWithAttachment: true).presentationDetents([.medium, .large])
      case .voice: LiveVoiceSheet(store: store)
      case .settings: LiveSettings(store: store)
      case .search:
        LiveSearch(store: store, onSelect: { record in
          sheet = nil
          reference(record)
        })
      }
    }
    .sheet(item: $store.selectedRecord) { record in LiveRecordDetail(store: store, record: record) }
    .onChange(of: tab) { _, _ in restoreDock?.cancel(); restoreControls() }
    .onChange(of: store.referenceSelectionRevision) { _, _ in changePage(1) }
    .onChange(of: voiceOver) { _, _ in restoreControls() }
    .onDisappear { restoreDock?.cancel() }
  }
  private var captureDock: some View {
    GlassEffectContainer(spacing: 20) {
      HStack(spacing: 20) {
        if !captureCollapsed {
          Button { sheet = .capture } label: {
            Image(systemName: "keyboard").font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
              .foregroundStyle(liveInk).frame(width: 52, height: 52)
              .glassEffect(.regular.interactive(), in: .capsule)
              .glassEffectID("capture.write", in: captureGlass)
              .glassEffectTransition(reduceMotion ? .identity : .matchedGeometry)
          }.buttonStyle(TormiePressStyle()).accessibilityLabel("Write a record")
        }
        Button {
          controls.dock.restore()
          applyControls()
          sheet = .voice
        } label: {
          HStack(spacing: 10) {
            Image(systemName: "mic.fill").font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            if !compactVoice { Text("Record").font(.body.weight(.medium)).transition(.opacity) }
          }.foregroundStyle(.white).padding(.horizontal, compactVoice ? 0 : 24)
            .frame(minWidth: compactVoice ? 52 : 132, minHeight: 52)
            .glassEffect(.regular.tint(liveGreen).interactive(), in: .capsule)
            .glassEffectID("capture.voice", in: captureGlass)
            .glassEffectTransition(reduceMotion ? .identity : .matchedGeometry)
        }.buttonStyle(TormiePressStyle()).accessibilityLabel("Record original audio")
        if !captureCollapsed {
          Button { sheet = .attachment } label: {
            Image(systemName: "plus").font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
              .foregroundStyle(liveInk).frame(width: 52, height: 52)
              .glassEffect(.regular.interactive(), in: .capsule)
              .glassEffectID("capture.attachment", in: captureGlass)
              .glassEffectTransition(reduceMotion ? .identity : .matchedGeometry)
          }.buttonStyle(TormiePressStyle()).accessibilityLabel("Attach a photo, video or file")
        }
      }.padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 60)
    }.animation(reduceMotion ? nil : .spring(duration: 0.3, bounce: 0.08), value: captureCollapsed)
  }
  private func applyControls() {
    if dockCollapsed != controls.dock.collapsed { dockCollapsed = controls.dock.collapsed }
    if headerCollapsed != controls.header.collapsed { headerCollapsed = controls.header.collapsed }
  }
  private func restoreControls() {
    controls.dock.restore()
    controls.header.restore()
    applyControls()
  }
  private func scrollGeometry(_ old: ReadingScrollMetrics, _ new: ReadingScrollMetrics) {
    if new.offset.isFinite, atStart != (new.offset < 20) { atStart = new.offset < 20 }
    guard reading, tab == 0, !voiceOver else { return }
    guard let movement = new.movement(since: old) else {
      controls.dock.resetTravel()
      controls.header.resetTravel()
      return
    }
    controls.dock.move(from: movement.from, to: movement.to)
    controls.header.move(from: movement.from, to: movement.to)
    applyControls()
  }
  private func changePage(_ next: Int) {
    guard tab != next else { return }
    if reduceMotion { restoreControls(); tab = next }
    else { withAnimation { restoreControls(); tab = next } }
  }
  private func reference(_ record: ServiceRecord) {
    store.referenceRecord(record)
    changePage(1)
  }
  private func scrollActivity(_ active: Bool) {
    reading = active
    restoreDock?.cancel()
    guard !active else { return }
    restoreDock = Task {
      do { try await Task.sleep(for: .milliseconds(1100)) } catch { return }
      guard !Task.isCancelled, !reading else { return }
      controls.dock.restore()
      if atStart { controls.header.restore() }
      applyControls()
    }
  }
}
struct WorkspaceStatus: View {
  @Bindable var store: WorkspaceStore
  var showError = true
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if showError, let error = store.error {
        WorkspaceStateView(kind: .error, title: "Couldn’t update right now", message: error,
          compact: true, actionTitle: "Try again", action: { Task { await store.refresh() } })
      } else if let notice = store.notice,
        !["Up to date", "Checking for changes…", "Syncing earlier changes…"].contains(notice) {
        WorkspaceStateView(kind: .notice, title: notice, compact: true)
      }
      if !store.pending.isEmpty || !store.pendingMessages.isEmpty {
        Label("Saved here · waiting to sync", systemImage: "arrow.triangle.2.circlepath")
          .font(.footnote).foregroundStyle(.secondary)
      }
    }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .contain)
  }
}
struct LiveRecords: View {
  @Bindable var store: WorkspaceStore
  var onReference: (ServiceRecord) -> Void
  var onOpen: (ServiceRecord) -> Void
  var onScrollGeometry: (ReadingScrollMetrics, ReadingScrollMetrics) -> Void = { _, _ in }
  var onScrollActivity: (Bool) -> Void = { _ in }
  @Environment(\.calendar) private var calendar
  @Environment(\.timeZone) private var timeZone

  private struct DayGroup: Identifiable {
    let date: Date?
    let records: [ServiceRecord]
    var id: String { date.map { String($0.timeIntervalSinceReferenceDate) } ?? "undated" }
  }
  private var dayGroups: [DayGroup] {
    var localCalendar = calendar
    localCalendar.timeZone = timeZone
    var days: [Date: [ServiceRecord]] = [:]
    var undated: [ServiceRecord] = []
    for record in store.records {
      if let date = LiveRecordRow.capturedDate(record.capturedAt) {
        days[localCalendar.startOfDay(for: date), default: []].append(record)
      } else {
        undated.append(record)
      }
    }
    var groups = days.keys.sorted(by: >).map { day in
      DayGroup(date: day, records: days[day] ?? [])
    }
    if !undated.isEmpty { groups.append(DayGroup(date: nil, records: undated)) }
    return groups
  }
  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 9, pinnedViews: [.sectionHeaders]) {
        WorkspaceStatus(store: store, showError: !store.records.isEmpty || !store.pending.isEmpty)
        if !store.pending.isEmpty {
          Section {
            ForEach(store.pending) { capture in
              VStack(alignment: .leading, spacing: 8) {
                Text(capture.text.isEmpty ? "Attachment" : capture.text).font(.body)
                  .foregroundStyle(liveInk).textSelection(.enabled)
                Label("Saved on this device · waiting to sync", systemImage: "clock")
                  .font(.caption).foregroundStyle(.secondary)
              }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(red: 0.969, green: 0.969, blue: 0.961), in: RoundedRectangle(cornerRadius: 16))
                .overlay {
                  RoundedRectangle(cornerRadius: 16)
                    .stroke(Color(red: 0.90, green: 0.90, blue: 0.89), lineWidth: 0.5)
                }
            }
          } header: { dateHeader(nil, pending: true) }
        }
        ForEach(dayGroups) { group in
          Section {
            ForEach(group.records) { record in
              LiveRecordRow(
                record: record, client: store.client, identity: store.state?.identity,
                onReference: { onReference(record) }, onOpen: { onOpen(record) })
            }
          } header: { dateHeader(group.date) }
        }
        if store.nextRecordCursor != nil {
          Button {
            Task { await store.loadMoreRecords() }
          } label: {
            HStack {
              Spacer()
              if store.loadingRecords { ProgressView() } else { Text("Load earlier records") }
              Spacer()
            }.frame(minHeight: 48)
          }.disabled(store.loadingRecords).task { await store.loadMoreRecords() }
        }
      }.padding(.horizontal, 14).padding(.bottom, 18)
    }.contentMargins(.bottom, 88, for: .scrollContent)
      .onScrollGeometryChange(for: ReadingScrollMetrics.self, of: {
      ReadingScrollMetrics(
        offset: Double($0.contentOffset.y + $0.contentInsets.top),
        topInset: Double($0.contentInsets.top), bottomInset: Double($0.contentInsets.bottom),
        viewportHeight: Double($0.containerSize.height), contentHeight: Double($0.contentSize.height))
    }) { old, new in
      onScrollGeometry(old, new)
    }.onScrollPhaseChange { _, phase in
      onScrollActivity(phase == .interacting || phase == .decelerating)
    }.overlay {
      if store.records.isEmpty && store.pending.isEmpty {
        if store.refreshing || (!store.hasLoadedWorkspace && store.error == nil) {
          WorkspaceStateView(kind: .loading, title: "Opening your records…")
        } else if let error = store.error {
          WorkspaceStateView(kind: .error, title: "Couldn’t open your records", message: error,
            actionTitle: "Try again", action: { Task { await store.refresh() } })
        } else {
          WorkspaceStateView(kind: .empty, title: "Your originals belong here",
            message: "Write a thought or keep a voice recording.")
        }
      }
    }.refreshable { await store.refresh() }.scrollDismissesKeyboard(.interactively)
      .background(Color(.systemBackground))
  }
  private func dateHeader(_ date: Date?, pending: Bool = false) -> some View {
    HStack {
      if pending {
        Text("Waiting to sync")
      } else if let date {
        Text(date, format: .dateTime.weekday(.wide).month(.wide).day().year())
      } else {
        Text("Date unavailable")
      }
      Spacer(minLength: 0)
    }.font(.caption).foregroundStyle(.secondary).padding(.horizontal, 3)
      .padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
      .background(Color(.systemBackground))
  }
}
struct LiveRecordRow: View {
  let record: ServiceRecord
  var client: ServiceClient? = nil
  var identity: WorkspaceIdentity? = nil
  var onReference: () -> Void
  var onOpen: () -> Void

  private static let fractionalDate: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()
  private static let wholeDate = ISO8601DateFormatter()
  fileprivate static func capturedDate(_ timestamp: String) -> Date? {
    fractionalDate.date(from: timestamp) ?? wholeDate.date(from: timestamp)
  }
  private var attachmentName: String {
    if let assets = record.assets, let first = assets.first {
      let name = first.filename ?? "Original attachment"
      return assets.count > 1 ? name + " · \(assets.count) attachments" : name
    }
    switch record.kind {
    case "audio": return "Original audio"
    case "image", "photo": return "Original photo"
    case "video": return "Original video"
    default: return "Original file"
    }
  }
  private var attachmentSymbol: String {
    switch record.kind {
    case "audio": "mic"
    case "image", "photo": "photo"
    case "video": "video"
    default: "paperclip"
    }
  }
  private var hasAttachment: Bool { record.kind != "text" || !(record.assets ?? []).isEmpty }
  private var imageAsset: ServiceAsset? {
    record.assets?.first { $0.mimeType?.lowercased().hasPrefix("image/") == true }
  }
  var body: some View {
    Button(action: onReference) {
      VStack(alignment: .leading, spacing: 8) {
        HStack(alignment: .firstTextBaseline) {
          if let date = Self.capturedDate(record.capturedAt) {
            Text(date, style: .time).monospacedDigit()
          } else {
            Text("Time unavailable")
          }
          Spacer(minLength: 0)
          if record.bodyIsDerivedTranscript { Text("Derived transcript") }
        }.font(.caption2).foregroundStyle(.secondary)
        if let imageAsset {
          if record.text.isEmpty {
            LiveImagePreview(client: client, identity: identity, asset: imageAsset, height: 180)
          } else {
            HStack(alignment: .center, spacing: 12) {
              recordText
              LiveImagePreview(client: client, identity: identity, asset: imageAsset,
                height: 76, compact: true).frame(width: 96)
            }
          }
        } else if !record.text.isEmpty { recordText }
        if hasAttachment && imageAsset == nil {
          Label(attachmentName, systemImage: attachmentSymbol)
            .font(record.text.isEmpty ? .body : .caption)
            .foregroundStyle(record.text.isEmpty ? .primary : .secondary)
            .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
        }
      }.foregroundStyle(liveInk).padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(Color(red: 0.969, green: 0.969, blue: 0.961), in: RoundedRectangle(cornerRadius: 16))
        .overlay {
          RoundedRectangle(cornerRadius: 16)
            .stroke(Color(red: 0.90, green: 0.90, blue: 0.89), lineWidth: 0.5)
        }
        .contentShape(RoundedRectangle(cornerRadius: 16))
    }.buttonStyle(TormiePressStyle())
      .contextMenu {
        Button("View original and versions", systemImage: "doc.text", action: onOpen)
        Button("Reference in conversation", systemImage: "quote.bubble", action: onReference)
        Button("Copy original", systemImage: "doc.on.doc") {
          UIPasteboard.general.string = record.text
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityAddTraits(.isButton)
      .accessibilityLabel(
        (record.bodyIsDerivedTranscript ? "Derived transcript, " : "Record, ")
          + (record.text.isEmpty ? attachmentName : record.text))
      .accessibilityHint("Tap to reference in the conversation. Touch and hold for the full original and actions.")
      .accessibilityAction(named: Text("View original and versions"), onOpen)
      .accessibilityAction(named: Text("Reference in conversation"), onReference)
      .accessibilityAction(named: Text("Copy original")) { UIPasteboard.general.string = record.text }
  }
  private var recordText: some View {
    Text(record.text).font(.body).lineSpacing(3).lineLimit(4)
      .foregroundStyle(liveInk).frame(maxWidth: .infinity, alignment: .leading)
  }

}
private func displayTime(_ iso: String) -> String {
  let start = iso.index(iso.startIndex, offsetBy: min(11, iso.count))
  let end = iso.index(start, offsetBy: min(5, iso.distance(from: start, to: iso.endIndex)))
  return String(iso[start..<end])
}

private struct SourcePresentation: Identifiable {
  let reference: SourceReference
  let originID: String
  var id: String { originID }
}
@MainActor private final class ConversationScrollTracker {
  var policy = ChatFollowPolicy()
  var interactionRevision = 0
  var active = false
}
private struct ConversationViewport: Equatable {
  let bottomDistance: Double
  let height: Double
  let contentHeight: Double
}
struct LiveConversation: View {
  @Bindable var store: WorkspaceStore
  var isActive = true
  @State private var tracker = ConversationScrollTracker()
  @State private var position = ScrollPosition(edge: .bottom)
  @State private var source: SourcePresentation?
  @Namespace private var sourceZoom
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 14) {
        WorkspaceStatus(store: store, showError: !store.messages.isEmpty || !store.pendingMessages.isEmpty)
        if store.nextMessageCursor != nil {
          Button("Load older messages") {
            let anchor = store.messages.first?.id
            let owner = store.state?.identity
            let interaction = tracker.interactionRevision
            tracker.policy.pause()
            Task {
              await store.loadOlderMessages()
              guard tracker.active, tracker.interactionRevision == interaction,
                store.state?.identity == owner, let anchor,
                store.messages.first?.id != anchor,
                store.messages.contains(where: { $0.id == anchor }) else { return }
              position.scrollTo(id: anchor, anchor: .top)
            }
          }.frame(maxWidth: .infinity, minHeight: 44).disabled(store.loadingMessages)
        }
        ForEach(store.messages) { message in
          LiveMessageBubble(store: store, message: message, sourceZoom: sourceZoom,
            onSource: { reference in
              source = SourcePresentation(reference: reference,
                originID: "message:" + message.id + ":" + reference.contextKey)
            }).id(message.id)
        }
        ForEach(store.pendingMessages) { message in
          VStack(alignment: .trailing, spacing: 6) {
            Text(message.text).padding(14).background(
              liveSurface, in: RoundedRectangle(cornerRadius: 17))
            ForEach(message.sources) { ref in
              Button {
                source = SourcePresentation(reference: ref,
                  originID: "pending:" + message.id.uuidString + ":" + ref.contextKey)
              } label: {
                ReferencePreviewContent(store: store, reference: ref)
                  .padding(12).background(liveSurface, in: RoundedRectangle(cornerRadius: 13))
              }.buttonStyle(TormiePressStyle())
                .matchedTransitionSource(
                  id: "pending:" + message.id.uuidString + ":" + ref.contextKey, in: sourceZoom)
                .accessibilityLabel("Open pending message source, version \(ref.version). " + ref.quote)
            }
            Text(store.savingMessage && store.pendingMessages.last?.id == message.id
              ? "Saving on this device…" : "Saved here · waiting to send")
              .font(.caption).foregroundStyle(.secondary)
          }.frame(maxWidth: .infinity, alignment: .trailing).id(message.id.uuidString)
        }
        ForEach(store.runDrafts.keys.sorted(), id: \.self) { id in
          VStack(alignment: .leading, spacing: 8) {
            Text("Tormie · replying").font(.caption).foregroundStyle(.secondary)
            Text(store.runDrafts[id] ?? "").font(.body).lineSpacing(4).textSelection(.enabled)
          }.padding(14).background(Color(white: 0.97), in: RoundedRectangle(cornerRadius: 17))
            .padding(.trailing, 38)
        }
        if !store.activeRuns.isEmpty {
          HStack(spacing: 9) {
            ProgressView().tint(liveGreen)
            Text("Tormie is replying…").font(.footnote).foregroundStyle(.secondary)
          }.padding(.vertical, 8)
        }
        if store.config?.capabilities.ai != true, !store.messages.isEmpty {
          Text("Tormie can’t reply right now. Your messages are still saved.")
            .font(.footnote).foregroundStyle(.secondary)
        }
        Color.clear.frame(height: 1).id("bottom")
      }.scrollTargetLayout().padding(.horizontal, 18).padding(.vertical, 16)
    }
    .scrollPosition($position)
    .defaultScrollAnchor(.bottom, for: .initialOffset)
    .defaultScrollAnchor(.bottom, for: .alignment)
    .defaultScrollAnchor(nil, for: .sizeChanges)
    .scrollDismissesKeyboard(.interactively)
    .overlay {
      if store.messages.isEmpty && store.pendingMessages.isEmpty && store.activeRuns.isEmpty {
        if store.refreshing || (!store.hasLoadedWorkspace && store.error == nil) {
          WorkspaceStateView(kind: .loading, title: "Opening your conversation…")
        } else if let error = store.error {
          WorkspaceStateView(kind: .error, title: "Couldn’t open your conversation", message: error,
            actionTitle: "Try again", action: { Task { await store.refresh() } })
        } else {
          WorkspaceStateView(kind: .empty, title: "A conversation to return to",
            message: store.config?.capabilities.ai == true
              ? "Send a message when you want to talk. A referenced record stays unsent until you choose."
              : "Your messages are saved here. Tormie can’t reply right now.")
        }
      }
    }
    .onScrollGeometryChange(for: ConversationViewport.self, of: {
      ConversationViewport(bottomDistance: max(0, Double($0.contentSize.height - $0.contentOffset.y
        - $0.containerSize.height + $0.contentInsets.bottom)), height: Double($0.containerSize.height),
        contentHeight: Double($0.contentSize.height))
    }) { old, new in
      tracker.policy.geometry(distance: new.bottomDistance)
      if old.height != new.height || old.contentHeight != new.contentHeight {
        if tracker.policy.mayFollow { position.scrollTo(edge: .bottom) }
      }
    }
    .onScrollPhaseChange { old, phase in
      let touching = phase == .tracking || phase == .interacting
      let wasTouching = old == .tracking || old == .interacting
      if touching && !wasTouching { tracker.interactionRevision &+= 1 }
      tracker.policy.userPhase(scrolling: touching || phase == .decelerating)
    }
    .onAppear { tracker.active = isActive }
    .onChange(of: isActive) { _, active in
      tracker.active = active
      if active { followTail() }
      if !active {
        tracker.policy.userPhase(scrolling: false)
        tracker.interactionRevision &+= 1
      }
    }
    .onDisappear {
      tracker.policy.userPhase(scrolling: false)
      tracker.active = false
      tracker.interactionRevision &+= 1
    }
    .onChange(of: store.replyRevision) { _, _ in followTail() }
    .onChange(of: store.messages.last?.id) { _, _ in followTail() }
    .onChange(of: store.pendingMessages.count) { old, new in
      if new > old {
        tracker.interactionRevision &+= 1
        tracker.policy.resume()
        position.scrollTo(edge: .bottom)
      }
    }
    .sheet(item: $source) { selected in
      if reduceMotion {
        LiveSourceSheet(store: store, source: selected.reference,
          referencedAssets: store.referenceAssets(for: selected.reference))
      } else {
        LiveSourceSheet(store: store, source: selected.reference,
          referencedAssets: store.referenceAssets(for: selected.reference))
          .navigationTransition(.zoom(sourceID: selected.originID, in: sourceZoom))
      }
    }
  }
  private func followTail() {
    if tracker.policy.mayFollow { position.scrollTo(edge: .bottom) }
  }
}
extension SourceReference: Identifiable { var id: String { contextKey } }

/// A source stays a source: never render a selected original as a sent message.
private struct ReferencePreviewContent: View {
  @Bindable var store: WorkspaceStore
  let reference: SourceReference
  var draft = false
  var compact = false
  private var assets: [ServiceAsset] { store.referenceAssets(for: reference) }
  private var image: ServiceAsset? {
    assets.first { $0.mimeType?.lowercased().hasPrefix("image/") == true }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(draft ? "Reference · version \(reference.version) · not sent"
                 : "From your record · version \(reference.version)")
        .font(.caption.weight(.medium)).foregroundStyle(.secondary)
      if compact {
        HStack(alignment: .center, spacing: 12) {
          if let image {
            LiveImagePreview(client: store.client, identity: store.state?.identity, asset: image,
              height: 64, compact: true).frame(width: 72)
          } else if let first = assets.first {
            Image(systemName: first.mimeType?.hasPrefix("audio/") == true ? "waveform" : "doc")
              .font(.title3).foregroundStyle(liveGreen).frame(width: 44, height: 52)
          }
          referenceWords
        }
      } else {
        if let image {
          LiveImagePreview(client: store.client, identity: store.state?.identity, asset: image, height: 152)
        }
        referenceWords
        if image == nil, let name = assets.first?.filename {
          Label(name, systemImage: "paperclip").font(.caption).foregroundStyle(.secondary).lineLimit(2)
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
  private var referenceWords: some View {
    Text(reference.quote.isEmpty ? (assets.first?.filename ?? "Original attachment") : reference.quote)
      .font(.footnote).lineSpacing(3).lineLimit(compact ? 2 : 3)
      .foregroundStyle(liveInk).frame(maxWidth: .infinity, alignment: .leading)
  }
}
struct LiveMessageBubble: View {
  @Bindable var store: WorkspaceStore
  let message: ServiceMessage
  let sourceZoom: Namespace.ID
  var onSource: (SourceReference) -> Void
  private var fromUser: Bool { message.role == "user" }
  var body: some View {
    HStack(alignment: .bottom, spacing: 8) {
      if fromUser { Spacer(minLength: 38) }
      VStack(alignment: .leading, spacing: 8) {
        if !fromUser {
          HStack(spacing: 6) {
            TormieMark(size: 26)
            Text("Tormie").font(.caption.weight(.medium)).foregroundStyle(.secondary)
          }
        }
        Text(message.text).font(.body).lineSpacing(4).textSelection(.enabled)
          .accessibilityLabel(fromUser ? "You: " + message.text : message.text)
        if let sources = message.sources {
          ForEach(sources) { ref in
            Button { onSource(ref) } label: {
              ReferencePreviewContent(store: store, reference: ref)
                .padding(12).background(Color.white.opacity(0.7), in: RoundedRectangle(cornerRadius: 13))
            }.buttonStyle(TormiePressStyle())
              .matchedTransitionSource(id: "message:" + message.id + ":" + ref.contextKey, in: sourceZoom)
              .accessibilityLabel("Open source, version \(ref.version). " + ref.quote)
          }
        }
        Text(displayTime(message.createdAt)).font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
      }.padding(14).background(
        fromUser ? liveSurface : Color(white: 0.97), in: RoundedRectangle(cornerRadius: 17))
      if !fromUser { Spacer(minLength: 38) }
    }.accessibilityElement(children: .contain)
  }
}
struct LiveMessageComposer: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var source: SourcePresentation?
  @Namespace private var sourceZoom
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let reference = store.reference {
        HStack(alignment: .center, spacing: 4) {
          Button {
            source = SourcePresentation(reference: reference, originID: "draft:" + reference.contextKey)
          } label: {
            ReferencePreviewContent(store: store, reference: reference, draft: true, compact: true)
          }.buttonStyle(TormiePressStyle())
            .matchedTransitionSource(id: "draft:" + reference.contextKey, in: sourceZoom)
            .accessibilityLabel("Open unsent reference, version \(reference.version). " + reference.quote)
          Button { store.clearReference() } label: {
            Image(systemName: "xmark").frame(width: 44, height: 44)
          }.accessibilityLabel("Remove unsent reference")
        }.padding(12).background(liveSurface, in: RoundedRectangle(cornerRadius: 14))
          .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 6)))
      }
      HStack(alignment: .bottom, spacing: 10) {
        TextField(typeSize.isAccessibilitySize ? "Message" : "Message Tormie",
          text: $store.messageDraft, axis: .vertical)
          .lineLimit(1...(typeSize.isAccessibilitySize ? 2 : 6))
          .padding(.vertical, 12).padding(.leading, 6)
          .accessibilityLabel("Message Tormie").accessibilityIdentifier("message-draft")
        Button { Task { await store.sendMessage() } } label: {
          Group {
            if store.savingMessage { ProgressView().tint(.white) }
            else {
              Image(systemName: "arrow.up").font(.body.weight(.semibold))
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
          }.frame(width: 46, height: 46)
            .background(liveGreen, in: Circle()).foregroundStyle(.white)
        }.buttonStyle(TormiePressStyle())
          .disabled(store.savingMessage || store.messageDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          .accessibilityLabel(store.savingMessage ? "Saving message" : "Send message")
          .accessibilityIdentifier("message-send")
      }
    }.padding(10).glassEffect(.regular.interactive(), in: .rect(cornerRadius: 24))
      .padding(.horizontal, 14)
      .animation(reduceMotion ? .easeOut(duration: 0.16) : .spring(duration: 0.24, bounce: 0),
        value: store.reference?.contextKey)
      .sheet(item: $source) { selected in
        if reduceMotion {
          LiveSourceSheet(store: store, source: selected.reference,
            referencedAssets: store.referenceAssets(for: selected.reference))
        } else {
          LiveSourceSheet(store: store, source: selected.reference,
            referencedAssets: store.referenceAssets(for: selected.reference))
            .navigationTransition(.zoom(sourceID: selected.originID, in: sourceZoom))
        }
      }
  }
}
