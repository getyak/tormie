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

    func scroll(_ offset: Double, height: Double = 2_000) -> ReadingScrollMetrics {
      ReadingScrollMetrics(offset: offset, topInset: 0, bottomInset: 12, viewportHeight: 700, contentHeight: height)
    }
    check((-150...0).allSatisfy { scroll(Double($0)).clampedAtTop == scroll(0) },
      "Pulling and rebounding above the first row publish a single reading position")
    check(scroll(1).clampedAtTop == scroll(1) && scroll(-5, height: 2010).clampedAtTop != scroll(0),
      "Clamping preserves real movement and content changes during refresh")
    check(chrome.recordScroll(from: scroll(0), to: scroll(80)) == nil, "A programmatic jump does not reveal incoming cards")
    check(!chrome.headerCollapsed, "A programmatic jump cannot hide the Notes header")
    let gestureInvalidations = InvalidationCounter()
    withObservationTracking { _ = chrome.headerCollapsed }
      onChange: { gestureInvalidations.increment() }
    chrome.setReading(true)
    check(chrome.recordScroll(from: scroll(80), to: scroll(98)) == 18, "Reading reports the distance into the viewport")
    check(gestureInvalidations.value == 0 && !chrome.headerCollapsed,
      "Starting a gesture and short scroll travel leave header visibility unchanged")
    chrome.recordScroll(from: scroll(98), to: scroll(112))
    check(chrome.headerCollapsed, "Reading older notes hides the header after accumulated travel")
    check(chrome.recordScroll(from: scroll(112), to: scroll(88, height: 2_100)) == nil,
      "Appending records never triggers an entrance on its own")
    check(chrome.headerCollapsed, "Appending records cannot bring the header back")
    chrome.recordScroll(from: scroll(88, height: 2_100), to: scroll(78, height: 2_100))
    check(chrome.headerCollapsed, "Small reverse movement keeps the header hidden")
    chrome.recordScroll(from: scroll(78, height: 2_100), to: scroll(72, height: 2_100))
    check(!chrome.headerCollapsed, "Reversing direction restores the header in place")
    chrome.recordScroll(from: scroll(72), to: scroll(92))
    chrome.setReading(false)
    chrome.setReading(true)
    chrome.recordScroll(from: scroll(92), to: scroll(106))
    check(!chrome.headerCollapsed, "Separate short gestures do not accumulate collapse travel")
    chrome.recordScroll(from: scroll(106), to: scroll(150))
    chrome.setReading(false)
    chrome.recordScroll(from: scroll(150), to: scroll(-12))
    check(!chrome.headerCollapsed, "Returning to the start shows the header before pull to refresh")
    if failures > 0 { exit(1) }
  }
}
