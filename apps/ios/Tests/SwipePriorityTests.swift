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
    let chat = ChatTimestampPanView()
    chat.configure(active: true, context: "synthetic-owner|message") { _, _, _, _ in }
    for (velocity, expected, label) in [
      (CGPoint(x: -200, y: 10), true, "A chat row owns deliberate leftward time and Reply progress"),
      (CGPoint(x: 200, y: 10), false, "Chat releases rightward movement to native paging"),
      (CGPoint(x: -80, y: 100), false, "Chat yields diagonal travel to vertical reading"),
      (CGPoint(x: -20, y: 0), false, "Incidental chat travel cannot begin a Reply gesture"),
      (CGPoint(x: -CGFloat.infinity, y: 0), false, "Nonfinite chat velocity cannot claim the row")
    ] {
      pan.direction = velocity
      check(chat.gestureRecognizerShouldBegin(pan) == expected, label)
    }
    chat.configure(active: false, context: "synthetic-owner|message") { _, _, _, _ in }
    pan.direction = CGPoint(x: -200, y: 0)
    check(!chat.gestureRecognizerShouldBegin(pan), "Inactive or selecting chat cannot start the shortcut")
    chat.configure(active: true, context: "replacement-owner|message") { _, _, _, _ in }
    check(chat.gestureRecognizerShouldBegin(pan), "A reused chat observer reads its current active context")
    let list = UIScrollView(frame: CGRect(x: 0, y: 0, width: 320, height: 600))
    let bubble = UIView(); list.addSubview(bubble)
    let slider = UISlider(); bubble.addSubview(slider)
    check(!ChatTimestampPanView.allowsMessagePan(from: slider, until: list),
      "A playback slider keeps leftward seeking without preparing message Reply")
    let thumb = UIView(); slider.addSubview(thumb)
    check(!ChatTimestampPanView.allowsMessagePan(from: thumb, until: list),
      "A playback slider's child keeps the control's touch ownership")
    let button = UIButton(); bubble.addSubview(button)
    let buttonLabel = UILabel(); button.addSubview(buttonLabel)
    check(!ChatTimestampPanView.allowsMessagePan(from: buttonLabel, until: list),
      "A button's content cannot also begin a message swipe")
    let text = UILabel(); bubble.addSubview(text)
    check(ChatTimestampPanView.allowsMessagePan(from: text, until: list),
      "Ordinary message text still offers progressive time and Reply")
    let code = UIScrollView(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
    code.contentSize = CGSize(width: 300, height: 100); bubble.addSubview(code)
    let codeText = UILabel(); code.addSubview(codeText)
    check(!ChatTimestampPanView.allowsMessagePan(from: codeText, until: list),
      "Wide code or table content keeps horizontal scrolling")
    let vertical = UIScrollView(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
    vertical.contentSize = CGSize(width: 100, height: 300); bubble.addSubview(vertical)
    let verticalText = UILabel(); vertical.addSubview(verticalText)
    check(ChatTimestampPanView.allowsMessagePan(from: verticalText, until: list),
      "A vertical-only scroller does not disable a deliberate horizontal message swipe")
    if failures > 0 { exit(1) }
  }
}
