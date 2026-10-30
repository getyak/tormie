import SwiftUI
import UIKit

@MainActor private final class SwipeRevealOwner {
  weak var cell: UICollectionViewCell?
}
/// UIPageViewController's horizontal pan can win before a List row's native
/// leading action. A direction-only gate lets that row handle rightward motion;
/// it never translates content or replaces the system swipe animation.
struct RecordSwipePriority: UIViewRepresentable {
  let recordID: String
  let isActive: Bool
  let onConversation: () -> Void
  func makeUIView(context: Context) -> SwipePriorityView { SwipePriorityView() }
  func updateUIView(_ view: SwipePriorityView, context: Context) {
    view.configure(recordID: recordID, isActive: isActive, onConversation: onConversation)
  }
  static func dismantleUIView(_ view: SwipePriorityView, coordinator: ()) { view.detach() }
}
final class SwipePriorityView: UIView, UIGestureRecognizerDelegate {
  private static let revealOwners = NSMapTable<UIScrollView, SwipeRevealOwner>(
    keyOptions: .weakMemory, valueOptions: .strongMemory)
  private var revealOwner: SwipeRevealOwner?
  private weak var cell: UICollectionViewCell?
  private weak var list: UIScrollView?
  private weak var pagingPan: UIGestureRecognizer?
  private var gate: UIPanGestureRecognizer?
  private var tap: UITapGestureRecognizer?
  private var closingTouch = false
  private var onConversation: (() -> Void)?
  private var recordID: String?
  private var active = false
  private var direction = RecordSwipeDirection()
  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
  }
  required init?(coder: NSCoder) { nil }
  func configure(recordID: String, isActive: Bool, onConversation: @escaping () -> Void) {
    if self.recordID != recordID { detach(); self.recordID = recordID }
    active = isActive
    self.onConversation = onConversation
    if active { resolve() } else { detach() }
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { detach() }
    else { resolve() }
  }
  func resolve() {
    // Hosting views acquire their cell after SwiftUI's update callback.
    DispatchQueue.main.async { [weak self] in self?.attachIfNeeded() }
  }
  private func attachIfNeeded() {
    guard window != nil, active else { return }
    var ancestor = superview
    var row: UICollectionViewCell?
    var scroll: UIScrollView?
    var pager: UIScrollView?
    while let view = ancestor {
      if row == nil, let found = view as? UICollectionViewCell { row = found }
      if let found = view as? UIScrollView {
        if scroll == nil { scroll = found }
        else if found.isPagingEnabled { pager = found; break }
      }
      ancestor = view.superview
    }
    guard let row, let scroll, let pager else { return }
    if cell === row, gate != nil { return }
    detach()
    cell = row; list = scroll; pagingPan = pager.panGestureRecognizer
    let owner = Self.revealOwners.object(forKey: scroll) ?? SwipeRevealOwner()
    Self.revealOwners.setObject(owner, forKey: scroll)
    revealOwner = owner
    let gate = UIPanGestureRecognizer(target: self, action: #selector(trackDirection))
    gate.delegate = self
    gate.cancelsTouchesInView = false
    row.addGestureRecognizer(gate)
    self.gate = gate
    let tap = UITapGestureRecognizer(target: self, action: #selector(clearReveal))
    tap.delegate = self
    tap.cancelsTouchesInView = false
    tap.delaysTouchesEnded = false
    row.addGestureRecognizer(tap)
    self.tap = tap
  }
  func detach() {
    if let cell, revealOwner?.cell === cell { revealOwner?.cell = nil }
    if let gate { gate.isEnabled = false; gate.view?.removeGestureRecognizer(gate) }
    if let tap { tap.isEnabled = false; tap.view?.removeGestureRecognizer(tap) }
    gate = nil; cell = nil; list = nil; pagingPan = nil
    tap = nil; closingTouch = false; direction = RecordSwipeDirection()
    revealOwner = nil
  }
  @objc private func clearReveal() {
    direction = RecordSwipeDirection()
    revealOwner?.cell = nil
  }
  @objc private func trackDirection() {
    guard let gate, gate.state == .ended else { return }
    let distance = gate.translation(in: gate.view)
    if RecordSwipeDirection.opensConversation(x: Double(distance.x), y: Double(distance.y),
      closing: closingTouch) { onConversation?() }
  }
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    if gestureRecognizer === tap { return true }
    guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
    let velocity = pan.velocity(in: pan.view)
    // Native swipe actions can take over and cancel this observer pan. Consume
    // closing priority at begin, rather than relying on an ended callback.
    _ = direction.begin(x: Double(velocity.x), y: Double(velocity.y))
    revealOwner?.cell = direction.revealed ? cell : nil
    return velocity.x.isFinite && velocity.y.isFinite && abs(velocity.x) > abs(velocity.y) * 1.5
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if gestureRecognizer === gate {
      // Opening a second row closes the first native action. Share only the
      // visible row owner, so the old row cannot keep a stale closing priority.
      direction.revealed = cell != nil && revealOwner?.cell === cell
      closingTouch = direction.revealed
    }
    return true
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    // Resolve the lazy row relationship dynamically; the pager must not retain
    // failure requirements for cells which have scrolled out and been recycled.
    active && gestureRecognizer === gate && gestureRecognizer.numberOfTouches > 0 && other === pagingPan
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    // Swipe-action recognizers may be installed above the collection view. The
    // row observer cooperates with them, while the page pan keeps its priority rule.
    other !== pagingPan
  }
}
