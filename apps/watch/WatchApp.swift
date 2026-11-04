import SwiftUI
import WatchKit

@main struct TormieWatchApp: App {
  @WKApplicationDelegateAdaptor(WatchAppDelegate.self) private var delegate
  var body: some Scene { WindowGroup { WatchRootView() } }
}
@MainActor final class WatchAppDelegate: NSObject, WKApplicationDelegate {
  func applicationDidFinishLaunching() { WatchSession.shared.activate() }
  func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>) {
    for task in backgroundTasks {
      if let connectivity = task as? WKWatchConnectivityRefreshBackgroundTask {
        Task { @MainActor in WatchSession.shared.handle(connectivity) }
      } else { task.setTaskCompletedWithSnapshot(false) }
    }
  }
}
