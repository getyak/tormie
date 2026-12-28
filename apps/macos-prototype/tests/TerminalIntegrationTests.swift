import Foundation

@main
struct TerminalIntegrationTests {
    static func main() throws {
        let fm = FileManager.default
        let home = fm.temporaryDirectory.appendingPathComponent("Synthetic Tormie " + UUID().uuidString)
        defer { try? fm.removeItem(at: home) }
        let app = home.appendingPathComponent("Applications/Tormie.app")
        let system = home.appendingPathComponent("system-tormie")
        let tools = TerminalIntegration(app: app, home: home, systemCommand: system)
        let cli = home.appendingPathComponent(".local/bin/tormie")
        let mcp = home.appendingPathComponent(".local/bin/tormie-mcp")
        let skill = home.appendingPathComponent(".agents/skills/tormie-cli")
        let backup = home.appendingPathComponent(".local/bin/.tormie-before-app")
        let standalone = home.appendingPathComponent(".local/bin/.tormie/tormie")
        let launcher = TerminalIntegration.Item.command.source(in: app)
        let method = TerminalIntegration.Item.skill.source(in: app)
        let document = method.appendingPathComponent("SKILL.md")
        func fixture(_ url: URL, _ text: String = "synthetic") throws {
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: url, options: .atomic)
            try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
        }
        func target(_ url: URL) -> String? { try? fm.destinationOfSymbolicLink(atPath: url.path) }
        func contents(_ url: URL) -> String? { try? String(contentsOf: url, encoding: .utf8) }
        func rejects(_ body: () throws -> Void) {
            do { try body(); preconditionFailure("Unexpected overwrite") } catch {}
        }

        let openPanel = URL(string: "tormie://install-cli")!
        precondition(TerminalIntegration.requestsPanel([openPanel]))
        for suffix in ["/", "?apply=true", "/run", "#silent"] {
            precondition(!TerminalIntegration.requestsPanel([URL(string: openPanel.absoluteString + suffix)!]))
        }
        precondition(!TerminalIntegration.requestsPanel([openPanel, openPanel]))
        precondition(tools.state(.command) == .unavailable && tools.state(.skill) == .unavailable)

        try fixture(launcher)
        try fixture(document)
        try fm.createSymbolicLink(at: system, withDestinationURL: launcher)
        precondition(tools.state(.command) == .system)
        rejects { try tools.install(.command, expecting: .missing) }
        precondition(target(cli) == nil)
        try fm.removeItem(at: system)
        try tools.install(.command, expecting: .missing)
        try tools.install(.skill, expecting: .missing)
        precondition(tools.state(.command) == .installed && tools.state(.skill) == .installed)
        try fixture(launcher, "updated")
        try fixture(document, "updated")
        precondition(contents(cli) == "updated" && contents(skill.appendingPathComponent("SKILL.md")) == "updated")
        try tools.removeAppLinks()
        precondition(target(cli) == nil && target(skill) == nil)
        precondition(contents(launcher) == "updated" && contents(document) == "updated")

        // The source installer owns its binary and its distinct MCP command.
        try fixture(standalone, "original")
        try fm.createSymbolicLink(atPath: cli.path, withDestinationPath: ".tormie/tormie")
        try fm.createSymbolicLink(atPath: mcp.path, withDestinationPath: "my-local-mcp")
        precondition(tools.state(.command) == .standalone)
        try fixture(backup, "occupied")
        rejects { try tools.install(.command, expecting: .standalone) }
        precondition(contents(backup) == "occupied" && contents(cli) == "original")
        try fm.removeItem(at: backup)
        try tools.install(.command, expecting: .standalone)
        precondition(tools.canRestoreStandalone && contents(cli) == "updated")
        try tools.restoreStandalone()
        precondition(!tools.canRestoreStandalone && contents(cli) == "original" && target(backup) == nil)
        try tools.install(.command, expecting: .standalone)
        try tools.install(.skill, expecting: .missing)
        try fm.moveItem(at: app, to: home.appendingPathComponent("Trash.app"))
        try tools.removeAppLinks()
        precondition(contents(cli) == "original" && target(skill) == nil && target(mcp) == "my-local-mcp")
        try fm.moveItem(at: home.appendingPathComponent("Trash.app"), to: app)

        // A same-team preview can be switched. A different team cannot.
        try fm.removeItem(at: cli)
        let previous = URL(fileURLWithPath: "/Applications/Tormie.app")
        try fm.createSymbolicLink(at: cli, withDestinationURL: TerminalIntegration.Item.command.source(in: previous))
        precondition(tools.state(.command) == .occupied)
        let verified = TerminalIntegration(app: app, home: home, systemCommand: system) { $0.path == previous.path }
        try verified.install(.command, expecting: .previousApp)
        precondition(contents(cli) == "updated" && !verified.canRestoreStandalone)

        // Leave replacements, unrelated symlinks and linked parent folders alone.
        try fm.removeItem(at: cli)
        try fixture(cli, "manual")
        precondition(tools.state(.command) == .occupied)
        try fm.createSymbolicLink(atPath: skill.path, withDestinationPath: "another-skill")
        rejects { try tools.install(.skill, expecting: .missing) }
        try tools.removeAppLinks()
        precondition(contents(cli) == "manual" && target(skill) == "another-skill")
        try fm.removeItem(at: skill)
        try fm.removeItem(at: skill.deletingLastPathComponent())
        try fm.createSymbolicLink(at: skill.deletingLastPathComponent(), withDestinationURL: home)
        precondition(tools.state(.skill) == .occupied)
        rejects { try tools.install(.skill, expecting: .missing) }
        precondition(target(home.appendingPathComponent("tormie-cli")) == nil)
        print("Terminal and Agent Skill installation, update, conflicts, rollback and uninstall passed")
    }
}
