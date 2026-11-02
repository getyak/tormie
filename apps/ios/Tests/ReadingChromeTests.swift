import Foundation
import Observation

private final class InvalidationCounter: @unchecked Sendable {
  private let lock = NSLock()
  private var count = 0
  var value: Int { lock.withLock { count } }
  func increment() { lock.withLock { count += 1 } }
}

@main @MainActor struct ReadingChromeTests {
  static func main() {
    var failures = 0
    func check(_ result: Bool, _ label: String) {
      if !result { failures += 1 }
      print("\(result ? "PASS" : "FAIL") \(label)")
    }
    let chrome = ReadingChromeState()
    let workspaceInvalidations = InvalidationCounter()
    let dockInvalidations = InvalidationCounter()
    let headerInvalidations = InvalidationCounter()
    withObservationTracking {
      // Passing the reference through the workspace must not subscribe it to chrome.
      _ = chrome
    } onChange: { workspaceInvalidations.increment() }
    withObservationTracking { _ = chrome.dockCollapsed }
      onChange: { dockInvalidations.increment() }
    withObservationTracking { _ = chrome.headerCollapsed }
      onChange: { headerInvalidations.increment() }
    chrome.update(dock: true, header: false)
    check(workspaceInvalidations.value == 0, "Collapsing chrome does not invalidate its workspace owner")
    check(dockInvalidations.value == 1 && headerInvalidations.value == 0,
      "Only the changed chrome surface is invalidated")
    let duplicateInvalidations = InvalidationCounter()
    withObservationTracking { _ = chrome.dockCollapsed }
      onChange: { duplicateInvalidations.increment() }
    for _ in 0..<1000 { chrome.update(dock: true, header: false) }
    check(duplicateInvalidations.value == 0, "Repeated geometry cannot publish an unchanged chrome state")
    chrome.update(dock: false, header: true)
    check(!chrome.dockCollapsed && chrome.headerCollapsed,
      "Restoring capture does not restore the hidden reading header")
    chrome.update(dock: false, header: false)
    check(!chrome.dockCollapsed && !chrome.headerCollapsed,
      "Page changes restore both chrome surfaces")
    if failures > 0 { exit(1) }
  }
}
