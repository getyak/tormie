import XCTest

final class RecordReplyUITests: XCTestCase {
  func testQuietIndicatorSourcesReadStateAndExistingConversation() throws {
    let app = XCUIApplication(bundleIdentifier: "com.tormie.prototype")
    app.launchEnvironment["TORMIE_SERVICE_URL"] = "http://127.0.0.1:4218"
    app.launch()
    if app.buttons["Continue with email"].waitForExistence(timeout: 3) { app.buttons["Continue with email"].tap() }
    if app.textFields["auth-email"].waitForExistence(timeout: 2) {
      app.textFields["auth-email"].tap(); app.textFields["auth-email"].typeText("synthetic-reply-ui@example.invalid")
      app.secureTextFields["auth-password"].tap(); app.secureTextFields["auth-password"].typeText("synthetic-reply-preview")
      app.buttons["auth-submit"].tap()
    }
    let indicator = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-replies-")).firstMatch
    XCTAssertTrue(indicator.waitForExistence(timeout: 20))
    XCTAssertEqual(indicator.label,"Discuss this note")
    XCTAssertGreaterThanOrEqual(indicator.frame.height,44)
    let recordID = String(indicator.identifier.dropFirst("record-replies-".count))
    let card = app.descendants(matching: .any).matching(identifier: "record-card-" + recordID).firstMatch
    let height = card.frame.height
    app.buttons["workspace-menu"].tap(); app.buttons["workspace-menu-chat"].tap()
    let composer = app.textViews["message-draft"]
    XCTAssertTrue(composer.waitForExistence(timeout: 8)); composer.tap(); composer.typeText("A newer unsent draft")
    app.buttons["workspace-menu"].tap(); app.buttons["workspace-menu-notes"].tap()
    indicator.tap()
    XCTAssertTrue(app.buttons["discussion-source"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.navigationBars["Replies"].exists)
    app.buttons["discussion-replies"].tap()
    XCTAssertTrue(app.navigationBars["Replies"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["Maybe keep those ten minutes unplanned tomorrow."].waitForExistence(timeout: 5))
    let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = "Synthetic saved replies"; screenshot.lifetime = .keepAlways; add(screenshot)
    app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-reply-source-")).firstMatch.tap()
    XCTAssertTrue(app.staticTexts["Original text · Version 1"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.staticTexts["A quieter morning. Coffee, an open window, and ten minutes with nothing to finish."].isHittable)
    app.buttons["Done"].tap()
    if app.buttons["record-replies-close"].waitForExistence(timeout: 2) { app.buttons["record-replies-close"].tap() }
    app.buttons["workspace-page-notes"].tap()
    XCTAssertTrue(indicator.waitForExistence(timeout: 5))
    XCTAssertEqual(indicator.value as? String,"Read")
    XCTAssertEqual(card.frame.height,height,accuracy:1)
    indicator.tap()
    XCTAssertTrue(app.buttons["discussion-source"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.navigationBars["Replies"].exists)
    app.buttons["discussion-replies"].tap()
    let continueButton = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-reply-continue-")).firstMatch
    XCTAssertTrue(continueButton.waitForExistence(timeout: 5)); continueButton.tap()
    XCTAssertTrue(composer.waitForExistence(timeout: 8))
    XCTAssertEqual(composer.value as? String,"A newer unsent draft")
    let savedReply = app.staticTexts.matching(NSPredicate(format: "label IN %@", [
      "What would you like to keep from this morning?", "Maybe keep those ten minutes unplanned tomorrow."
    ])).firstMatch
    XCTAssertTrue(savedReply.waitForExistence(timeout: 5))
    let final = XCTAttachment(screenshot: app.screenshot()); final.name = "Synthetic existing conversation and retained draft"; final.lifetime = .keepAlways; add(final)
  }
}
