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
      email.tap(); email.typeText("fluid-simulator@example.invalid\n")
      let password = app.secureTextFields["auth-password"]
      // Use the form's Next/Go focus path: the software keyboard can cover the
      // password field and submit button on a freshly booted simulator.
      password.typeText("synthetic-fluid-preview\n")
    }
    XCTAssertTrue(identity(app).waitForExistence(timeout: 15))
    let savePassword = app.sheets["Save Password?"]
    if savePassword.waitForExistence(timeout: 2) { savePassword.buttons["Not Now"].tap() }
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
  func testCardHoldKeepsOriginalExpanded() {
    let app = workspace()
    expectPage(app, "Records")
    let card = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH %@", "record-card-")).firstMatch
    let expansion = card.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-expand-")).firstMatch
    XCTAssertTrue(expansion.waitForExistence(timeout: 5))
    // Hold the original text away from its timestamp/menu. A hold longer than
    // the post-recognition tap guard must still leave the card expanded.
    let original = card.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "[Synthetic 0]")).firstMatch
    XCTAssertTrue(original.waitForExistence(timeout: 5))
    let point = app.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: original.frame.midX, dy: original.frame.minY + 20))
    point.press(forDuration: 1.2)
    XCTAssertEqual(expansion.label, "Collapse", "Holding a collapsed original expands it")
    point.press(forDuration: 1.2)
    XCTAssertEqual(expansion.label, "Collapse", "Holding an expanded original leaves it readable")
    XCTAssertFalse(app.buttons["Copy original"].exists, "Holding the card does not open its old context menu")
    for _ in 0..<8 {
      if expansion.isHittable { break }
      drag(app, CGVector(dx: 0.5, dy: 0.78), CGVector(dx: 0.5, dy: 0.32))
    }
    XCTAssertTrue(expansion.isHittable)
    expansion.tap()
    XCTAssertEqual(expansion.label, "Show More")
  }
  func testReadingAndInteractivePaging() {
    let app = workspace()
    expectPage(app, "Records")
    // Native touch gestures exercise the scroll phase callback as well as offset.
    drag(app, CGVector(dx: 0.5, dy: 0.8), CGVector(dx: 0.5, dy: 0.3))
    XCTAssertFalse(identity(app).isHittable, "Reading hides the floating header")
    drag(app, CGVector(dx: 0.5, dy: 0.3), CGVector(dx: 0.5, dy: 0.7))
    XCTAssertTrue(identity(app).waitForExistence(timeout: 4))
    // Cancel a slow, short adjustment. A short fast flick is deliberately left
    // to UIKit's velocity-based page settling, rather than a pixel threshold.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.55, dy: 0.55)).press(forDuration: 0.05,
      thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.50, dy: 0.55)),
      withVelocity: XCUIGestureVelocity(rawValue: 40), thenHoldForDuration: 0.3)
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
    let space = app.navigationBars["Agent space"]
    guard space.waitForExistence(timeout: 5) else {
      XCTFail("The Tormie title must present its Agent space before testing its controls")
      return
    }
    XCTAssertTrue(app.buttons["agent-soul"].exists)
    XCTAssertTrue(app.descendants(matching: .any).matching(
      NSPredicate(format: "label BEGINSWITH %@", "Skills")).firstMatch.exists)
    XCTAssertTrue(app.buttons["Connections"].exists)
    XCTAssertTrue(app.buttons["Activity"].exists)

    let soul = "Synthetic calm character with explicit source boundaries."
    let soulCard = app.buttons["agent-soul"]
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: soulCard)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 8), .completed)
    soulCard.tap()
    let soulEditor = app.textViews["agent-instruction-editor"]
    XCTAssertTrue(soulEditor.waitForExistence(timeout: 4))
    soulEditor.tap(); soulEditor.typeText(soul)
    app.buttons["agent-editor-save"].tap()
    XCTAssertTrue(space.waitForExistence(timeout: 5))
    app.buttons["agent-soul"].tap()
    XCTAssertTrue(soulEditor.waitForExistence(timeout: 4))
    XCTAssertEqual(soulEditor.value as? String, soul)
    app.navigationBars["Soul"].buttons["Cancel"].tap()

    let skills = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Skills")).firstMatch
    if !skills.isHittable { app.swipeUp() }
    skills.tap()
    XCTAssertTrue(app.navigationBars["Skills"].waitForExistence(timeout: 4))
    app.buttons["Add skill"].tap()
    app.textFields["Skill name"].tap(); app.textFields["Skill name"].typeText("Synthetic clarity")
    app.textViews["Skill instructions"].tap()
    app.textViews["Skill instructions"].typeText("Use concise synthetic examples and retain source references.")
    app.buttons["agent-editor-save"].tap()
    XCTAssertTrue(app.navigationBars["Skills"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic clarity")).firstMatch.exists)
    app.navigationBars["Skills"].buttons.element(boundBy: 0).tap()

    if !app.buttons["Connections"].isHittable { app.swipeDown() }
    app.buttons["Connections"].tap()
    app.buttons["agent-add-link"].tap()
    app.textFields["Name"].tap(); app.textFields["Name"].typeText("Synthetic reference")
    app.textFields["https://"].tap(); app.textFields["https://"].typeText("https://example.com/")
    app.buttons["agent-editor-save"].tap()
    XCTAssertTrue(space.waitForExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any).matching(
      NSPredicate(format: "label BEGINSWITH %@", "Synthetic reference")).firstMatch.exists)

    if !app.buttons["Activity"].isHittable { app.swipeDown() }
    app.buttons["Activity"].tap()
    app.buttons["agent-add-task"].tap()
    app.textFields["Task name"].tap(); app.textFields["Task name"].typeText("Synthetic paused task")
    app.textViews["Task prompt"].tap(); app.textViews["Task prompt"].typeText("A synthetic task that must remain paused.")
    app.buttons["agent-task-save"].tap()
    XCTAssertTrue(space.waitForExistence(timeout: 5))
    let task = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic paused task")).firstMatch
    XCTAssertTrue(task.waitForExistence(timeout: 5))
    XCTAssertTrue(task.label.contains("Paused"))

    app.navigationBars["Agent space"].buttons["Done"].tap()
    app.buttons["tormie-agent-space"].tap()
    XCTAssertTrue(space.waitForExistence(timeout: 5))
    app.buttons["agent-soul"].tap()
    XCTAssertTrue(soulEditor.waitForExistence(timeout: 4))
    XCTAssertEqual(soulEditor.value as? String, soul)
    app.navigationBars["Soul"].buttons["Cancel"].tap()
    app.navigationBars["Agent space"].buttons["Done"].tap()
    app.buttons["workspace-menu"].tap()
    app.buttons["App settings"].tap()
    XCTAssertTrue(app.navigationBars["App settings"].waitForExistence(timeout: 5))
    app.navigationBars["App settings"].buttons["Done"].tap()
    expectPage(app, "Records")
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
