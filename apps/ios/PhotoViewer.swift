import SwiftUI
import UIKit

struct PhotoPresentation: Identifiable {
  let id = UUID()
  let image: UIImage
}

struct PhotoAccessibility: ViewModifier {
  let enabled: Bool
  let open: () -> Void
  @ViewBuilder func body(content: Content) -> some View {
    if enabled { content.accessibilityAddTraits(.isButton).accessibilityAction { open() } }
    else { content }
  }
}

/// Display a decoded viewing copy; original export remains in source inspection.
struct PhotoViewer: View {
  let image: UIImage
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    NavigationStack {
      ZoomablePhoto(image: image, label: language.text(.iosPhotoViewerAccessibility)).ignoresSafeArea(edges: .bottom)
        .navigationTitle(language.text(.capturePhoto)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(language.text(.iosDone)) { dismiss() }.tint(liveGreen) } }
    }
  }
}

private struct ZoomablePhoto: UIViewRepresentable {
  let image: UIImage
  let label: String
  func makeCoordinator() -> Coordinator { Coordinator() }
  func makeUIView(context: Context) -> PhotoScrollView {
    let scroll = PhotoScrollView()
    scroll.delegate = context.coordinator
    scroll.imageView.image = image
    scroll.minimumZoomScale = 1
    scroll.maximumZoomScale = 5
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.backgroundColor = .systemBackground
    scroll.imageView.contentMode = .scaleAspectFit
    scroll.imageView.isAccessibilityElement = true
    scroll.imageView.accessibilityLabel = label
    let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTap(_:)))
    doubleTap.numberOfTapsRequired = 2
    scroll.addGestureRecognizer(doubleTap)
    return scroll
  }
  func updateUIView(_ scroll: PhotoScrollView, context: Context) {
    if scroll.imageView.image !== image { scroll.setZoomScale(1, animated: false); scroll.imageView.image = image }
  }
  final class Coordinator: NSObject, UIScrollViewDelegate {
    func viewForZooming(in scroll: UIScrollView) -> UIView? { (scroll as? PhotoScrollView)?.imageView }
    @objc func doubleTap(_ gesture: UITapGestureRecognizer) {
      guard let scroll = gesture.view as? PhotoScrollView else { return }
      if scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: !UIAccessibility.isReduceMotionEnabled) }
      else {
        let point = gesture.location(in: scroll.imageView)
        let size = CGSize(width: scroll.bounds.width / 2.5, height: scroll.bounds.height / 2.5)
        scroll.zoom(to: CGRect(x: point.x-size.width/2, y: point.y-size.height/2, width: size.width, height: size.height), animated: !UIAccessibility.isReduceMotionEnabled)
      }
    }
  }
}

private final class PhotoScrollView: UIScrollView {
  let imageView = UIImageView()
  private var viewport: CGSize = .zero
  override init(frame: CGRect) { super.init(frame: frame); addSubview(imageView) }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.size != viewport else { return }
    viewport = bounds.size
    setZoomScale(1, animated: false)
    imageView.frame = CGRect(origin: .zero, size: viewport)
    contentSize = viewport
    setContentOffset(.zero, animated: false)
  }
}
