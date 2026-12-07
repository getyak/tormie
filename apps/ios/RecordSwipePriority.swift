import SwiftUI
import UIKit

/// The workspace pager's horizontal pan can win before a List row's native
/// leading action. A direction-only gate lets that row handle opening motion;
/// it never translates content or replaces the system swipe animation.
struct RecordSwipePriority: UIViewRepresentable {
  let recordID: String
  let isActive: Bool
  var onHold: (() -> Void)? = nil
  var onAnchor: ((SwipePriorityView) -> Void)? = nil
  @Environment(\.layoutDirection) private var layoutDirection
  func makeUIView(context: Context) -> SwipePriorityView { SwipePriorityView() }
  func updateUIView(_ view: SwipePriorityView, context: Context) {
    view.configure(recordID: recordID, isActive: isActive,
      rightToLeft: layoutDirection == .rightToLeft, onHold: onHold)
    onAnchor?(view)
  }
  static func dismantleUIView(_ view: SwipePriorityView, coordinator: ()) { view.detach() }
}
final class SwipePriorityView: UIView, UIGestureRecognizerDelegate {
  private static let entranceAnimation = "tormie.recordEntrance"
  private weak var cell: UICollectionViewCell?
  private weak var listScroll: UIScrollView?
  private weak var pagingPan: UIGestureRecognizer?
  private var gate: UIPanGestureRecognizer?
  private var hold: UILongPressGestureRecognizer?
  private var onHold: (() -> Void)?
  private var swipeWasRevealed = false
  private var rightToLeft = false
  private var recordID: String?
  private var active = false
  private var entered = false
  private var resolveQueued = false
  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
  }
  required init?(coder: NSCoder) { nil }
  func configure(recordID: String, isActive: Bool, rightToLeft: Bool = false, onHold: (() -> Void)?) {
    if self.recordID != recordID {
      detach()
      self.recordID = recordID
      entered = false
    }
    active = isActive
    self.rightToLeft = rightToLeft
    self.onHold = onHold
    if active { resolve() } else { detach() }
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { detach() }
    else { resolve() }
  }
  func resolve() {
    // Hosting views acquire their cell after SwiftUI's update callback.
    guard !resolveQueued else { return }
    resolveQueued = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.resolveQueued = false
      self.attachIfNeeded()
    }
  }
  func isVisibleForScreenshot(recordID: String, topInset: CGFloat, bottomInset: CGFloat) -> Bool {
    guard self.recordID == recordID, active, let window, !window.isHidden, bounds.height > 0 else { return false }
    // Sample the actual List clipping at the time of the event. SwiftUI's
    // scroll coordinate space is not shared across these hosted List cells.
    var ancestor = superview
    while let view = ancestor {
      if let scroll = view as? UIScrollView {
        let viewport = scroll.convert(scroll.bounds, to: window).intersection(window.bounds)
        guard viewport.height > topInset + bottomInset else { return false }
        let readable = viewport.inset(by: UIEdgeInsets(top: topInset, left: 0, bottom: bottomInset, right: 0))
        return convert(bounds, to: window).intersection(readable).height >= min(44, bounds.height)
      }
      ancestor = view.superview
    }
    return false
  }
  func revealReadingEntrance() {
    guard !entered, active, let cell, let scroll = listScroll, window != nil,
      cell.window === window, bounds.height > 0 else { return }
    let arrival = scroll.bounds.maxY - convert(bounds, to: scroll).minY
    guard arrival > 0, arrival <= 30, isDescendant(of: cell), !cell.configurationState.isSwiped else { return }
    entered = true
    let layer = cell.contentView.layer
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = layer.opacity * 0.72
    fade.toValue = layer.opacity
    let lift = CABasicAnimation(keyPath: "transform.translation.y")
    lift.fromValue = 6
    lift.toValue = 0
    let group = CAAnimationGroup()
    group.duration = 0.22
    fade.duration = group.duration
    lift.duration = group.duration
    group.animations = [fade, lift]
    group.timingFunction = CAMediaTimingFunction(name: .easeOut)
    layer.add(group, forKey: Self.entranceAnimation)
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
    if onHold != nil {
      let hold = UILongPressGestureRecognizer(target: self, action: #selector(didHold(_:)))
      hold.minimumPressDuration = 0.5
      hold.allowableMovement = 10
      hold.delaysTouchesBegan = false
      hold.delaysTouchesEnded = false
      hold.cancelsTouchesInView = true
      hold.delegate = self
      row.addGestureRecognizer(hold)
      self.hold = hold
    }
  }
  @objc private func didHold(_ gesture: UILongPressGestureRecognizer) {
    guard gesture.state == .began, active else { return }
    onHold?()
  }
  func detach() {
    cell?.contentView.layer.removeAnimation(forKey: Self.entranceAnimation)
    if let gate { gate.isEnabled = false; gate.view?.removeGestureRecognizer(gate) }
    if let hold { hold.isEnabled = false; hold.view?.removeGestureRecognizer(hold) }
    hold = nil
    gate = nil; cell = nil; listScroll = nil; pagingPan = nil
    swipeWasRevealed = false
  }
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    if gestureRecognizer === hold {
      return active && listScroll?.isDragging != true && listScroll?.isDecelerating != true
    }
    guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
    let velocity = pan.velocity(in: pan.view)
    // Failing here releases the non-opening direction to the native pager.
    // SwiftUI owns the leading action's threshold, reversal and invocation.
    return RecordSwipeDirection.prioritizesRow(x: Double(velocity.x), y: Double(velocity.y),
      revealed: swipeWasRevealed, rightToLeft: rightToLeft)
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if let control = touch.view, control is VoiceWaveformControl || control.superview is VoiceWaveformControl { return false }
    if gestureRecognizer === hold {
      guard active, let cell, cell.window === window,
        bounds.contains(touch.location(in: self)), !cell.configurationState.isSwiped else { return false }
    }
    if gestureRecognizer === gate {
      guard active, let cell, let listScroll, cell.window === window else { return false }
      let revealed = cell.configurationState.isSwiped
      // Collection cells also include List insets. Closed rows claim only the
      // visible card, leaving those gutters available for interactive paging.
      // Revealed actions can receive closing touches outside the card hierarchy.
      let region = revealed ? cell.convert(cell.bounds, to: listScroll) : convert(bounds, to: listScroll)
      guard region.contains(touch.location(in: listScroll)) else { return false }
      // Snapshot actual state before this touch can begin closing the action;
      // resample on the next touch instead of predicting the native outcome.
      swipeWasRevealed = revealed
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
    if gestureRecognizer === hold || other === hold { return false }
    // Swipe-action recognizers may be installed above the collection view. The
    // row observer cooperates with them, while the page pan keeps its priority rule.
    return other !== pagingPan
  }
}
