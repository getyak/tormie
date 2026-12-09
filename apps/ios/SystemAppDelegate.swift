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
final class TormieSystemSceneDelegate: NSObject, UIWindowSceneDelegate {
  func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void) { completionHandler(SystemQuickAction.receive(shortcutItem)) }
}
enum SystemQuickAction {
  @MainActor @discardableResult static func receive(_ item: UIApplicationShortcutItem) -> Bool {
    guard let mode = SystemCaptureMode(quickActionType: item.type) else { return false }
    return SystemCaptureBridge.shared.receiveQuickAction(mode)
  }
}
