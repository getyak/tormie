import Cocoa
import ServiceManagement
import WebKit
#if canImport(Sparkle)
import Sparkle
#endif

extension AppDelegate {
    func addMacControls(to menu: NSMenu, help: NSMenu) {
        #if canImport(Sparkle)
        if InstallationPolicy.isInstalled(Bundle.main.bundleURL) {
            let check = menu.addItem(withTitle: "Check for Updates…", action: #selector(checkForMacUpdates(_:)), keyEquivalent: "")
            check.target = self
            let downloads = help.addItem(withTitle: "Mac Downloads & Release Notes", action: #selector(showMacDownloads), keyEquivalent: "")
            downloads.target = self
            macUpdater = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: self, userDriverDelegate: nil)
            let timer = Timer.scheduledTimer(timeInterval: 60, target: self,
                                             selector: #selector(periodicMacUpdateCheck(_:)), userInfo: nil, repeats: true)
            timer.tolerance = 10
            DispatchQueue.main.async { [weak self] in self?.checkMacUpdateAvailability() }
        }
        #endif

        if InstallationPolicy.isInstalled(Bundle.main.bundleURL) {
            let login = menu.addItem(withTitle: "Open at Login", action: #selector(toggleOpenAtLogin), keyEquivalent: "")
            login.target = self
        }
    }

    @objc private func toggleOpenAtLogin() {
        let service = SMAppService.mainApp
        do {
            switch service.status {
            case .enabled:
                try service.unregister()
            case .notRegistered, .notFound:
                try service.register()
                if service.status != .enabled { showLoginItemApproval() }
            case .requiresApproval:
                showLoginItemApproval()
            default:
                showMacNotice("Open at Login is unavailable", detail: "Open Tormie from Applications and try again.")
            }
        } catch {
            if service.status == .notFound || service.status == .requiresApproval {
                showLoginItemApproval()
            } else {
                showMacNotice("Couldn’t change Open at Login", detail: error.localizedDescription)
            }
        }
    }

    private func showLoginItemApproval() {
        let alert = NSAlert()
        alert.messageText = "Allow Tormie to open at login"
        alert.informativeText = "Review Tormie in System Settings → Login Items & Extensions. If it isn’t listed, add it under Open at Login."
        alert.addButton(withTitle: "Open System Settings")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { reply in
            if reply == .alertFirstButtonReturn { SMAppService.openSystemSettingsLoginItems() }
        }
    }

    private func showMacNotice(_ title: String, detail: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window)
    }
}

extension AppDelegate: NSMenuItemValidation {
    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(openNotesSearch) { return canOpenNotesSearch }
        if item.action == #selector(undoEditing) { return canApplyEditingHistory(redo: false) }
        if item.action == #selector(redoEditing) { return canApplyEditingHistory(redo: true) }
        if item.action == #selector(toggleOpenAtLogin) {
            let status = SMAppService.mainApp.status
            item.state = status == .enabled ? .on : .off
            item.title = status == .requiresApproval ? "Allow Open at Login…" : "Open at Login"
            return true
        }
        #if canImport(Sparkle)
        if item.action == #selector(checkForMacUpdates(_:)) {
            item.title = pendingMacUpdate == nil ? "Check for Updates…" : "Install Downloaded Update…"
            return !preparingMacUpdate && (pendingMacUpdate != nil || macUpdater?.updater.canCheckForUpdates == true)
        }
        #endif
        return true
    }
}

#if canImport(Sparkle)
extension AppDelegate: SPUUpdaterDelegate {
    private static let macUpdateCheckInterval: TimeInterval = 30 * 60

    @objc private func periodicMacUpdateCheck(_ timer: Timer) {
        checkMacUpdateAvailability()
    }

    func checkMacUpdateAvailability() {
        guard let updater = macUpdater?.updater, !updater.sessionInProgress, !quietMacCheckInFlight,
              pendingMacUpdate == nil, !preparingMacUpdate else { return }
        let now = ProcessInfo.processInfo.systemUptime
        if let lastQuietMacCheck, now - lastQuietMacCheck < Self.macUpdateCheckInterval { return }
        lastQuietMacCheck = now
        quietMacCheckInFlight = true
        updater.checkForUpdateInformation()
    }

    @objc func checkForMacUpdates(_ sender: Any?) {
        if pendingMacUpdate != nil {
            prepareForMacUpdate()
        } else if quietMacCheckInFlight {
            reviewAfterQuietMacCheck = true
        } else {
            macUpdater?.checkForUpdates(sender)
        }
    }

    func reportMacUpdate() {
        guard let webView, let url = webView.url, url.scheme == "http",
              url.host == origin?.host, url.port == origin?.port else { return }
        var detail: [String: Any] = ["ready": pendingMacUpdate != nil]
        if let availableMacVersion { detail["version"] = availableMacVersion }
        guard let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-mac-update',{detail:" + json + "}))")
    }

    func updater(_ updater: SPUUpdater, didFindValidUpdate item: SUAppcastItem) {
        availableMacVersion = item.displayVersionString
        reportMacUpdate()
    }

    func updaterDidNotFindUpdate(_ updater: SPUUpdater) {
        availableMacVersion = nil
        reportMacUpdate()
    }

    @objc fileprivate func showMacDownloads() {
        guard let value = Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") as? String,
              let feed = URL(string: value) else { return }
        NSWorkspace.shared.open(feed.deletingLastPathComponent().appendingPathComponent("index.html"))
    }

    func updater(_ updater: SPUUpdater, userDidMake choice: SPUUserUpdateChoice,
                 forUpdate item: SUAppcastItem, state: SPUUserUpdateState) {
        if choice == .skip {
            availableMacVersion = nil
            reportMacUpdate()
        }
        if choice == .install || state.stage == .installing {
            macUpdateMayInstallOnQuit = true
        }
    }

    func updater(_ updater: SPUUpdater, shouldPostponeRelaunchForUpdate item: SUAppcastItem,
                 untilInvokingBlock install: @escaping () -> Void) -> Bool {
        macUpdateMayInstallOnQuit = true
        pendingMacUpdate = install
        availableMacVersion = item.displayVersionString
        reportMacUpdate()
        DispatchQueue.main.async { [weak self] in self?.prepareForMacUpdate() }
        return true
    }

    func updater(_ updater: SPUUpdater, didFinishUpdateCycleFor updateCheck: SPUUpdateCheck, error: Error?) {
        if updateCheck == .updateInformation {
            quietMacCheckInFlight = false
            if reviewAfterQuietMacCheck {
                reviewAfterQuietMacCheck = false
                DispatchQueue.main.async { [weak self] in self?.checkForMacUpdates(nil) }
            }
            return
        }
        pendingMacUpdate = nil
        reportMacUpdate()
        if error != nil { releaseUpdateDesk() }
    }

    func macUpdateTerminationReply(_ sender: NSApplication) -> NSApplication.TerminateReply {
        // Sparkle can install an extracted update on ordinary Quit as well as on Restart.
        guard macUpdateMayInstallOnQuit else { return .terminateNow }
        if let preparedAt = macUpdateDeskPreparedAt,
           ProcessInfo.processInfo.systemUptime - preparedAt < 10,
           !nativeWorkPreventsUpdate {
            return .terminateNow
        }
        guard !preparingMacUpdate else { return .terminateCancel }
        if macUpdateDeskPreparedAt != nil { releaseUpdateDesk() }
        Task { @MainActor [weak self] in
            guard let self else {
                sender.reply(toApplicationShouldTerminate: false)
                return
            }
            let ready = await self.prepareUpdateDesk()
            sender.reply(toApplicationShouldTerminate: ready)
            if !ready { self.showUpdateDeferred() }
        }
        return .terminateLater
    }

    private var nativeWorkPreventsUpdate: Bool {
        activeShare != nil || activeShareSave?.isVisible == true || activePicker?.isVisible == true || authentication != nil
    }

    @MainActor private func prepareUpdateDesk() async -> Bool {
        guard !preparingMacUpdate, !nativeWorkPreventsUpdate, let webView else { return false }
        preparingMacUpdate = true
        defer { preparingMacUpdate = false }
        let key = workspaceKey
        let epoch = nativeEpoch
        let generation = workspaceGeneration
        let startedAt = ProcessInfo.processInfo.systemUptime
        let value = try? await webView.callAsyncJavaScript("return await window.tormiePrepareForUpdate();",
                                                          arguments: [:], in: nil, contentWorld: .page)
        guard (value as? Bool) == true, !nativeWorkPreventsUpdate,
              nativeEpoch == epoch, workspaceKey == key, workspaceGeneration == generation else {
            releaseUpdateDesk()
            return false
        }
        let answer = await withCheckedContinuation { continuation in
            lifecycleRequest("update-hold", key: key, epoch: epoch) { continuation.resume(returning: $0) }
        }
        guard let hold = answer["hold"] as? String else {
            releaseUpdateDesk()
            return false
        }
        macUpdateHeldDesk = hold
        guard !nativeWorkPreventsUpdate, nativeEpoch == epoch, workspaceKey == key, workspaceGeneration == generation,
              ProcessInfo.processInfo.systemUptime - startedAt < 8 else {
            releaseUpdateDesk()
            return false
        }
        macUpdateDeskPreparedAt = startedAt
        return true
    }

    private func releaseUpdateDesk() {
        macUpdateDeskPreparedAt = nil
        webView?.evaluateJavaScript("window.tormieReleaseUpdateDesk?.()")
        if let hold = macUpdateHeldDesk {
            macUpdateHeldDesk = nil
            lifecycleRequest("update-release", body: ["hold": hold], key: workspaceKey, epoch: nativeEpoch) { _ in }
        }
    }

    private func showUpdateDeferred() {
        guard let window, window.attachedSheet == nil else { return }
        if !window.isVisible { window.makeKeyAndOrderFront(nil) }
        showMacNotice("Finish your work before updating",
                      detail: "Tormie couldn’t prepare this desk for a restart. Finish recording, editing or Agent work and try again.")
    }

    private func prepareForMacUpdate() {
        guard pendingMacUpdate != nil, !preparingMacUpdate else { return }
        Task { @MainActor [weak self] in
            guard let self else { return }
            guard await self.prepareUpdateDesk() else {
                self.showUpdateDeferred()
                return
            }
            guard let install = self.pendingMacUpdate else {
                self.releaseUpdateDesk()
                return
            }
            self.pendingMacUpdate = nil
            self.reportMacUpdate()
            install()
        }
    }
}
#endif
