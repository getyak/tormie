import SwiftUI
import UIKit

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
      scroll.contentOffset.x = CGFloat(page) * width
    }
    // Layout the neighboring surface now, rather than on its first visible frame.
    // Prewarm both surfaces on first layout and width changes. Keyboard height
    // frames only need the visible page; do not synchronously lay out a hidden
    // record list on every keyboard tick.
    if resized {
      records.view.layoutIfNeeded()
      conversation.view.layoutIfNeeded()
    }
    updateAccessibility()
  }
  func select(_ next: Int, animated: Bool) {
    guard next != page, (0...1).contains(next) else { return }
    page = next
    guard isViewLoaded, width > 0 else { return }
    interruptAnimation()
    view.endEditing(true)
    let target = CGPoint(x: CGFloat(next) * width, y: 0)
    guard animated else { scroll.setContentOffset(target, animated: false); updateAccessibility(); return }
    let motion = UIViewPropertyAnimator(duration: 0.36, curve: .easeInOut) {
      self.scroll.contentOffset = target
    }
    motion.addCompletion { [weak self] _ in self?.updateAccessibility() }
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
    animator.stopAnimation(true)
    scroll.layer.removeAllAnimations()
    self.animator = nil
    scroll.setContentOffset(visibleOffset, animated: false)
  }
  private func settled() {
    guard width > 0 else { return }
    let next = min(1, max(0, Int((scroll.contentOffset.x / width).rounded())))
    if next != page { page = next; onSelect?(next) }
    updateAccessibility()
  }
  private func updateAccessibility() {
    records.view.accessibilityElementsHidden = page != 0
    conversation.view.accessibilityElementsHidden = page != 1
  }
}
