import UIKit

/// One continuous row-local gesture for time and Reply. Dynamic failure
/// relationships preserve rightward paging without retaining recycled rows.
final class ChatTimestampPanView: UIView, UIGestureRecognizerDelegate {
  private var active = false
  private var context = ""
  private var changed: ((Double, ChatSwipePhase, String, Double) -> Void)?
  private var attachScheduled = false
  private var pan: UIPanGestureRecognizer?
  private weak var pagerPan: UIGestureRecognizer?
  private var sequenceContext: String?
  private var anchorY = 0.0
  override init(frame: CGRect) {
    super.init(frame: frame); isUserInteractionEnabled = false; isAccessibilityElement = false
  }
  convenience init() { self.init(frame: .zero) }
  required init?(coder: NSCoder) { nil }
  func configure(active: Bool, context: String, changed: @escaping (Double, ChatSwipePhase, String, Double) -> Void) {
    if self.context != context || !active { detach() }
    self.active = active; self.context = context; self.changed = changed
    if active { connect() }
  }
  override func didMoveToWindow() {
    super.didMoveToWindow(); if window == nil { detach() } else { connect() }
  }
  private func connect() {
    guard active, !attachScheduled else { return }
    attachScheduled = true
    DispatchQueue.main.async { [weak self] in
      self?.attachScheduled = false
      self?.attach()
    }
  }
  private func attach() {
    guard active, window != nil else { return }
    var ancestor = superview
    var list: UIScrollView?
    var pager: UIScrollView?
    while let view = ancestor {
      if let scroll = view as? UIScrollView {
        if list == nil { list = scroll }
        else if scroll.isPagingEnabled { pager = scroll; break }
      }
      ancestor = view.superview
    }
    guard let list, let pager else { return }
    if pan?.view === list { return }
    detach()
    let pan = UIPanGestureRecognizer(target: self, action: #selector(drag(_:)))
    pan.delegate = self; pan.cancelsTouchesInView = false; pan.maximumNumberOfTouches = 1
    list.addGestureRecognizer(pan); self.pan = pan; pagerPan = pager.panGestureRecognizer
  }
  func detach() {
    let cancelled = sequenceContext
    sequenceContext = nil
    if let pan { pan.isEnabled = false; pan.view?.removeGestureRecognizer(pan) }
    pan = nil; pagerPan = nil
    if let cancelled { changed?(0, .cancelled, cancelled, anchorY) }
  }
  @objc private func drag(_ sender: UIPanGestureRecognizer) {
    guard sender === pan, active else { return }
    let phase: ChatSwipePhase
    switch sender.state {
    case .began:
      sequenceContext = context; anchorY = Double(sender.location(in: self).y); phase = .began
    case .changed: phase = .changed
    case .ended: phase = .ended
    case .cancelled, .failed: phase = .cancelled
    default: return
    }
    guard let sequence = sequenceContext, sequence == context else { return }
    if phase == .ended || phase == .cancelled { sequenceContext = nil }
    changed?(-Double(sender.translation(in: sender.view).x), phase, sequence, anchorY)
  }
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard active, let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
    let v = pan.velocity(in: pan.view)
    return v.x.isFinite && v.y.isFinite && v.x < -25 && abs(v.x) > abs(v.y) * 1.5
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard active, bounds.contains(touch.location(in: self)) else { return false }
    return Self.allowsMessagePan(from: touch.view, until: pan?.view)
  }
  // Resolve the real hit target's ancestry without synthesizing UITouch events.
  static func allowsMessagePan(from target: UIView?, until container: UIView?) -> Bool {
    var child = target
    while let view = child, view !== container {
      // Playback seeking and button tracking own touches on their children too.
      if view is UIControl { return false }
      if let scroll = view as? UIScrollView, scroll.contentSize.width > scroll.bounds.width + 1 { return false }
      child = view.superview
    }
    return true
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    active && gestureRecognizer === pan && gestureRecognizer.numberOfTouches > 0 && other === pagerPan
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    other !== pagerPan
  }
}
