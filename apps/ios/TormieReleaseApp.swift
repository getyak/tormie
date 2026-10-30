import SwiftUI

/// The signed app has only the connected workspace. Historical demos keep their
/// separate simulator build and never become a TestFlight launch mode.
@main struct TormieReleaseApp: App {
  var body: some Scene {
    WindowGroup { LiveWorkspace() }
  }
}
