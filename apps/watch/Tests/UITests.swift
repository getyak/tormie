import XCTest

@MainActor final class WatchFlowTests: XCTestCase {
  var app: XCUIApplication!
  override func setUp() { continueAfterFailure = false; app = XCUIApplication() }
  override func tearDown() { app.terminate() }
  private func capture(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
  }
  func test01UnapprovedWatchHasNoRecordAction() {
    app.launch()
    XCTAssertTrue(app.buttons["watch-check-connection"].waitForExistence(timeout: 15))
    XCTAssertFalse(app.buttons["watch-record"].exists)
    let guidance = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'keep Tormie open' AND label CONTAINS 'Check connection'")).firstMatch
    XCTAssertTrue(guidance.isHittable)
    XCTAssertLessThanOrEqual(guidance.frame.maxY, app.buttons["watch-check-connection"].frame.minY - 2)
    capture("watch-connect")
  }
  func test02OriginalRecoveryAndRecents() {
    app.launchArguments = ["--seed", "--sample"]; app.launch()
    XCTAssertTrue(app.buttons["watch-recents"].waitForExistence(timeout: 15))
    let offline = app.staticTexts.containing(NSPredicate(format: "label CONTAINS[c] 'offline'")).firstMatch
    XCTAssertTrue(offline.isHittable)
    XCTAssertLessThanOrEqual(offline.frame.maxY, app.buttons["watch-recents"].frame.minY - 2)
    capture("watch-ready")
    app.buttons["watch-recents"].tap()
    let row = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Recovered on Watch'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10)); row.tap()
    XCTAssertTrue(app.staticTexts["Recovered on Watch"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Play original"].exists)
    XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'not transcribed automatically' OR label CONTAINS 'Choose Transcribe'")).firstMatch.exists)
    capture("watch-recovered-original")
  }
  func test03LiveWordsKeepFinishStable() {
    app.launchArguments = ["--fixture"]; app.launch()
    XCTAssertTrue(app.buttons["watch-record"].waitForExistence(timeout: 15)); app.buttons["watch-record"].tap()
    let finish = app.buttons["watch-finish"]
    XCTAssertTrue(finish.waitForExistence(timeout: 10)); let before = finish.frame
    let words = app.staticTexts.containing(NSPredicate(format: "label CONTAINS '今天路过公园'")).firstMatch
    XCTAssertTrue(words.waitForExistence(timeout: 10))
    capture("watch-live-layout-before-assertion")
    XCTAssertTrue(words.isHittable, "Live words must be visible without scrolling during capture")
    XCTAssertLessThanOrEqual(words.frame.maxY, finish.frame.minY - 2, "Live words must fit above Finish")
    XCTAssertEqual(before.midY, finish.frame.midY, accuracy: 2)
    XCTAssertGreaterThanOrEqual(finish.frame.height, 44)
    capture("watch-live-mixed-words")
    finish.tap()
    XCTAssertTrue(app.staticTexts["Saved on Watch"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["watch-record-again"].exists)
  }
  func test04PausedLargeTextKeepsFinishAvailable() {
    app.launchArguments = ["--fixture", "--paused", "--large"]; app.launch()
    XCTAssertTrue(app.buttons["watch-record"].waitForExistence(timeout: 15)); app.buttons["watch-record"].tap()
    XCTAssertTrue(app.buttons["watch-retry-text"].waitForExistence(timeout: 10))
    let retry = app.buttons["watch-retry-text"]
    capture("watch-large-layout-before-assertion")
    let finish = app.buttons["watch-finish"]
    XCTAssertTrue(finish.waitForExistence(timeout: 10)); XCTAssertTrue(finish.isHittable)
    XCTAssertGreaterThanOrEqual(finish.frame.height, 44)
    XCTAssertLessThanOrEqual(finish.frame.maxY, app.frame.maxY + 1)
    XCTAssertTrue(retry.isHittable, "The paused transcript/retry must be visible above Finish")
    XCTAssertLessThanOrEqual(retry.frame.maxY, finish.frame.minY - 2)
    capture("watch-large-live-paused")
    finish.tap(); XCTAssertTrue(app.buttons["watch-record-again"].waitForExistence(timeout: 5))
  }
}
