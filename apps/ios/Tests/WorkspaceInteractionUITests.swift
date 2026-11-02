import XCTest

/// Opt-in simulator UI acceptance against a separate synthetic service. Never
/// configure this runner with an imported archive or an owner's private account.
final class WorkspaceInteractionUITests: XCTestCase {
  private func workspace() -> XCUIApplication {
    let app = XCUIApplication(bundleIdentifier: "com.tormie.prototype")
    app.launchEnvironment["TORMIE_SERVICE_URL"] = "http://127.0.0.1:4197"
    app.launch()
    if app.buttons["Continue with email"].waitForExistence(timeout: 2) {
      app.buttons["Continue with email"].tap()
      let email = app.textFields["auth-email"]
      email.tap(); email.typeText("fluid-simulator@example.invalid")
      let password = app.secureTextFields["auth-password"]
      password.tap(); password.typeText("synthetic-fluid-preview")
      app.buttons["auth-submit"].tap()
    }
    XCTAssertTrue(identity(app).waitForExistence(timeout: 15))
    return app
  }
  private func identity(_ app: XCUIApplication) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "identifier IN %@",
      ["tormie-account-settings", "tormie-agent-space"])).firstMatch
  }
  private func drag(_ app: XCUIApplication, _ start: CGVector, _ end: CGVector) {
    app.coordinate(withNormalizedOffset: start).press(forDuration: 0.05,
      thenDragTo: app.coordinate(withNormalizedOffset: end))
  }
  private func expectPage(_ app: XCUIApplication, _ value: String) {
    let condition = NSPredicate(format: "value == %@", value)
    expectation(for: condition, evaluatedWith: identity(app))
    waitForExpectations(timeout: 4)
  }
  func testReadingAndInteractivePaging() {
    let app = workspace()
    expectPage(app, "Records")
    // Native touch gestures exercise the scroll phase callback as well as offset.
    drag(app, CGVector(dx: 0.5, dy: 0.8), CGVector(dx: 0.5, dy: 0.3))
    XCTAssertFalse(identity(app).isHittable, "Reading hides the floating header")
    drag(app, CGVector(dx: 0.5, dy: 0.3), CGVector(dx: 0.5, dy: 0.7))
    XCTAssertTrue(identity(app).waitForExistence(timeout: 4))
    // A short adjustment cancels back to Records, with no hard-coded page jump.
    drag(app, CGVector(dx: 0.55, dy: 0.55), CGVector(dx: 0.50, dy: 0.55))
    expectPage(app, "Records")
    drag(app, CGVector(dx: 0.85, dy: 0.55), CGVector(dx: 0.15, dy: 0.55))
    expectPage(app, "Conversation")
    drag(app, CGVector(dx: 0.15, dy: 0.55), CGVector(dx: 0.85, dy: 0.55))
    expectPage(app, "Records")
    for _ in 0..<3 {
      drag(app, CGVector(dx: 0.5, dy: 0.8), CGVector(dx: 0.5, dy: 0.3))
      drag(app, CGVector(dx: 0.5, dy: 0.3), CGVector(dx: 0.5, dy: 0.7))
    }
    XCTAssertTrue(identity(app).waitForExistence(timeout: 4))
  }
  func testAgentSpaceAndAccountSettingsRemainDistinct() {
    let app = workspace()
    let title = app.buttons["tormie-agent-space"]
    XCTAssertTrue(title.waitForExistence(timeout: 4))
    title.tap()
    XCTAssertTrue(app.staticTexts["Soul"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Skills"].exists)
    XCTAssertTrue(app.buttons["Connections"].exists)
    XCTAssertTrue(app.buttons["Activity"].exists)
  }
  func testScrollingPerformance() {
    let app = workspace()
    let options = XCTMeasureOptions()
    options.iterationCount = 5
    measure(metrics: [XCTOSSignpostMetric.scrollingAndDecelerationMetric], options: options) {
      for _ in 0..<2 {
        drag(app, CGVector(dx: 0.5, dy: 0.8), CGVector(dx: 0.5, dy: 0.3))
        drag(app, CGVector(dx: 0.5, dy: 0.3), CGVector(dx: 0.5, dy: 0.7))
      }
    }
  }
}
