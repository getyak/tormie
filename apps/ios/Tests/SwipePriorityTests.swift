import Foundation
import UIKit

@MainActor private final class DirectedPan: UIPanGestureRecognizer {
  var direction = CGPoint.zero
  override func velocity(in view: UIView?) -> CGPoint { direction }
}

/// Exercise the UIKit delegate itself: a correct policy is insufficient if the
/// delegate ignores its result and steals the native interactive page gesture.
@main @MainActor struct SwipePriorityTests {
  static func main() {
    var failures = 0
    func check(_ result: Bool, _ label: String) {
      if !result { failures += 1 }
      print("\(result ? "PASS" : "FAIL") \(label)")
    }
    let row = SwipePriorityView()
    let pan = DirectedPan()
    pan.direction = CGPoint(x: -200, y: 12)
    check(row.gestureRecognizerShouldBegin(pan),
      "An unrevealed row retains a left drag for native trailing Reference")
    pan.direction = CGPoint(x: 200, y: 12)
    check(!row.gestureRecognizerShouldBegin(pan), "An unrevealed row releases the opposite drag to native paging")
    pan.direction = CGPoint(x: -200, y: 12)
    check(row.gestureRecognizerShouldBegin(pan), "A previous opposite gesture cannot invert the native row direction")
    pan.direction = CGPoint(x: 200, y: 180)
    check(!row.gestureRecognizerShouldBegin(pan), "A diagonal drag does not steal reading or paging")
    pan.direction = CGPoint(x: 20, y: 200)
    check(!row.gestureRecognizerShouldBegin(pan), "Vertical reading does not activate the row gate")
    pan.direction = CGPoint(x: CGFloat.infinity, y: 0)
    check(!row.gestureRecognizerShouldBegin(pan), "Invalid direction cannot claim a gesture")
    row.configure(recordID: "synthetic-rtl", isActive: true, rightToLeft: true, onHold: nil)
    pan.direction = CGPoint(x: 200, y: 12)
    check(row.gestureRecognizerShouldBegin(pan), "The UIKit delegate mirrors the trailing action in RTL")
    pan.direction = CGPoint(x: -200, y: 12)
    check(!row.gestureRecognizerShouldBegin(pan), "The RTL delegate yields the opposite physical direction")
    row.configure(recordID: "synthetic-ltr", isActive: true, rightToLeft: false, onHold: nil)
    check(row.gestureRecognizerShouldBegin(pan), "A reused row receives the new layout direction without stale reveal state")
    if failures > 0 { exit(1) }
  }
}
