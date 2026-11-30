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
            let deferUpdate = menu.addItem(withTitle: "Install Update on Quit", action: #selector(deferMacUpdate), keyEquivalent: "")
            deferUpdate.target = self
            deferUpdate.isHidden = true
            deferMacUpdateMenuItem = deferUpdate
            let downloads = help.addItem(withTitle: "Mac Downloads & Release Notes", action: #selector(showMacDownloads), keyEquivalent: "")
            downloads.target = self
            let driver = TormieUpdateUserDriver(hostBundle: .main, delegate: nil)
            let updater = SPUUpdater(hostBundle: .main, applicationBundle: .main, userDriver: driver, delegate: self)
            do {
                try updater.start()
                macUpdater = updater
                let timer = Timer.scheduledTimer(timeInterval: 60, target: self,
                                                 selector: #selector(periodicMacUpdateCheck(_:)), userInfo: nil, repeats: true)
                timer.tolerance = 10
                DispatchQueue.main.async { [weak self] in self?.checkMacUpdateAvailability() }
            } catch {
                NSLog("Tormie updater could not start (code %ld)", (error as NSError).code)
            }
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
        if item.action == #selector(toggleOpenAtLogin) {
            let status = SMAppService.mainApp.status
            item.state = status == .enabled ? .on : .off
            item.title = status == .requiresApproval ? "Allow Open at Login…" : "Open at Login"
            return true
        }
        #if canImport(Sparkle)
        if item.action == #selector(checkForMacUpdates(_:)) {
            item.title = pendingMacUpdate == nil ? "Check for Updates…" : "Restart to Update"
            return !preparingMacUpdate && macUpdateDeskPreparedAt == nil &&
                (pendingMacUpdate != nil || quietMacCheckInFlight || macUpdater?.canCheckForUpdates == true)
        }
        if item.action == #selector(deferMacUpdate) {
            item.isHidden = !watchingMacUpdateReadiness
            return watchingMacUpdateReadiness && macUpdateDeskPreparedAt == nil
        }
        #endif
        return true
    }
}

#if canImport(Sparkle)
@MainActor final class TormieUpdateUserDriver: SPUStandardUserDriver {
    // Sparkle imports this delegate method as async. Use its Objective-C selector
    // so the original completion-block entry point is dispatched to our driver.
    @objc(showReadyToInstallAndRelaunch:)
    func stageTormieUpdate(_ reply: @escaping (SPUUserUpdateChoice) -> Void) {
        dismissUpdateInstallation()
        // The person already chose Install in Sparkle. Tormie owns the restart
        // boundary next, via shouldPostponeRelaunchForUpdate.
        reply(.install)
    }
}

enum MacUpdateBlocker: String {
    case editing, recording, saving, agent, receipts, window, noteWindow, workspace, storage, restart

    var canWait: Bool { self != .storage && self != .restart }
}

extension AppDelegate: SPUUpdaterDelegate {
    private static let macUpdateCheckInterval: TimeInterval = 30 * 60

    @objc private func periodicMacUpdateCheck(_ timer: Timer) {
        checkMacUpdateAvailability()
    }

    func checkMacUpdateAvailability() {
        guard let updater = macUpdater, !updater.sessionInProgress, !quietMacCheckInFlight,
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
            macUpdater?.checkForUpdates()
        }
    }

    func reportMacUpdate() {
        deferMacUpdateMenuItem?.isHidden = !watchingMacUpdateReadiness
        guard let webView, let url = webView.url, url.scheme == "http",
              url.host == origin?.host, url.port == origin?.port else { return }
        let phase: String
        if macUpdateDeskPreparedAt != nil { phase = "restarting" }
        else if preparingMacUpdate { phase = "preparing" }
        else if watchingMacUpdateReadiness { phase = "waiting" }
        else if installMacUpdateOnQuit { phase = "deferred" }
        else if macUpdateBlocker != nil { phase = "paused" }
        else if pendingMacUpdate != nil { phase = "ready" }
        else if macUpdateDownloadInProgress { phase = "downloading" }
        else { phase = "available" }
        var detail: [String: Any] = ["phase": phase]
        if ["waiting", "paused", "deferred"].contains(phase), let macUpdateBlocker { detail["reason"] = macUpdateBlocker.rawValue }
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
            macUpdateMayInstallOnQuit = false
        } else if choice == .install || state.stage == .installing {
            macUpdateMayInstallOnQuit = true
        }
        macUpdateDownloadInProgress = choice == .install && state.stage != .installing
        reportMacUpdate()
    }

    func updater(_ updater: SPUUpdater, shouldPostponeRelaunchForUpdate item: SUAppcastItem,
                 untilInvokingBlock install: @escaping () -> Void) -> Bool {
        macUpdateMayInstallOnQuit = true
        macUpdateDownloadInProgress = false
        pendingMacUpdate = install
        installMacUpdateOnQuit = false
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
        let abandonedDownload = macUpdateDownloadInProgress
        macUpdateDownloadInProgress = false
        installMacUpdateOnQuit = false
        watchingMacUpdateReadiness = false
        macUpdateBlocker = nil
        macUpdateRetry?.invalidate()
        macUpdateRetry = nil
        if error != nil || abandonedDownload {
            macUpdateMayInstallOnQuit = false
            releaseUpdateDesk()
        }
        reportMacUpdate()
    }

    @objc func deferMacUpdate() {
        guard watchingMacUpdateReadiness, macUpdateDeskPreparedAt == nil else { return }
        watchingMacUpdateReadiness = false
        installMacUpdateOnQuit = true
        macUpdateRetry?.invalidate()
        macUpdateRetry = nil
        macUpdateBlocker = nil
        reportMacUpdate()
    }

    func macUpdateTerminationReply(_ sender: NSApplication) -> NSApplication.TerminateReply {
        // Sparkle can install a staged update on an ordinary Quit.
        guard macUpdateMayInstallOnQuit else { return .terminateNow }
        if let preparedAt = macUpdateDeskPreparedAt,
           ProcessInfo.processInfo.systemUptime - preparedAt < 10,
           nativeUpdateBlocker == nil {
            return .terminateNow
        }
        guard !preparingMacUpdate else { return .terminateCancel }
        if macUpdateDeskPreparedAt != nil { releaseUpdateDesk() }
        preparingMacUpdate = true
        reportMacUpdate()
        Task { @MainActor [weak self] in
            guard let self else {
                sender.reply(toApplicationShouldTerminate: false)
                return
            }
            let blocker = await self.prepareUpdateDesk()
            self.preparingMacUpdate = false
            if let blocker { self.waitForMacUpdate(blockedBy: blocker) }
            self.reportMacUpdate()
            sender.reply(toApplicationShouldTerminate: blocker == nil)
        }
        return .terminateLater
    }

    private var nativeUpdateBlocker: MacUpdateBlocker? {
        if recordWindows.count > 0 { return .noteWindow }
        if window?.attachedSheet != nil || activeShare != nil || activeShareSave?.isVisible == true ||
            activePicker?.isVisible == true || authentication != nil { return .window }
        return nil
    }

    @MainActor private func prepareUpdateDesk() async -> MacUpdateBlocker? {
        if let nativeUpdateBlocker { return nativeUpdateBlocker }
        guard let webView, origin != nil else { return .workspace }
        let key = workspaceKey
        let epoch = nativeEpoch
        let generation = workspaceGeneration
        let startedAt = ProcessInfo.processInfo.systemUptime
        let current = { self.nativeEpoch == epoch && self.workspaceKey == key && self.workspaceGeneration == generation }
        let value = try? await webView.callAsyncJavaScript("return await window.tormiePrepareForUpdate();",
                                                          arguments: [:], in: nil, contentWorld: .page)
        guard current() else {
            releaseUpdateDesk()
            return .workspace
        }
        if let blocker = nativeUpdateBlocker {
            releaseUpdateDesk()
            return blocker
        }
        guard value as? String == "ready" else {
            releaseUpdateDesk()
            return (value as? String).flatMap(MacUpdateBlocker.init(rawValue:)) ?? .storage
        }
        let answer = await withCheckedContinuation { continuation in
            lifecycleRequest("update-hold", key: key, epoch: epoch) { continuation.resume(returning: $0) }
        }
        guard let hold = answer["hold"] as? String else {
            releaseUpdateDesk()
            if answer["cancelled"] as? Bool == true { return .workspace }
            return (answer["code"] as? String).flatMap(MacUpdateBlocker.init(rawValue:)) ?? .storage
        }
        macUpdateHeldDesk = hold
        guard current() else {
            releaseUpdateDesk()
            return .workspace
        }
        if let blocker = nativeUpdateBlocker {
            releaseUpdateDesk()
            return blocker
        }
        guard ProcessInfo.processInfo.systemUptime - startedAt < 8 else {
            releaseUpdateDesk()
            return .storage
        }
        macUpdateDeskPreparedAt = startedAt
        return nil
    }

    private func releaseUpdateDesk() {
        macUpdateDeskPreparedAt = nil
        webView?.evaluateJavaScript("window.tormieReleaseUpdateDesk?.()")
        if let hold = macUpdateHeldDesk {
            macUpdateHeldDesk = nil
            lifecycleRequest("update-release", body: ["hold": hold], key: workspaceKey, epoch: nativeEpoch) { _ in }
        }
    }

    private func waitForMacUpdate(blockedBy blocker: MacUpdateBlocker) {
        macUpdateBlocker = blocker
        watchingMacUpdateReadiness = blocker.canWait && pendingMacUpdate != nil && !installMacUpdateOnQuit
        scheduleMacUpdateRetry()
    }

    private func scheduleMacUpdateRetry() {
        guard watchingMacUpdateReadiness, macUpdateRetry == nil else { return }
        macUpdateRetry = Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.macUpdateRetry = nil
                guard self.watchingMacUpdateReadiness, self.pendingMacUpdate != nil else { return }
                if self.preparingMacUpdate {
                    self.scheduleMacUpdateRetry()
                    return
                }
                let blocker = await self.checkMacUpdateDesk()
                guard self.watchingMacUpdateReadiness, !self.preparingMacUpdate else { return }
                self.macUpdateBlocker = blocker
                self.watchingMacUpdateReadiness = blocker != nil
                self.reportMacUpdate()
                self.scheduleMacUpdateRetry()
            }
        }
        macUpdateRetry?.tolerance = 2
    }

    @MainActor private func checkMacUpdateDesk() async -> MacUpdateBlocker? {
        if let nativeUpdateBlocker { return nativeUpdateBlocker }
        guard let webView else { return .workspace }
        let value = try? await webView.callAsyncJavaScript("return await window.tormieMacUpdateBlocker();",
                                                          arguments: [:], in: nil, contentWorld: .page)
        if let nativeUpdateBlocker { return nativeUpdateBlocker }
        if value as? String == "ready" { return nil }
        return (value as? String).flatMap(MacUpdateBlocker.init(rawValue:)) ?? .workspace
    }

    private func prepareForMacUpdate() {
        guard NSApp.isActive, pendingMacUpdate != nil, !preparingMacUpdate, macUpdateDeskPreparedAt == nil else { return }
        preparingMacUpdate = true
        watchingMacUpdateReadiness = false
        installMacUpdateOnQuit = false
        macUpdateRetry?.invalidate()
        macUpdateRetry = nil
        reportMacUpdate()
        Task { @MainActor [weak self] in
            guard let self else { return }
            let blocker = await self.prepareUpdateDesk()
            self.preparingMacUpdate = false
            guard let install = self.pendingMacUpdate else {
                self.releaseUpdateDesk()
                self.reportMacUpdate()
                return
            }
            if let blocker {
                self.waitForMacUpdate(blockedBy: blocker)
                self.reportMacUpdate()
                return
            }
            guard NSApp.isActive, let preparedAt = self.macUpdateDeskPreparedAt else {
                self.releaseUpdateDesk()
                self.macUpdateBlocker = nil
                self.reportMacUpdate()
                return
            }
            self.pendingMacUpdate = nil
            self.watchingMacUpdateReadiness = false
            self.macUpdateBlocker = nil
            self.macUpdateRetry?.invalidate()
            self.macUpdateRetry = nil
            self.reportMacUpdate()
            install()
            // Sparkle may be unable to send Quit. Keep the desk usable and let the user try a normal Quit.
            DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
                guard let self, self.macUpdateDeskPreparedAt == preparedAt else { return }
                self.releaseUpdateDesk()
                self.macUpdateBlocker = .restart
                self.reportMacUpdate()
            }
        }
    }
}
#endif
