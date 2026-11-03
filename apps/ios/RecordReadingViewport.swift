import SwiftUI
import UIKit

/// Holds native reading geometry without publishing per-frame SwiftUI state.
/// The list keeps its own scrolling and momentum; only data changes need an anchor.
@MainActor final class RecordReadingViewport {
  private final class Row {
    weak var cell: UICollectionViewCell?
    init(_ cell: UICollectionViewCell) { self.cell = cell }
  }
  private struct Anchor {
    let id: String
    let snapshot: RecordFeedSnapshot
    let y: CGFloat
  }
  private weak var list: UICollectionView?
  private var rows: [String: Row] = [:]
  private var anchor: Anchor?
  private var restoring = false
  var userScrolling = false
  var deferred: RecordListPresentation?

  func register(_ id: String, cell: UICollectionViewCell, list: UICollectionView) {
    self.list = list; rows[id] = Row(cell)
  }
  func unregister(_ id: String, cell: UICollectionViewCell?) {
    if rows[id]?.cell === cell { rows[id] = nil }
  }
  func scrolling(_ active: Bool) {
    userScrolling = active
    if active { anchor = nil }
  }
  func prepare(from old: RecordFeedSnapshot, to next: RecordFeedSnapshot) {
    anchor = nil
    guard !userScrolling, old.identity == next.identity, let list,
      list.contentOffset.y + list.adjustedContentInset.top > 20 else { return }
    let top = list.contentOffset.y + list.adjustedContentInset.top
    let visible = rows.compactMap { id, row -> (String, UICollectionViewCell)? in
      guard let cell = row.cell, cell.window != nil,
        cell.frame.maxY > top, cell.frame.minY < list.contentOffset.y + list.bounds.height,
        next.position(of: id) != nil, old.position(of: id) != nil,
        list.indexPath(for: cell) != nil else { return nil }
      return (id, cell)
    }.sorted { $0.1.frame.minY < $1.1.frame.minY }
    guard let (id, cell) = visible.first else { return }
    anchor = Anchor(id: id, snapshot: next, y: cell.frame.minY - list.contentOffset.y)
  }
  private func currentPath(for anchor: Anchor, in list: UICollectionView) -> IndexPath? {
    if let cell = rows[anchor.id]?.cell, let path = list.indexPath(for: cell) { return path }
    // A large prepend may recycle the old anchor cell. Locate its new path
    // relative to a live record cell, including the current native section.
    guard let target = anchor.snapshot.position(of: anchor.id) else { return nil }
    for (id, row) in rows {
      guard let cell = row.cell, let path = list.indexPath(for: cell),
        let index = anchor.snapshot.position(of: id) else { continue }
      let item = path.item + target - index
      if item >= 0, item < list.numberOfItems(inSection: path.section) {
        return IndexPath(item: item, section: path.section)
      }
    }
    return nil
  }

  func restore() {
    guard !restoring, !userScrolling, let anchor, let list,
      !list.isTracking, !list.isDragging, !list.isDecelerating,
      let path = currentPath(for: anchor, in: list),
      let attributes = list.layoutAttributesForItem(at: path) else { return }
    let minimum = -list.adjustedContentInset.top
    let maximum = max(minimum, list.contentSize.height - list.bounds.height + list.adjustedContentInset.bottom)
    let target = min(maximum, max(minimum, attributes.frame.minY - anchor.y))
    guard abs(target - list.contentOffset.y) > 0.5 else { return }
    restoring = true
    UIView.performWithoutAnimation {
      list.setContentOffset(CGPoint(x: list.contentOffset.x, y: target), animated: false)
    }
    restoring = false
    // Keep guarding later self-sizing passes until the next user scroll or
    // data update. Image/estimated-height refinement must not move this anchor.
  }
}

struct RecordViewportObserver: UIViewRepresentable {
  let id: String
  let tracker: RecordReadingViewport
  func makeUIView(context: Context) -> RecordViewportView { RecordViewportView() }
  func updateUIView(_ view: RecordViewportView, context: Context) { view.configure(id: id, tracker: tracker) }
  static func dismantleUIView(_ view: RecordViewportView, coordinator: ()) { view.detach() }
}
final class RecordViewportView: UIView {
  private var recordID: String?
  private weak var tracker: RecordReadingViewport?
  private weak var cell: UICollectionViewCell?
  init() { super.init(frame: .zero); isUserInteractionEnabled = false; isAccessibilityElement = false }
  required init?(coder: NSCoder) { nil }
  func configure(id: String, tracker: RecordReadingViewport) {
    if recordID != id || self.tracker !== tracker { detach(); recordID = id; self.tracker = tracker }
    attach()
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { detachCell() } else { attach() }
  }
  override func layoutSubviews() { super.layoutSubviews(); attach(); tracker?.restore() }
  private func attach() {
    guard cell == nil, window != nil, let recordID else { return }
    var ancestor = superview
    var row: UICollectionViewCell?
    while let view = ancestor {
      if let candidate = view as? UICollectionViewCell { row = candidate }
      if let list = view as? UICollectionView, let row {
        cell = row; tracker?.register(recordID, cell: row, list: list); return
      }
      ancestor = view.superview
    }
  }
  private func detachCell() {
    if let recordID { tracker?.unregister(recordID, cell: cell) }
    cell = nil
  }
  func detach() { detachCell(); recordID = nil; tracker = nil }
}
