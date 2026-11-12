import SwiftUI

struct DeviceSettings: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.scenePhase) private var scenePhase
  @State private var data: DeviceSessionsResponse?
  @State private var boundSession = ""
  @State private var busy = false
  @State private var error: String?
  @State private var notice: String?
  @State private var confirmation: DeviceSignOut?
  private var sessionKey: String { store.serverAddress + "|" + store.userID + "|" + (store.session?.accessToken ?? "") }
  private var isBound: Bool { boundSession == sessionKey && store.session != nil }
  private var visibleData: DeviceSessionsResponse? { isBound ? data : nil }

  var body: some View {
    List {
      Section {
        Text("See where your account is signed in and when each device was last active.")
          .font(.subheadline).foregroundStyle(.secondary).listRowBackground(Color.clear)
      }
      if let value = visibleData {
        Section {
          ForEach(value.devices) { device in deviceRow(device) }
        } header: {
          Text("Signed-in devices · \(value.devices.count)")
        } footer: {
          Text("Online means this session contacted Tormie in the last 2 minutes. Background sync also counts. Each app or browser sign-in appears separately.")
        }
        if value.devices.contains(where: { !$0.current }) {
          Section {
            Button("Sign out other devices", role: .destructive) { confirmation = .others(boundSession) }
              .disabled(busy).accessibilityIdentifier("devices-sign-out-others")
          } footer: { Text("This device stays signed in.") }
        }
        Section {
          ForEach(value.recentSignIns) { device in
            VStack(alignment: .leading, spacing: 6) {
              Text(device.name).font(.subheadline.weight(.medium))
              Text(device.signInLabel).font(.caption).foregroundStyle(.secondary)
              Text("Signed in " + device.formattedDate(device.createdAt)).font(.caption).foregroundStyle(.secondary)
              if device.status == "signed_out" {
                Text("Signed out " + device.formattedDate(device.endedAt)).font(.caption).foregroundStyle(.secondary)
              } else if device.status == "expired" { Text("Session expired").font(.caption).foregroundStyle(.secondary) }
            }.padding(.vertical, 5)
          }
          if value.recentSignIns.isEmpty { Text("No sign-ins recorded in the last 30 days.").foregroundStyle(.secondary) }
        } header: { Text("Recent sign-ins") }
          footer: { Text("Last 30 days, up to 30 successful sign-ins. Older device details may not have been recorded.") }
      } else if busy {
        Section { HStack(spacing: 12) { ProgressView(); Text("Loading devices…") } }
      }
      if let error, isBound {
        Section {
          Text(error).font(.subheadline).foregroundStyle(.secondary)
          if visibleData != nil { Text("Showing the last device list. Current status is unavailable.").font(.caption).foregroundStyle(.secondary) }
          Button("Try again") { Task { await load() } }.disabled(busy)
        }
      }
      if let notice, isBound { Section { Text(notice).font(.subheadline).foregroundStyle(.secondary) } }
    }
    .navigationTitle("Devices").navigationBarTitleDisplayMode(.inline).tint(liveGreen)
    .accessibilityIdentifier("device-settings")
    .toolbar { ToolbarItem(placement: .topBarTrailing) {
      Button { Task { await load() } } label: { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel("Refresh devices").disabled(busy)
    } }
    .refreshable { await load() }
    .confirmationDialog(confirmation?.title ?? "Sign out device?", isPresented: Binding(
      get: { confirmation?.sessionKey == sessionKey && isBound }, set: { if !$0 { confirmation = nil } }
    ), titleVisibility: .visible, presenting: confirmation) { target in
      Button(target.action, role: .destructive) { Task { await signOut(target) } }
      Button("Cancel", role: .cancel) { confirmation = nil }
    } message: { target in
      Text(target.message)
    }
    .task(id: sessionKey) {
      boundSession = sessionKey; data = nil; error = nil; notice = nil; confirmation = nil; busy = false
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
        Text(device.name).font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
        if device.current { Text("This device").font(.caption.weight(.medium)).foregroundStyle(liveGreen) }
        HStack(spacing: 6) {
          Circle().fill(error == nil && device.status == "online" ? liveGreen : Color.secondary).frame(width: 5, height: 5)
          Text(error == nil ? device.statusLabel : "Status unavailable").font(.caption)
        }.foregroundStyle(.secondary)
        Text("Last active " + device.formattedDate(device.lastSeenAt)).font(.caption).foregroundStyle(.secondary)
        Text("Signed in " + device.formattedDate(device.createdAt)).font(.caption).foregroundStyle(.secondary)
        if !device.current {
          Button("Sign out", role: .destructive) { confirmation = .device(device,boundSession) }
            .font(.subheadline).frame(minHeight: 36).disabled(busy)
            .accessibilityLabel("Sign out " + device.name)
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
    }.padding(.vertical, 9)
  }
  private func load() async {
    guard !busy, isBound, let client = store.client, let owner = store.session?.user.id else { return }
    let key = boundSession; busy = true
    defer { if key == sessionKey { busy = false } }
    do {
      let response = try await client.deviceSessions()
      try response.validate(owner: owner)
      guard !Task.isCancelled, key == sessionKey else { return }
      data = response; error = nil
    } catch {
      guard !Task.isCancelled, key == sessionKey else { return }
      self.error = (error as? ServiceRequestError)?.status == 404 ? "Device information is unavailable on this service version." : "Devices could not be refreshed. Try again."
    }
  }
  private func signOut(_ target: DeviceSignOut) async {
    guard !busy, isBound, target.sessionKey == boundSession, let client = store.client else { return }
    let key = boundSession; busy = true; confirmation = nil; notice = nil
    do {
      switch target {
      case .others: try await client.signOutOtherDevices()
      case .device(let device,_): guard !device.current else { busy = false; return }; try await client.signOutDevice(device.id)
      }
      guard !Task.isCancelled, key == sessionKey else { return }
      notice = "Device sessions signed out. This device stays connected."; busy = false
      await load()
    } catch {
      guard !Task.isCancelled, key == sessionKey else { return }
      self.error = "Sign-out was not confirmed. Refresh the list before trying again."; busy = false
    }
  }
}

private enum DeviceSignOut {
  case others(String), device(DeviceSession,String)
  var sessionKey: String {switch self {case .others(let key):key;case .device(_,let key):key}}
  var title: String { switch self { case .others: "Sign out other devices?"; case .device(let device,_): "Sign out \(device.name)?" } }
  var action: String { switch self { case .others: "Sign out other devices"; case .device: "Sign out device" } }
  var message: String { switch self {
    case .others: "All other app and browser sessions will need to sign in again. This device stays signed in."
    case .device: "This session will lose access to your account and need to sign in again. This device stays signed in."
  } }
}
