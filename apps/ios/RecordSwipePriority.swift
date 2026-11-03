import SwiftUI
import UIKit

/// UIPageViewController's horizontal pan can win before a List row's native
/// leading action. A direction-only gate lets that row handle rightward motion;
/// it never translates content or replaces the system swipe animation.
struct RecordSwipePriority: UIViewRepresentable {
  let recordID: String
  let isActive: Bool
  func makeUIView(context: Context) -> SwipePriorityView { SwipePriorityView() }
  func updateUIView(_ view: SwipePriorityView, context: Context) {
    view.configure(recordID: recordID, isActive: isActive)
  }
  static func dismantleUIView(_ view: SwipePriorityView, coordinator: ()) { view.detach() }
}
final class SwipePriorityView: UIView, UIGestureRecognizerDelegate {
  private weak var cell: UICollectionViewCell?
  private weak var listScroll: UIScrollView?
  private weak var pagingPan: UIGestureRecognizer?
  private var gate: UIPanGestureRecognizer?
  private var swipeWasRevealed = false
  private var recordID: String?
  private var active = false
  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
  }
  required init?(coder: NSCoder) { nil }
  func configure(recordID: String, isActive: Bool) {
    if self.recordID != recordID { detach(); self.recordID = recordID }
    active = isActive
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
    if cell === row, listScroll === scroll, gate != nil { return }
    detach()
    cell = row; listScroll = scroll; pagingPan = pager.panGestureRecognizer
    let gate = UIPanGestureRecognizer()
    gate.delegate = self
    gate.cancelsTouchesInView = false
    // Native action presentation can receive closing touches outside the cell's
    // hierarchy. Observe the List, then restrict each observer to its own row.
    scroll.addGestureRecognizer(gate)
    self.gate = gate
  }
  func detach() {
    if let gate { gate.isEnabled = false; gate.view?.removeGestureRecognizer(gate) }
    gate = nil; cell = nil; listScroll = nil; pagingPan = nil
    swipeWasRevealed = false
  }
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
    let velocity = pan.velocity(in: pan.view)
    // Failing here releases an unrevealed leftward drag to the native pager,
    // which owns interactive tracking, settlement and cancellation.
    return RecordSwipeDirection.prioritizesRow(x: Double(velocity.x), y: Double(velocity.y),
      revealed: swipeWasRevealed)
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if gestureRecognizer === gate {
      guard active, let cell, let listScroll, cell.window === window,
        cell.convert(cell.bounds, to: listScroll).contains(touch.location(in: listScroll)) else { return false }
      // Snapshot actual state before this touch can begin closing the action;
      // resample on the next touch instead of predicting the native outcome.
      swipeWasRevealed = cell.configurationState.isSwiped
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
