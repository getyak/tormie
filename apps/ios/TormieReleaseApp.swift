import SwiftUI

/// Development and distribution builds share one account workspace.
@main struct TormieReleaseApp: App {
  @UIApplicationDelegateAdaptor(TormieSystemDelegate.self) private var systemDelegate
  var body: some Scene {
    WindowGroup { LiveWorkspace() }
  }
}
