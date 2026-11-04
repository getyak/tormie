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
  @discardableResult static func receive(_ item: UIApplicationShortcutItem) -> Bool {
    guard let mode = SystemCaptureMode(rawValue: String(item.type.split(separator: ".").last ?? "")),
      item.type == "com.tormie.capture." + mode.rawValue else { return false }
    do {
      try SystemCaptureJournal.live().enqueueRoute(mode)
      NotificationCenter.default.post(name: .tormieSystemCapture, object: nil)
    } catch { /* Opening the app still provides sign-in and a normal capture path. */ }
    return true
  }
}
