import Foundation
import Darwin

/// Only the two user links belong to the app. The package owns /usr/local,
/// while a separate installer may own the standalone binary and tormie-mcp.
struct TerminalIntegration {
    enum Item: CaseIterable {
        case command, skill

        var path: String {
            switch self {
            case .command: return ".local/bin/tormie"
            case .skill: return ".agents/skills/tormie-cli"
            }
        }

        func source(in app: URL) -> URL {
            switch self {
            case .command: return app.appendingPathComponent("Contents/MacOS/tormie")
            case .skill: return app.appendingPathComponent("Contents/Resources/cli/skills/tormie-cli")
            }
        }
    }

    enum State: Equatable {
        case installed, system, missing, standalone, previousApp, occupied, unavailable

        var canInstall: Bool { self == .missing || self == .standalone || self == .previousApp }
        var isReady: Bool { self == .installed || self == .system }
    }

    static func requestsPanel(_ urls: [URL]) -> Bool {
        urls.count == 1 && urls[0].absoluteString == "tormie://install-cli"
    }

    let app: URL
    let home: URL
    let systemCommand: URL
    private let verifiedPreviousApp: (URL) -> Bool
    private let fm = FileManager.default
    private let standalone = ".tormie/tormie"
    private var backup: URL { home.appendingPathComponent(".local/bin/.tormie-before-app") }
    private var previousApp: URL {
        let system = URL(fileURLWithPath: "/Applications/Tormie.app")
        return app.path == system.path ? home.appendingPathComponent("Applications/Tormie.app") : system
    }

    init(app: URL, home: URL = FileManager.default.homeDirectoryForCurrentUser,
         systemCommand: URL = URL(fileURLWithPath: "/usr/local/bin/tormie"),
         verifiedPreviousApp: @escaping (URL) -> Bool = { _ in false }) {
        self.app = app
        self.home = home
        self.systemCommand = systemCommand
        self.verifiedPreviousApp = verifiedPreviousApp
    }

    private func absent(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) != 0 && errno == ENOENT
    }

    private func owned(_ url: URL, _ type: FileAttributeType) -> Bool {
        guard let info = try? fm.attributesOfItem(atPath: url.path) else { return false }
        return info[.type] as? FileAttributeType == type
            && (info[.ownerAccountID] as? NSNumber)?.uint32Value == getuid()
    }

    private func link(_ url: URL) -> String? {
        try? fm.destinationOfSymbolicLink(atPath: url.path)
    }

    private func checkDirectories(_ item: Item, create: Bool = false) throws {
        var directory = home
        for component in item.path.split(separator: "/").dropLast() {
            directory.appendPathComponent(String(component))
            if absent(directory) {
                if !create { continue }
                try fm.createDirectory(at: directory, withIntermediateDirectories: false)
            }
            guard owned(directory, .typeDirectory) else { throw CocoaError(.fileWriteFileExists) }
        }
    }

    private var hasStandalone: Bool {
        let directory = home.appendingPathComponent(".local/bin/.tormie")
        let binary = directory.appendingPathComponent("tormie")
        return owned(directory, .typeDirectory) && owned(binary, .typeRegular)
            && fm.isExecutableFile(atPath: binary.path)
    }

    func state(_ item: Item) -> State {
        let source = item.source(in: app)
        switch item {
        case .command:
            guard fm.isExecutableFile(atPath: source.path), link(source) == nil else { return .unavailable }
        case .skill:
            let file = source.appendingPathComponent("SKILL.md")
            guard fm.isReadableFile(atPath: file.path), link(source) == nil, link(file) == nil else {
                return .unavailable
            }
        }
        guard (try? checkDirectories(item)) != nil else { return .occupied }
        let user = home.appendingPathComponent(item.path)
        if absent(user) {
            if item == .command && link(systemCommand) == source.path { return .system }
            return .missing
        }
        guard owned(user, .typeSymbolicLink), let target = link(user) else { return .occupied }
        if target == source.path { return .installed }
        if item == .command && target == standalone && hasStandalone && absent(backup) { return .standalone }
        if target == item.source(in: previousApp).path && verifiedPreviousApp(previousApp) {
            return .previousApp
        }
        return .occupied
    }

    // Move the *links*, never their contents. An occupied destination is never
    // overwritten. A concurrent change is exchanged back before reporting it.
    private func exchange(_ current: URL, _ staged: URL, from: String, to: String) throws {
        guard link(current) == from, link(staged) == to,
              renamex_np(current.path, staged.path, UInt32(RENAME_SWAP)) == 0 else {
            throw CocoaError(.fileWriteUnknown)
        }
        if link(staged) != from {
            if link(current) == to { _ = renamex_np(current.path, staged.path, UInt32(RENAME_SWAP)) }
            throw CocoaError(.fileWriteUnknown)
        }
    }

    func install(_ item: Item, expecting observed: State) throws {
        guard observed.canInstall, state(item) == observed else { throw CocoaError(.fileWriteFileExists) }
        try checkDirectories(item, create: true)
        let user = home.appendingPathComponent(item.path)
        let target = item.source(in: app).path
        if observed == .missing {
            try fm.createSymbolicLink(atPath: user.path, withDestinationPath: target)
            return
        }
        let keep = observed == .standalone
        let old = keep ? standalone : item.source(in: previousApp).path
        let staged = keep ? backup : user.deletingLastPathComponent().appendingPathComponent(".tormie-" + UUID().uuidString)
        try fm.createSymbolicLink(atPath: staged.path, withDestinationPath: target)
        do {
            try exchange(user, staged, from: old, to: target)
        } catch {
            if link(staged) == target { _ = unlink(staged.path) }
            throw error
        }
        if !keep && link(staged) == old { _ = unlink(staged.path) }
    }

    var canRestoreStandalone: Bool {
        let user = home.appendingPathComponent(Item.command.path)
        return (try? checkDirectories(.command)) != nil && owned(user, .typeSymbolicLink)
            && link(user) == Item.command.source(in: app).path && owned(backup, .typeSymbolicLink)
            && link(backup) == standalone && hasStandalone
    }

    func restoreStandalone() throws {
        guard canRestoreStandalone else { throw CocoaError(.fileWriteUnknown) }
        let target = Item.command.source(in: app).path
        try exchange(home.appendingPathComponent(Item.command.path), backup, from: target, to: standalone)
        if link(backup) == target { _ = unlink(backup.path) }
    }

    /// Called only after the app has been removed, so its links are now dangling.
    func removeAppLinks() throws {
        for item in Item.allCases {
            let user = home.appendingPathComponent(item.path)
            guard (try? checkDirectories(item)) != nil, owned(user, .typeSymbolicLink),
                  link(user) == item.source(in: app).path else { continue }
            if item == .command && canRestoreStandalone {
                try restoreStandalone()
            } else if unlink(user.path) != 0 {
                throw CocoaError(.fileWriteUnknown)
            }
        }
    }
}
