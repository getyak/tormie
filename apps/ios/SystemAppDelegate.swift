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
    controller.view.backgroundColor = .systemBackground
    controller.view.isOpaque = true
    controller.view.accessibilityViewIsModal = true
    let mark = UILabel()
    mark.text = "Tormie"
    mark.textColor = .secondaryLabel
    mark.font = UIFont.preferredFont(forTextStyle: .headline)
    mark.adjustsFontForContentSizeCategory = true
    mark.translatesAutoresizingMaskIntoConstraints = false
    controller.view.addSubview(mark)
    NSLayoutConstraint.activate([
      mark.centerXAnchor.constraint(equalTo: controller.view.centerXAnchor),
      mark.centerYAnchor.constraint(equalTo: controller.view.centerYAnchor),
      mark.widthAnchor.constraint(lessThanOrEqualTo: controller.view.widthAnchor, multiplier: 0.85)
    ])
    window.rootViewController = controller
    return window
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

  func sceneWillResignActive(_ scene: UIScene) { protect() }
  func sceneDidEnterBackground(_ scene: UIScene) { protect() }
  func sceneDidBecomeActive(_ scene: UIScene) { revealIfReady() }
  func sceneDidDisconnect(_ scene: UIScene) {
    NotificationCenter.default.removeObserver(self)
    cover?.isHidden = true
    cover = nil
    workspaceScene = nil
  }

  @objc private func willLock(_ notification: Notification) { protect() }
  @objc private func didUnlock(_ notification: Notification) { revealIfReady() }

  private func protect() {
    guard let scene = workspaceScene else { return }
    // The system can take the switcher snapshot before the next render pass.
    UIView.performWithoutAnimation {
      let window = cover ?? PrivatePreviewWindow.make(in: scene)
      cover = window
      window.frame = scene.coordinateSpace.bounds
      window.isHidden = false
      window.layoutIfNeeded()
    }
  }

  private func revealIfReady() {
    guard workspaceScene?.activationState == .foregroundActive, UIApplication.shared.isProtectedDataAvailable else {
      protect()
      return
    }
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
