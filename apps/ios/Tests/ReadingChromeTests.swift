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
    let headerInvalidations = InvalidationCounter()
    withObservationTracking {
      // Passing the reference through the workspace must not subscribe it to chrome.
      _ = chrome
    } onChange: { workspaceInvalidations.increment() }
    withObservationTracking { _ = chrome.headerCollapsed }
      onChange: { headerInvalidations.increment() }
    chrome.update(header: true)
    check(workspaceInvalidations.value == 0, "Collapsing chrome does not invalidate its workspace owner")
    check(headerInvalidations.value == 1, "Only the header is invalidated")
    let duplicateInvalidations = InvalidationCounter()
    withObservationTracking { _ = chrome.headerCollapsed }
      onChange: { duplicateInvalidations.increment() }
    for _ in 0..<1000 { chrome.update(header: true) }
    check(duplicateInvalidations.value == 0, "Repeated geometry cannot publish an unchanged chrome state")
    chrome.update(header: false)
    check(!chrome.headerCollapsed, "Page changes can restore the header")
    if failures > 0 { exit(1) }
  }
}
