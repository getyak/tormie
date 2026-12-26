import SwiftUI

/// Only compiled as the entry point of the separately signed storage test app.
@main struct StorageEvalApp: App {
  @State private var message = "Checking synthetic storage…"
  @MainActor private static var lines = [String]()
  @MainActor private static var started = false

  @MainActor static func append(_ line: String) {
    lines.append(line)
    let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("results.json")
    do {
      try JSONEncoder().encode(lines).write(to: url, options: .atomic)
    } catch { fatalError("Could not write storage evaluation evidence") }
  }

  var body: some Scene {
    WindowGroup {
      Text(message).task {
        guard !Self.started else { return }
        Self.started = true
        Self.append("START")
        do {
          try await StorageReliabilityTests.main()
          Self.append("DONE")
          message = "Storage checks passed"
        } catch {
          Self.append("FAILED")
          message = "Storage check failed"
        }
      }
    }
  }
}
