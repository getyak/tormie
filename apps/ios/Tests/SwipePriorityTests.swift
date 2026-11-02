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
    check(!row.gestureRecognizerShouldBegin(pan),
      "An unrevealed row yields a left drag immediately to native paging")
    pan.direction = CGPoint(x: 200, y: 12)
    check(row.gestureRecognizerShouldBegin(pan), "A right drag retains native record actions")
    pan.direction = CGPoint(x: -200, y: 12)
    check(row.gestureRecognizerShouldBegin(pan), "An open action consumes its own closing drag")
    check(!row.gestureRecognizerShouldBegin(pan), "The next left drag pages after the action closes")
    pan.direction = CGPoint(x: 20, y: 200)
    check(!row.gestureRecognizerShouldBegin(pan), "Vertical reading does not activate the row gate")
    pan.direction = CGPoint(x: CGFloat.infinity, y: 0)
    check(!row.gestureRecognizerShouldBegin(pan), "Invalid direction cannot claim a gesture")
    if failures > 0 { exit(1) }
  }
}
