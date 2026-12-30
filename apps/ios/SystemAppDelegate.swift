import UIKit

final class TormieSystemDelegate: NSObject, UIApplicationDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    RecordReminders.shared.register(); WatchPhoneBridge.shared.activate(); return true
  }
  func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    if let item = options.shortcutItem { SystemQuickAction.receive(item) }
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = TormieSystemSceneDelegate.self
    return configuration
  }
}
enum AppSwitcherPrivacy {
  static let key = "tormie.privacy.hide-app-switcher-preview"
}

/// A root-view overlay sits behind presented sheets. This scene-local window
/// also covers editors and media viewers without changing their responders.
@MainActor private final class PrivatePreviewWindow: UIWindow {
  override var canBecomeKey: Bool { false }

  static func make(in scene: UIWindowScene) -> PrivatePreviewWindow {
    let window = PrivatePreviewWindow(windowScene: scene)
    window.accessibilityIdentifier = "private-workspace-preview"
    window.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 1)
    window.isUserInteractionEnabled = false
    window.isOpaque = true
    window.backgroundColor = .systemBackground
    let controller = UIViewController()
    controller.view = RestingPreview(frame: scene.effectiveGeometry.coordinateSpace.bounds)
    window.rootViewController = controller
    return window
  }
}

/// A static, account-independent scene. No workspace snapshots, network reads
/// or deferred SwiftUI rendering during the handoff to the app switcher.
@MainActor private final class RestingPreview: UIView {
  private let distantHill = CAShapeLayer()
  private let hill = CAShapeLayer()
  private let companion = UIImageView()
  private let name = UILabel()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = true
    accessibilityViewIsModal = true
    layer.addSublayer(distantHill)
    layer.addSublayer(hill)
    let artwork = Bundle.main.path(forResource: "rest", ofType: "png", inDirectory: "TormieAssets")
      .flatMap { UIImage(contentsOfFile: $0) }
    companion.image = artwork ?? UIImage(systemName: "moon.stars.fill")
    companion.contentMode = .scaleAspectFit
    companion.accessibilityIdentifier = "private-preview-companion"
    companion.isAccessibilityElement = false
    addSubview(companion)
    name.text = "Tormie"
    let font = UIFont.systemFont(ofSize: 24, weight: .semibold)
    name.font = font.fontDescriptor.withDesign(.rounded).map { UIFont(descriptor: $0, size: 24) } ?? font
    name.textAlignment = .center
    addSubview(name)
    updateColors()
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: RestingPreview, _) in view.updateColors() }
  }

  required init?(coder: NSCoder) { nil }

  private func updateColors() {
    let night = traitCollection.userInterfaceStyle == .dark
    backgroundColor = night ? UIColor(red: 0.09, green: 0.14, blue: 0.13, alpha: 1)
      : UIColor(red: 0.98, green: 0.97, blue: 0.93, alpha: 1)
    distantHill.fillColor = (night ? UIColor(red: 0.14, green: 0.22, blue: 0.20, alpha: 1)
      : UIColor(red: 0.89, green: 0.92, blue: 0.85, alpha: 1)).cgColor
    hill.fillColor = (night ? UIColor(red: 0.18, green: 0.28, blue: 0.25, alpha: 1)
      : UIColor(red: 0.79, green: 0.87, blue: 0.81, alpha: 1)).cgColor
    name.textColor = night ? .white : UIColor(red: 0.18, green: 0.31, blue: 0.26, alpha: 1)
    companion.tintColor = name.textColor
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let width = bounds.width, height = bounds.height
    let size = min(168, min(width, height) * 0.36)
    let ground = height * 0.53
    companion.frame = CGRect(x: bounds.midX - size / 2, y: ground - size, width: size, height: size).integral
    name.frame = CGRect(x: 0, y: ground + 12, width: width, height: 34).integral
    func ridge(_ left: CGFloat, _ center: CGFloat, _ right: CGFloat) -> CGPath {
      let path = CGMutablePath()
      path.move(to: CGPoint(x: 0, y: ground + left * size))
      path.addQuadCurve(to: CGPoint(x: width, y: ground + right * size),
                        control: CGPoint(x: width / 2, y: ground + center * size))
      path.addLine(to: CGPoint(x: width, y: height))
      path.addLine(to: CGPoint(x: 0, y: height))
      path.closeSubpath()
      return path
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    distantHill.path = ridge(-0.32, -0.10, 0.24)
    hill.path = ridge(0.20, -0.12, -0.22)
    CATransaction.commit()
  }
}

@MainActor final class TormieSystemSceneDelegate: NSObject, UIWindowSceneDelegate {
  private weak var workspaceScene: UIWindowScene?
  private var cover: PrivatePreviewWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    workspaceScene = scene
    let notifications = NotificationCenter.default
    notifications.removeObserver(self)
    notifications.addObserver(self, selector: #selector(willLock(_:)), name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
    notifications.addObserver(self, selector: #selector(didUnlock(_:)), name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
  }

  func sceneWillResignActive(_ scene: UIScene) { updatePreview() }
  func sceneDidEnterBackground(_ scene: UIScene) { updatePreview() }
  func sceneDidBecomeActive(_ scene: UIScene) { revealIfReady() }
  func sceneDidDisconnect(_ scene: UIScene) {
    NotificationCenter.default.removeObserver(self)
    cover?.isHidden = true
    cover = nil
    workspaceScene = nil
  }

  @objc private func willLock(_ notification: Notification) { protect() }
  @objc private func didUnlock(_ notification: Notification) { revealIfReady() }

  private func updatePreview() {
    // Device lock protection is independent of the optional switcher cover.
    if !UIApplication.shared.isProtectedDataAvailable || UserDefaults.standard.bool(forKey: AppSwitcherPrivacy.key) {
      protect()
    }
  }

  private func protect() {
    guard let scene = workspaceScene else { return }
    // The system can take the switcher snapshot before the next render pass.
    UIView.performWithoutAnimation {
      let window = cover ?? PrivatePreviewWindow.make(in: scene)
      cover = window
      window.frame = scene.effectiveGeometry.coordinateSpace.bounds
      window.isHidden = false
      window.layoutIfNeeded()
    }
  }

  private func revealIfReady() {
    guard UIApplication.shared.isProtectedDataAvailable else { protect(); return }
    guard workspaceScene?.activationState == .foregroundActive else { return }
    UIView.performWithoutAnimation { cover?.isHidden = true }
    cover = nil
  }

  func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void) { completionHandler(SystemQuickAction.receive(shortcutItem)) }
}
enum SystemQuickAction {
  @MainActor @discardableResult static func receive(_ item: UIApplicationShortcutItem) -> Bool {
    guard let mode = SystemCaptureMode(quickActionType: item.type) else { return false }
    return SystemCaptureBridge.shared.receiveQuickAction(mode)
  }
}
