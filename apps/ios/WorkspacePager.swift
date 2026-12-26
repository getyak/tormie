import SwiftUI
import UIKit

struct ConversationScrollMetrics: Equatable {
  let distance: Double
  let height: Double
  let contentHeight: Double
}

/// A native list reports real geometry and gesture ownership. Keeping these
/// values outside SwiftUI observation avoids rebuilding messages on drag frames.
@MainActor final class ConversationScrollControl: NSObject {
  private weak var scroll: UIScrollView?
  private var observations: [NSKeyValueObservation] = []
  private var idleTask: Task<Void, Never>?
  private var geometryQueued = false
  var onGeometry: ((ConversationScrollMetrics) -> Void)?
  var onInteraction: ((Bool) -> Void)?
  func connect(_ next: UIScrollView) {
    guard scroll !== next else { return }
    disconnect(clearCallbacks: false)
    scroll = next
    next.alwaysBounceVertical = true
    next.keyboardDismissMode = .onDrag
    next.panGestureRecognizer.addTarget(self, action: #selector(dragging(_:)))
    observations = [next.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.scheduleGeometry() }
    }, next.observe(\.contentSize, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.scheduleGeometry() }
    }, next.observe(\.bounds, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.scheduleGeometry() }
    }, next.observe(\.adjustedContentInset, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.scheduleGeometry() }
    }]
    scheduleGeometry()
  }
  func disconnect(clearCallbacks: Bool = true) {
    idleTask?.cancel(); idleTask = nil
    scroll?.panGestureRecognizer.removeTarget(self, action: #selector(dragging(_:)))
    observations.forEach { $0.invalidate() }; observations = []
    scroll = nil
    if clearCallbacks { onGeometry = nil; onInteraction = nil }
  }
  func bottom() -> Bool {
    guard let scroll, scroll.bounds.height > 1, scroll.bounds.width > 1 else { return false }
    let bottom = max(-scroll.adjustedContentInset.top,
      scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom)
    guard abs(scroll.contentOffset.y - bottom) > 0.5 else { return true }
    scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: bottom), animated: false)
    scheduleGeometry()
    return true
  }
  private func scheduleGeometry() {
    guard !geometryQueued else { return }
    geometryQueued = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.geometryQueued = false
      self.publishGeometry()
    }
  }
  private func publishGeometry() {
    guard let scroll, scroll.bounds.height > 1 else { return }
    let inset = scroll.adjustedContentInset
    let bottom = max(-inset.top, scroll.contentSize.height - scroll.bounds.height + inset.bottom)
    onGeometry?(ConversationScrollMetrics(distance: max(0, Double(bottom - scroll.contentOffset.y)),
      height: max(1, Double(scroll.bounds.height - inset.top - inset.bottom)),
      contentHeight: Double(scroll.contentSize.height)))
  }
  @objc private func dragging(_ gesture: UIPanGestureRecognizer) {
    guard gesture.state == .began else { return }
    idleTask?.cancel()
    onInteraction?(true)
    scroll?.window?.endEditing(true)
    idleTask = Task { @MainActor [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(30))
        guard !Task.isCancelled, let self, let scroll = self.scroll else { return }
        if !scroll.isDragging && !scroll.isDecelerating && !scroll.isTracking {
          self.publishGeometry()
          self.onInteraction?(false)
          return
        }
      }
    }
  }
}
struct ConversationScrollBridge: UIViewRepresentable {
  let control: ConversationScrollControl
  var onGeometry: (ConversationScrollMetrics) -> Void
  var onInteraction: (Bool) -> Void
  func makeUIView(context: Context) -> ConversationScrollProbe { ConversationScrollProbe() }
  func updateUIView(_ view: ConversationScrollProbe, context: Context) {
    control.onGeometry = onGeometry; control.onInteraction = onInteraction
    view.control = control; view.connect()
  }
}
final class ConversationScrollProbe: UIView {
  weak var control: ConversationScrollControl?
  override func didMoveToWindow() { super.didMoveToWindow(); connect() }
  override func didMoveToSuperview() { super.didMoveToSuperview(); connect() }
  func connect() {
    guard window != nil else { return }
    var parent = superview
    while let candidate = parent {
      if let scroll = candidate as? UIScrollView, !scroll.isPagingEnabled { control?.connect(scroll); return }
      parent = candidate.superview
    }
  }
}

/// Both reading surfaces are mounted before a gesture starts. Drag frames only
/// move UIKit layers; selection is published after settlement, never per frame.
struct WorkspacePager<Records: View, Conversation: View>: UIViewControllerRepresentable {
  @Binding var selection: Int
  var reduceMotion: Bool
  @ViewBuilder var records: () -> Records
  @ViewBuilder var conversation: () -> Conversation

  func makeUIViewController(context: Context) -> WorkspacePagingController<Records, Conversation> {
    WorkspacePagingController(records: records(), conversation: conversation())
  }
  func updateUIViewController(_ controller: WorkspacePagingController<Records, Conversation>, context: Context) {
    controller.onSelect = { selection = $0 }
    controller.records.rootView = records()
    controller.conversation.rootView = conversation()
    controller.select(selection, animated: !reduceMotion)
  }
}

final class WorkspacePagingController<Records: View, Conversation: View>: UIViewController, UIScrollViewDelegate {
  let records: UIHostingController<Records>
  let conversation: UIHostingController<Conversation>
  private let scroll = UIScrollView()
  private var page = 0
  private var width: CGFloat = 0
  private var animator: UIViewPropertyAnimator?
  var onSelect: ((Int) -> Void)?

  init(records: Records, conversation: Conversation) {
    self.records = UIHostingController(rootView: records)
    self.conversation = UIHostingController(rootView: conversation)
    super.init(nibName: nil, bundle: nil)
  }
  required init?(coder: NSCoder) { nil }
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    scroll.isPagingEnabled = true
    scroll.showsHorizontalScrollIndicator = false
    scroll.alwaysBounceHorizontal = false
    scroll.bounces = false
    scroll.decelerationRate = .fast
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.delegate = self
    view.addSubview(scroll)
    for host in [records as UIViewController, conversation as UIViewController] {
      addChild(host)
      host.view.backgroundColor = .systemBackground
      scroll.addSubview(host.view)
      host.didMove(toParent: self)
    }
  }
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let resized = width != view.bounds.width
    width = view.bounds.width
    scroll.frame = view.bounds
    records.view.frame = CGRect(origin: .zero, size: view.bounds.size)
    conversation.view.frame = CGRect(x: width, y: 0, width: width, height: view.bounds.height)
    scroll.contentSize = CGSize(width: width * 2, height: view.bounds.height)
    if resized {
      interruptAnimation()
      alignToSelectedPage()
    }
    // Layout the neighboring surface now, rather than on its first visible frame.
    // Prewarm both surfaces on first layout and width changes. Keyboard height
    // frames only need the visible page; do not synchronously lay out a hidden
    // record list on every keyboard tick.
    if resized {
      records.view.layoutIfNeeded()
      conversation.view.layoutIfNeeded()
    }
    if animator == nil { updateAccessibility() }
  }
  func select(_ next: Int, animated: Bool) {
    guard next != page, (0...1).contains(next) else { return }
    let previous = page
    page = next
    guard isViewLoaded, width > 0 else { return }
    let outgoingView = previous == 0 ? records.view : conversation.view
    interruptAnimation()
    // Resigning a UIKit first responder can query its hosting view. Wait
    // until SwiftUI finishes updating this representable to avoid reentry.
    DispatchQueue.main.async { [weak self, weak outgoingView] in
      guard let self, self.page == next else { return }
      outgoingView?.endEditing(true)
    }
    let target = CGPoint(x: CGFloat(next) * width, y: 0)
    guard animated else { alignToSelectedPage(); updateAccessibility(); return }
    let motion = UIViewPropertyAnimator(duration: 0.28, curve: .easeOut) {
      self.scroll.contentOffset = target
    }
    motion.addCompletion { [weak self, weak motion] _ in
      guard let self, let motion, self.animator === motion else { return }
      self.animator = nil
      guard self.page == next, !self.scroll.isDragging else { return }
      // Keyboard relayout can alter the scroll offset during the animation.
      self.alignToSelectedPage()
      self.updateAccessibility()
    }
    animator = motion
    motion.startAnimation()
  }
  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    interruptAnimation()
    view.endEditing(true)
  }
  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settled() }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { settled() }
  }
  private func interruptAnimation() {
    guard let animator else { return }
    let visibleOffset = scroll.layer.presentation()?.bounds.origin ?? scroll.contentOffset
    self.animator = nil
    animator.stopAnimation(true)
    scroll.layer.removeAllAnimations()
    scroll.setContentOffset(visibleOffset, animated: false)
  }
  private func settled() {
    guard width > 0 else { return }
    let next = min(1, max(0, Int((scroll.contentOffset.x / width).rounded())))
    if next != page { page = next; onSelect?(next) }
    alignToSelectedPage()
    updateAccessibility()
  }
  private func alignToSelectedPage() {
    let target = CGPoint(x: CGFloat(page) * width, y: 0)
    if scroll.contentOffset != target { scroll.setContentOffset(target, animated: false) }
  }
  private func updateAccessibility() {
    records.view.accessibilityElementsHidden = page != 0
    conversation.view.accessibilityElementsHidden = page != 1
  }
}
