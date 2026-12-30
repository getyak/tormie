import AVFoundation
import ImageIO
import UIKit
import XCTest

@MainActor final class InteractionQATests: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "__AUDIT_BUNDLE__")
  let root = "__AUDIT_ROOT__"
  let phase = "__AUDIT_PHASE__"
  // Leave time for the recorder startup task to run after UIKit recognizes the hold.
  private let recordingHoldDuration: TimeInterval = 1.5
  var runName: String { phase + "-" + name.replacingOccurrences(of: " ", with: "_") }
  var config: [String: Any] { (try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-config.json")))) as! [String: Any] }
  var firstID: String { ((config["fixtures"] as! [[String: Any]]).first { $0["index"] as? Int == 0 }!["id"] as! String) }
  var firstCard: XCUIElement { app.descendants(matching: .any)["record-card-" + firstID].firstMatch }
  var workspaceIdentity: XCUIElement { app.buttons.matching(NSPredicate(format: "identifier == %@ OR identifier == %@ OR identifier == %@", "tormie-agent-space", "tormie-account-settings", "conversation-agent-picker")).firstMatch }
  func pageButton(_ page: String) -> XCUIElement {
    app.buttons[page == "Records" ? "workspace-page-notes" : "workspace-page-chat"]
  }
  var currentPage: String? {
    if pageButton("Records").exists {
      if pageButton("Records").isSelected { return "Records" }
      return pageButton("Conversation").isSelected ? "Conversation" : nil
    }
    return workspaceIdentity.exists ? workspaceIdentity.value as? String : nil
  }
  func pageExpectation(_ page: String) -> XCTNSPredicateExpectation {
    let button = pageButton(page)
    if button.exists {
      return XCTNSPredicateExpectation(predicate: NSPredicate { object, _ in
        (object as? XCUIElement)?.isSelected == true
      }, object: button)
    }
    return XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", page), object: workspaceIdentity)
  }
  func openAgentSpace() {
    if workspaceIdentity.exists { workspaceIdentity.tap() }
    else {
      let agent = app.buttons["workspace-menu-agent"]
      tapAndWait(app.buttons["workspace-menu"], for: agent)
      agent.tap()
    }
  }
  func closeChatSource(_ bar: XCUIElement) {
    let back = bar.buttons["source-return-to-chat"]
    (back.exists ? back : bar.buttons["Done"]).tap()
  }
  private var startWithEmptyOutbox = false
  override func setUpWithError() throws {
    continueAfterFailure = false
    print("Audit harness phase: \(phase)")
  }
  func openSettingsHome() {
    app.buttons["workspace-menu"].tap(); app.buttons["workspace-menu-settings"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
  }
  func settingsControl(_ identifier: String) -> XCUIElement {
    let element = app.descendants(matching: .any)[identifier].firstMatch
    // SwiftUI can expose an unrealized row with an empty/offscreen frame.
    // Asking XCTest for its hit point before scrolling raises an error.
    func finiteFrame(_ frame: CGRect) -> Bool {
      !frame.isEmpty && [frame.minX, frame.minY, frame.width, frame.height].allSatisfy { $0.isFinite }
    }
    func inVisibleScrollArea() -> Bool {
      // The proposed settings load asynchronously. The placeholder row
      // can be replaced between two queries, even when both use the same id.
      guard element.exists, let frame = try? element.snapshot().frame else { return false }
      guard finiteFrame(frame) else { return false }
      var viewport = app.frame
      let list = app.collectionViews.firstMatch
      if list.exists, finiteFrame(list.frame) { viewport = viewport.intersection(list.frame) }
      let search = app.textFields["connect-apps-search"]
      if search.exists, finiteFrame(search.frame), search.frame.intersects(viewport) {
        viewport.size.height = max(0, min(viewport.maxY, search.frame.minY) - viewport.minY)
      }
      return finiteFrame(viewport) && viewport.insetBy(dx: 1, dy: 1).contains(CGPoint(x: frame.midX, y: frame.midY))
    }
    for _ in 0..<8 {
      if inVisibleScrollArea(), element.isHittable { break }
      let list = app.collectionViews.firstMatch
      if list.exists { list.swipeUp() } else { app.swipeUp() }
    }
    XCTAssertTrue(element.waitForExistence(timeout: 5), identifier)
    XCTAssertTrue(inVisibleScrollArea(), identifier + " is inside the visible scroll area")
    XCTAssertTrue(element.isHittable, identifier + " is reachable")
    return element
  }

  func testNoteViewOptions() {
    if config["calendar"] as? Bool != true { control("calendar-note", [:]) }
    launch(requireFirstFixture: false)
    let line = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC walk")).firstMatch
    XCTAssertTrue(line.waitForExistence(timeout: 8))
    let notes = pageButton("Records")
    let voice = app.buttons["notes-type-voice"]
    let oldest = app.buttons["notes-sort-oldest"]
    tapAndWait(notes, for: voice)
    XCTAssertTrue(oldest.isHittable)
    snapshot("notes-options")
    let clearType = app.buttons["record-type-clear"]
    tapAndWait(voice, for: clearType)
    XCTAssertTrue(line.waitForNonExistence(timeout: 8))
    snapshot("notes-voice")
    tapAndWait(clearType, for: line)
    let entry = app.buttons["workspace-calendar"]
    tapAndWait(app.buttons["workspace-menu"], for: entry)
    let today = app.buttons["calendar-today"]
    tapAndWait(entry, for: today)
    let clearDay = app.buttons["record-day-clear"]
    tapAndWait(today, for: clearDay)
    XCTAssertTrue(line.waitForExistence(timeout: 8))
    line.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 20, dy: 9)).tap()
    let clearTag = app.buttons["record-tag-clear"]
    XCTAssertTrue(clearTag.waitForExistence(timeout: 8))
    tapAndWait(notes, for: voice)
    tapAndWait(voice, for: clearType)
    XCTAssertTrue(app.staticTexts["record-tag-empty"].waitForExistence(timeout: 8))
    XCTAssertTrue(clearDay.isHittable && clearTag.isHittable)
    snapshot("notes-empty")
    tapAndWait(clearType, for: line)
    tapAndWait(notes, for: oldest)
    let resetSort = app.buttons["record-sort-reset"]
    tapAndWait(oldest, for: resetSort)
    XCTAssertTrue(line.waitForExistence(timeout: 8))
    snapshot("notes-oldest")
    tapAndWait(app.buttons["record-filters-clear"], for: clearTag, toAppear: false)
    XCTAssertFalse(clearDay.exists)
    XCTAssertTrue(resetSort.isHittable)
    tapAndWait(resetSort, for: resetSort, toAppear: false)
    XCTAssertTrue(line.waitForExistence(timeout: 8))
  }

  func testNoteCalendar() {
    launch(requireFirstFixture: false)
    let firstCard = config["calendar"] as? Bool == true ? self.firstCard :
      app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-card-")).firstMatch
    func openCalendar(drag: Bool = false) {
      let entry = app.buttons["workspace-calendar"]
      tapAndWait(app.buttons["workspace-menu"], for: entry)
      if drag {
        snapshot("note-week")
        // swipeUp() on a 44 pt button only travels ~32 pt, inside the sheet's snap-back range.
        let start = entry.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(forDuration: 0.08, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -310)))
      } else { entry.tap() }
      XCTAssertTrue(app.staticTexts["calendar-summary"].waitForExistence(timeout: 8))
    }
    let calendar = Calendar.current
    let monthStart = calendar.dateInterval(of: .month, for: .now)!.start
    openCalendar(drag: true)
    // Verify the actual touch and resulting date filter. A positioned
    // SwiftUI week can report a stale AX hit point after the sheet expands.
    let clear = app.buttons["record-day-clear"]
    for day in [1, 28] {
      let button = app.buttons["calendar-day-\(day)"]
      XCTAssertTrue(button.waitForExistence(timeout: 8))
      XCTAssertTrue(button.isEnabled)
      let frame = button.frame
      XCTAssertTrue(app.frame.contains(frame))
      XCTAssertGreaterThanOrEqual(frame.height, 43)
      let point = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(
        dx: frame.midX - app.frame.minX, dy: frame.midY - app.frame.minY))
      point.tap()
      guard clear.waitForExistence(timeout: 8) else {
        snapshot("calendar-day-\(day)-unreachable")
        try? app.debugDescription.write(toFile: root + "/" + phase + "-calendar-unreachable.txt",
          atomically: true, encoding: .utf8)
        return XCTFail("Day \(day) must be reachable after the sheet expands")
      }
      let date = calendar.date(byAdding: .day, value: day - 1, to: monthStart)!
      XCTAssertEqual(clear.label, date.formatted(.dateTime.month().day().locale(Locale(identifier: "en"))))
      clear.tap()
      XCTAssertTrue(clear.waitForNonExistence(timeout: 5))
      openCalendar()
    }
    snapshot("note-calendar")
    let title = app.buttons["workspace-calendar"]
    let handle = title.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    handle.press(forDuration: 0.08, thenDragTo: handle.withOffset(CGVector(dx: 0, dy: 290)))
    XCTAssertTrue(app.staticTexts["calendar-summary"].waitForNonExistence(timeout: 5))
    XCTAssertTrue(title.isHittable)
    title.tap()
    XCTAssertTrue(app.staticTexts["calendar-summary"].waitForExistence(timeout: 5))
    app.buttons["calendar-previous"].tap()
    XCTAssertTrue(app.staticTexts["calendar-summary"].waitForExistence(timeout: 8))
    app.buttons["calendar-today"].tap()
    XCTAssertTrue(clear.waitForExistence(timeout: 8))
    XCTAssertTrue(firstCard.waitForExistence(timeout: 8))
    XCTAssertGreaterThanOrEqual(clear.frame.minY, app.buttons["workspace-menu"].frame.maxY - 1)
    snapshot("note-day")
    if config["calendar"] as? Bool == true {
      let removeTag = app.buttons["record-tag-clear"]
      func tapInlineTag() {
        let line = firstCard.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC walk")).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 8))
        line.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 20, dy: 9)).tap()
      }
      tapInlineTag()
      XCTAssertTrue(removeTag.waitForExistence(timeout: 8))
      XCTAssertTrue(clear.isHittable)
      XCTAssertTrue(firstCard.waitForExistence(timeout: 8))
      snapshot("note-combined")
      removeTag.tap()
      XCTAssertTrue(removeTag.waitForNonExistence(timeout: 5))
      XCTAssertTrue(clear.isHittable)
      tapInlineTag()
      XCTAssertTrue(removeTag.waitForExistence(timeout: 8))
      tapInlineTag()
      XCTAssertTrue(removeTag.waitForNonExistence(timeout: 5))
      XCTAssertTrue(clear.isHittable)
    }
    openCalendar()
    let selected = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'calendar-day-' AND selected == true")).firstMatch
    XCTAssertTrue(selected.waitForExistence(timeout: 5))
    snapshot("note-selected")
    selected.tap()
    XCTAssertTrue(clear.waitForNonExistence(timeout: 5))
    XCTAssertTrue(firstCard.waitForExistence(timeout: 8))

    let entry = app.buttons["workspace-calendar"]
    tapAndWait(app.buttons["workspace-menu"], for: entry)
    let preview = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'calendar-day-'"))
    XCTAssertEqual(preview.count, 7 - app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'calendar-adjacent-'")).count)
    preview.firstMatch.tap()
    XCTAssertTrue(clear.waitForExistence(timeout: 8))
    clear.tap()
    XCTAssertTrue(clear.waitForNonExistence(timeout: 5))

    launch(reduced: true, dark: true, accessibility: true, requireFirstFixture: false)
    openCalendar()
    snapshot("note-dark")
    app.buttons["calendar-day-1"].tap()
    XCTAssertTrue(clear.waitForExistence(timeout: 8))
    clear.tap()
    XCTAssertTrue(clear.waitForNonExistence(timeout: 5))
  }

  func test40SettingsModulesAndSeparateProcessingConsent() {
    launch(requireFirstFixture: false)
    openSettingsHome()
    XCTAssertFalse(app.secureTextFields["settings-new-password"].exists)
    XCTAssertFalse(app.switches["settings-capture-ai"].exists)
    snapshot("settings-home")
    settingsControl("settings-account").tap()
    let password = app.secureTextFields["settings-new-password"]
    XCTAssertTrue(password.waitForExistence(timeout: 5)); password.tap(); password.typeText("SYNTHETIC-unsaved-password")
    app.navigationBars["Your account"].buttons["Settings"].tap()
    settingsControl("settings-account").tap()
    XCTAssertFalse((password.value as? String ?? "").contains("•"), "Unsaved password is cleared after leaving")
    XCTAssertFalse(app.buttons["settings-save-password"].isEnabled)
    app.buttons["settings-done"].tap()

    openSettingsHome(); settingsControl("settings-automations").tap()
    XCTAssertTrue(app.switches["settings-capture-ai"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["After you save · This iPhone"].exists)
    snapshot("settings-automations")
    app.navigationBars.buttons.element(boundBy: 0).tap()
    settingsControl("settings-ai").tap()
    settingsControl("settings-agent-access").tap()
    XCTAssertTrue(app.navigationBars["Agent access"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Tormie"].waitForExistence(timeout: 10))
    app.buttons["settings-done"].tap()

    openSettingsHome(); settingsControl("settings-ai").tap()
    settingsControl("settings-capabilities").tap()
    XCTAssertTrue(app.navigationBars["Shared setup"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Shared defaults · Opt-in Agents"].exists)
    app.buttons["settings-done"].tap()

    openSettingsHome(); settingsControl("settings-connect-apps").tap()
    XCTAssertTrue(app.navigationBars["Connect Apps"].waitForExistence(timeout: 8))
    let addConnector = app.buttons["mcp-add"]
    for _ in 0..<8 {
      if addConnector.isHittable { break }
      app.collectionViews.firstMatch.swipeUp(velocity: .slow)
    }
    XCTAssertTrue(addConnector.isHittable)
    addConnector.tap()
    XCTAssertTrue(app.textFields["mcp-url"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["mcp-connect"].isEnabled)
    snapshot("settings-mcp")
    app.buttons["Cancel"].tap(); app.buttons["settings-done"].tap()

    openSettingsHome(); settingsControl("settings-capture").tap()
    XCTAssertTrue(app.buttons["capture-preview-0"].waitForExistence(timeout: 5))
    settingsControl("settings-voice-transcription")
    snapshot("settings-capture")
    app.buttons["settings-done"].tap()

    openSettingsHome(); settingsControl("settings-devices").tap()
    XCTAssertTrue(app.buttons["settings-sync"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.staticTexts["Notes waiting"].exists)
    XCTAssertFalse(app.staticTexts["Messages waiting"].exists)
    settingsControl("settings-device-sessions").tap()
    XCTAssertTrue(app.navigationBars["Devices"].waitForExistence(timeout: 5))
    app.buttons["settings-done"].tap()

    openSettingsHome(); settingsControl("settings-privacy").tap()
    XCTAssertTrue(app.buttons["Delete account"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.switches["Allow AI processing"].exists)
    settingsControl("privacy-processing").tap()
    XCTAssertTrue(app.switches["Allow AI processing"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.switches["privacy-hide-switcher-preview"].exists)
    XCTAssertFalse(app.buttons["Delete account"].exists, "Processing consent is separate from destructive account actions")
    snapshot("settings-processing")
    app.buttons["settings-done"].tap()
    XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 5))

    openSettingsHome(); settingsControl("settings-help").tap()
    XCTAssertTrue(app.staticTexts["Version"].waitForExistence(timeout: 5))
    app.buttons["settings-done"].tap()
  }

  func test41SettingsAccessibilityTextAndBackNavigation() {
    launch(reduced: true, dark: true, accessibility: true, requireFirstFixture: false)
    openSettingsHome()
    snapshot("settings-home-accessibility")
    tapAndWait(
      settingsControl("settings-ai"),
      for: app.navigationBars["AI & permissions"],
      from: app.navigationBars["Settings"]
    )
    settingsControl("settings-processing").tap()
    settingsControl("privacy-ai-processing")
    snapshot("settings-processing-accessibility")
    app.navigationBars["Providers & processing"].buttons["AI & permissions"].tap()
    XCTAssertTrue(app.navigationBars["AI & permissions"].waitForExistence(timeout: 5))
    app.buttons["settings-done"].tap()
    openSettingsHome(); settingsControl("settings-capture").tap()
    let captureProcessing = settingsControl("capture-processing")
    let processing = app.navigationBars["Providers & processing"]
    captureProcessing.tap()
    if !processing.waitForExistence(timeout: 3) {
      // XCTest can cancel the synthesized tap after scrolling at large text sizes.
      XCTAssertTrue(app.navigationBars["Capture & voice"].exists)
      XCTAssertTrue(captureProcessing.isHittable)
      captureProcessing.tap()
    }
    XCTAssertTrue(processing.waitForExistence(timeout: 5))
    settingsControl("privacy-voice-processing")
    app.buttons["settings-done"].tap()
    openSettingsHome(); settingsControl("settings-devices").tap()
    settingsControl("watch-connection-status")
    snapshot("settings-devices-accessibility")
    app.buttons["settings-done"].tap()
    openSettingsHome(); settingsControl("settings-account").tap()
    settingsControl("settings-sign-out").tap()
    snapshot("settings-sign-out-review")
    if app.buttons["Cancel"].waitForExistence(timeout: 2) { app.buttons["Cancel"].tap() }
    else { app.navigationBars["Your account"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    XCTAssertTrue(app.buttons["settings-sign-out"].waitForExistence(timeout: 5))
    app.buttons["settings-done"].tap()
    XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 5))
  }
  func setupStatus() async throws -> [String: Any] {
    let (data, response) = try await URLSession.shared.data(from: URL(string: (config["origin"] as! String) + "/qa/setup-status")!)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    return try JSONSerialization.jsonObject(with: data) as! [String: Any]
  }
  func test42ConnectAppsAndSetupDraft() async throws {
    control("setup-baseline", ["isolate": true])
    defer { control("setup-baseline", ["isolate": false]) }
    launch(requireFirstFixture: false); conversation()
    let before = try await setupStatus()
    XCTAssertEqual((before["agent"] as? [String: Any])?["mode"] as? String, "none")
    let input = app.textViews["message-draft"]
    let draft = "SYNTHETIC unsent ordinary draft"
    replaceChatDraft(input, with: draft)
    openSettingsHome(); settingsControl("settings-connect-apps").tap()
    XCTAssertTrue(app.buttons["connect-setup-assistant"].waitForExistence(timeout: 10))
    snapshot("connect-for-you")
    let search = app.textFields["connect-apps-search"]
    search.tap(); search.typeText("Notion")
    XCTAssertTrue(app.buttons["connect-app-notion"].waitForExistence(timeout: 5))
    let clear = app.buttons["connect-apps-search-clear"]
    XCTAssertGreaterThanOrEqual(clear.frame.height, 44)
    clear.tap()
    app.buttons["connect-setup-assistant"].tap()
    let goal = app.textFields["setup-goal"]
    XCTAssertTrue(goal.waitForExistence(timeout: 10))
    goal.tap(); goal.typeText("Help me find related ideas in the notes I share")
    XCTAssertEqual(goal.value as? String, "Help me find related ideas in the notes I share")
    app.buttons["setup-submit"].tap()
    let card = app.descendants(matching: .any)["setup-suggestion-card"].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 20))
    XCTAssertEqual(app.keyboards.count, 0, "Submitting setup dismisses the keyboard so the proposal is readable")
    snapshot("setup-proposal")
    let proposed = try await setupStatus()
    XCTAssertEqual(proposed["messages"] as? Int, before["messages"] as? Int)
    XCTAssertEqual(proposed["runs"] as? Int, before["runs"] as? Int)
    XCTAssertEqual(proposed["setupProviderRequests"] as? Int, (before["setupProviderRequests"] as! Int) + 1)
    app.buttons["Review setup"].tap()
    let button = app.buttons["capability-review"]
    let prepared = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND enabled == true"), object: button)
    // A lazy form may not have materialized the row yet. In that case the
    // same scroll helper will locate it, then wait for the actual proposal.
    if button.exists { _ = XCTWaiter.wait(for: [prepared], timeout: 5) }
    let review = settingsControl("capability-review")
    let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: review)
    XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 10), .completed, "The proposed access is ready to review")
    review.tap()
    let apply = app.buttons["capability-apply"]
    XCTAssertTrue(apply.waitForExistence(timeout: 5))
    XCTAssertTrue(apply.isHittable)
    apply.tap()
    XCTAssertTrue(app.staticTexts["Setup saved. New sends use the current selection."].waitForExistence(timeout: 10))
    let applied = try await setupStatus()
    let agent = try XCTUnwrap(applied["agent"] as? [String: Any])
    XCTAssertEqual(agent["mode"] as? String, "custom")
    let setup = try XCTUnwrap(agent["setup"] as? [String: Any])
    let connections = try XCTUnwrap(setup["connections"] as? [[String: Any]])
    let notes = try XCTUnwrap(connections.first { $0["id"] as? String == "tormie-cards" })
    XCTAssertTrue((notes["tools"] as? [String] ?? []).contains("tormie_notes_search"))
    XCTAssertEqual(notes["scope"] as? String, "selected")
    XCTAssertEqual(notes["allowCollectionSave"] as? Bool, false)
    XCTAssertEqual(applied["messages"] as? Int, before["messages"] as? Int)
    app.buttons["settings-done"].tap(); app.buttons["Close"].tap()
    XCTAssertTrue(input.waitForExistence(timeout: 5))
    XCTAssertEqual(input.value as? String, draft)
    snapshot("setup-draft-restored")
  }

  func test43ConnectAppsAccessibilityAndChatEntry() {
    launch(reduced: true, dark: true, accessibility: true, requireFirstFixture: false)
    conversation(); openSettingsHome(); settingsControl("settings-connect-apps").tap()
    XCTAssertTrue(app.buttons["connect-setup-assistant"].waitForExistence(timeout: 10))
    snapshot("connect-accessibility")
    settingsControl("connect-app-notion")
    XCTAssertTrue(app.textFields["connect-apps-search"].exists)
    app.buttons["settings-done"].tap()
    app.buttons["workspace-menu"].tap(); app.buttons["conversation-setup"].tap()
    XCTAssertTrue(app.textFields["setup-goal"].waitForExistence(timeout: 10))
    snapshot("setup-accessibility")
    let goal = app.textFields["setup-goal"]
    goal.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "The first goal tap opens the keyboard")
    goal.typeText("Find related notes")
    XCTAssertEqual(goal.value as? String, "Find related notes")
    app.buttons["setup-submit"].tap()
    XCTAssertTrue(app.descendants(matching: .any)["setup-suggestion-card"].firstMatch.waitForExistence(timeout: 20))
    XCTAssertEqual(app.keyboards.count, 0)
    let review = app.buttons["Review setup"]
    let list = app.descendants(matching: .any)["workspace-conversation"].firstMatch.collectionViews.firstMatch
    for _ in 0..<6 where !review.isHittable {
      list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)).press(forDuration: 0.05, thenDragTo: list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)))
    }
    XCTAssertTrue(review.isHittable, "Review remains reachable at accessibility text sizes")
    snapshot("setup-proposal-accessibility")
    app.buttons["Close"].tap()
    XCTAssertTrue(app.textViews["message-draft"].waitForExistence(timeout: 5))
  }

  override func tearDownWithError() throws {
    app.terminate()
    // A failed delayed-update assertion must not leave later cases offline/slow.
    control("reset-controls", [:])
  }
  enum ImportedPhotoFixture: String {
    case standard = "synthetic"
    case recent = "recent"
    case captureRetry = "capture-retry"
  }

  func launch(reduced: Bool = false, large: Bool = false, undo: Bool = false, voice: Bool = false, dark: Bool = false, accessibility: Bool = false, composerVoice: Bool = false, delayedVoice: Bool = false, requireFirstFixture: Bool = true, resetCaptureShortcuts: Bool = false, importPhoto: ImportedPhotoFixture? = nil, systemJournal: Bool = false, systemShareID: String? = nil, screenshotEvent: Bool = false, offlineRecorder: Bool = false, recordingDraft: Bool = false, product04: Bool = false, observeLocalSharing: Bool = false, maximumText: Bool = false, reduceTransparency: Bool = false, pendingRecording: String? = nil, waitForInitialRecordsLayout: Bool = false, editPhoto: Bool = false, resetSwitcherPreview: Bool = false) {
    app.launchEnvironment = ["TORMIE_SERVICE_URL": config["origin"] as! String, "TORMIE_QA_AUTH": root + "/synthetic-auth.json", "TORMIE_QA_RUN": runName, "TORMIE_QA_REDUCE_MOTION": reduced ? "1" : "0", "TORMIE_QA_LARGE_TEXT": large ? "1" : "0", "TORMIE_QA_CAPTURE_UNDO": undo ? "1" : "0", "TORMIE_QA_VOICE_FOCUS": voice ? "1" : "0", "TORMIE_QA_DARK": dark ? "1" : "0", "TORMIE_QA_ACCESSIBILITY_TEXT": accessibility ? "1" : "0", "TORMIE_QA_CHAT_VOICE": composerVoice ? "1" : "0", "TORMIE_QA_CHAT_VOICE_DELAY": delayedVoice ? "1" : "0"]
    app.launchEnvironment["TORMIE_QA_RESET_SWITCHER_PREVIEW"] = resetSwitcherPreview ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_RESET_CAPTURE_SHORTCUTS"] = resetCaptureShortcuts ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_EMPTY_OUTBOX"] = startWithEmptyOutbox ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_EDIT_PHOTO"] = editPhoto ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_IMPORT_PHOTO"] = importPhoto?.rawValue
    app.launchEnvironment["TORMIE_QA_SYSTEM_JOURNAL"] = systemJournal ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_SYSTEM_SHARE_ID"] = systemShareID
    app.launchEnvironment["TORMIE_QA_SCREENSHOT_EVENT"] = screenshotEvent ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_RECORDING_DRAFT"] = recordingDraft ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_OFFLINE_RECORDER"] = offlineRecorder ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_PRODUCT04"] = product04 ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_OBSERVE_LOCAL_SHARING"] = observeLocalSharing ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_MAXIMUM_TEXT"] = maximumText ? "1" : "0"
    app.launchEnvironment["TORMIE_QA_REDUCE_TRANSPARENCY"] = reduceTransparency ? "1" : "0"
    app.launch()
    if waitForInitialRecordsLayout {
      // The first cold snapshot can time out while SwiftUI is laying out the fixture.
      let layout = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
        (try? self.currentRunEvents())?.contains { event in
          event["event"] as? String == "records-scroll" && ((event["height"] as? NSNumber)?.doubleValue ?? 0) > 0
        } == true
      }, object: nil)
      XCTAssertEqual(XCTWaiter.wait(for: [layout], timeout: 60), .completed,
        "The cold Records viewport must lay out before querying accessibility")
    }
    if voice { XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 20)) }
    else {
      XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 40))
      let fixture = requireFirstFixture ? firstCard : nil
      if let pendingRecording {
        // With the largest text the next synced note can be below the dock.
        // Verify the controls of the actual pending take occupying the viewport.
        let pending = app.descendants(matching: .any)["pending-record-" + pendingRecording].firstMatch
        XCTAssertTrue(pending.waitForExistence(timeout: 40))
        waitPage("Records", target: pending.buttons["voice-play"].firstMatch)
      } else if fixture?.exists != true {
        let records = app.descendants(matching: .any)["workspace-records"].firstMatch
        let currentCard = records.descendants(matching: .any)
          .matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-card-")).firstMatch
        XCTAssertTrue(currentCard.waitForExistence(timeout: 40))
        waitPage("Records", target: currentCard, controlTimeout: 25)
        if let fixture {
          // Earlier captures can push this exact note outside List's realized cells.
          scrollRecords(in: records) { fixture.exists }
          XCTAssertTrue(fixture.exists, "The original Records fixture must be reachable after scrolling")
        }
      }
    }
  }
  private func scrollRecords(in records: XCUIElement, until ready: () -> Bool) {
    let start = records.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: 0.68))
    let end = records.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: 0.4))
    for _ in 0..<16 {
      if ready() { return }
      start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.35)
    }
  }
  func snapshot(_ label: String) {
    let screen = XCUIScreen.main.screenshot()
    let attachment = XCTAttachment(screenshot: screen); attachment.name = phase + "-" + label; attachment.lifetime = .keepAlways; add(attachment)
    try? screen.pngRepresentation.write(to: URL(fileURLWithPath: root + "/" + phase + "-" + label.replacingOccurrences(of: "baseline-", with: "") + ".png"))
  }
  func waitLabel(_ element: XCUIElement, _ label: String, afterConfirmedTransition: (() -> Bool)? = nil) {
    func wait(_ timeout: TimeInterval) -> XCTWaiter.Result {
      let condition = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", label), object: element)
      return XCTWaiter.wait(for: [condition], timeout: timeout)
    }
    var result = wait(4)
    if result == .timedOut, afterConfirmedTransition?() == true {
      result = wait(12)
    }
    XCTAssertEqual(result, .completed, "Expected accessibility label \(label)")
  }
  func waitPage(_ page: String, target: XCUIElement, controlTimeout: TimeInterval = 8) {
    XCTAssertEqual(XCTWaiter.wait(for: [pageExpectation(page)], timeout: 8), .completed, "Expected settled \(page) page")
    let visible = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: target)
    XCTAssertEqual(XCTWaiter.wait(for: [visible], timeout: controlTimeout), .completed, "\(page) controls must be reachable")
  }
  private func assertChatKeyboardAction(file: StaticString = #filePath, line: UInt = #line) {
    // The native composer now requests UIReturnKeyType.send. Inspect the
    // software keyboard itself, never the separate in-app send button.
    let action = app.keyboards.firstMatch.descendants(matching: .any)
      .matching(NSPredicate(format: "label ==[c] %@ OR identifier ==[c] %@", "Send", "Send")).firstMatch
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: action)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 4), .completed, "Keyboard Send must be reachable", file: file, line: line)
  }
  func assertFirstDragTrackedBeforeRelease() {
    do {
      let text = try String(contentsOfFile: root + "/events-" + runName + ".jsonl", encoding: .utf8)
      let rows = try text.split(separator: "\n").map { try JSONSerialization.jsonObject(with: Data($0.utf8)) as! [String: Any] }
      guard let launch = rows.lastIndex(where: { $0["event"] as? String == "launch" }) else {
        XCTFail("Missing current-launch QA events"); return
      }
      let current = Array(rows.dropFirst(launch + 1))
      guard let begin = current.firstIndex(where: { $0["event"] as? String == "touch" && $0["phase"] as? Int == 0 }),
        let end = current.indices.first(where: { $0 > begin && current[$0]["event"] as? String == "touch" && [3, 4].contains(current[$0]["phase"] as? Int ?? -1) }) else {
        XCTFail("Missing first drag's delivered touch begin/end segment"); return
      }
      XCTAssertEqual(current[end]["phase"] as? Int, 3, "First forward drag must deliver touch-up")
      let frames = current[(begin + 1)..<end].filter { $0["event"] as? String == "frame" && $0["pagerX"] is NSNumber && $0["pagerWidth"] is NSNumber }
      XCTAssertFalse(frames.isEmpty, "Pager sampling unavailable during the first drag")
      XCTAssertTrue(frames.contains { frame in
        let x = (frame["pagerX"] as! NSNumber).doubleValue
        let width = (frame["pagerWidth"] as! NSNumber).doubleValue
        return x > 1 && x < width
      }, "Native pager must move >1 point, below page width, before this drag's touch-up; release-only paging does not qualify")
    } catch { XCTFail("Cannot inspect current-run QA events: \(error)") }
  }
  func tapAndWait(_ control: XCUIElement, for target: XCUIElement, toAppear: Bool = true, from source: XCUIElement? = nil,
                  atCenter: Bool = false, timeout: TimeInterval = 5,
                  message: String = "The expected accessibility change must follow the tap") {
    func waitForTransition(_ timeout: TimeInterval) -> Bool {
      toAppear ? target.waitForExistence(timeout: timeout) : target.waitForNonExistence(timeout: timeout)
    }
    // The menu with a sync badge can report no accessible hit point while its
    // center is visible. Still require the real tap to open the requested page.
    func tap() {
      if atCenter {
        control.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
      } else { control.tap() }
    }
    let predicate = NSPredicate(format: atCenter ? "exists == true AND enabled == true" : "hittable == true")
    let ready = XCTNSPredicateExpectation(predicate: predicate, object: control)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 8), .completed,
      "The control must be reachable before tapping it")
    let originalPage = currentPage
    let frame = control.frame
    let touchCount = try? currentRunEvents().filter { $0["event"] as? String == "touch" }.count
    if atCenter { XCTAssertTrue(app.frame.contains(CGPoint(x: frame.midX, y: frame.midY))) }
    tap()
    if waitForTransition(2) { return }

    // XCTest can lose a synthetic touch to UIKit cancellation before dispatch.
    // A delivered tap that does not open its target still fails without a retry.
    if let touchCount,
       let events = try? currentRunEvents().filter({ $0["event"] as? String == "touch" }),
       events.count == touchCount + 2,
       events[touchCount]["phase"] as? Int == 0,
       events[touchCount + 1]["phase"] as? Int == 4,
       let x = events[touchCount]["x"] as? NSNumber,
       let y = events[touchCount]["y"] as? NSNumber,
       frame.contains(CGPoint(x: x.doubleValue, y: y.doubleValue)),
       !toAppear || (source?.exists ?? (originalPage != nil && currentPage == originalPage)),
       target.exists != toAppear, (atCenter ? control.isEnabled && control.frame == frame : control.isHittable) {
      print("Retrying one canceled XCTest touch for \(control.identifier)")
      tap()
    }
    XCTAssertTrue(waitForTransition(timeout), message)
  }
  func conversation() {
    let action = app.buttons["workspace-menu-chat"]
    tapAndWait(app.buttons["workspace-menu"], for: action)
    action.tap()
    snapshot("baseline-conversation-inspection")
    try? app.debugDescription.write(toFile: root + "/" + phase + "-conversation-hierarchy.txt", atomically: true, encoding: .utf8)
    XCTAssertTrue(app.textViews["message-draft"].waitForExistence(timeout: 10))
  }
  func records(requireFirstFixture: Bool = true) {
    let action = app.buttons["workspace-menu-notes"]
    tapAndWait(app.buttons["workspace-menu"], for: action)
    action.tap()
    let target = requireFirstFixture ? firstCard : app.descendants(matching: .any)["workspace-records"].firstMatch
    XCTAssertTrue(target.waitForExistence(timeout: 10))
  }
  func openChatAttachments(expectingPhotoPrompt: Bool = false) {
    app.buttons["chat-attach"].tap()
    let alert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
    let appeared = alert.waitForExistence(timeout: expectingPhotoPrompt ? 8 : 2)
    if expectingPhotoPrompt { XCTAssertTrue(appeared, "Opening + must request Photos access without another tap") }
    if appeared {
      let deny = alert.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Don't Allow", "Don’t Allow")).firstMatch
      if !deny.exists {
        let diagnostic = ["title": alert.label, "buttons": alert.buttons.allElementsBoundByIndex.map(\.label)] as [String: Any]
        try? JSONSerialization.data(withJSONObject: diagnostic, options: .prettyPrinted).write(to: URL(fileURLWithPath: root + "/" + phase + "-photos-alert.json"))
      }
      XCTAssertTrue(alert.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "photo")).firstMatch.exists, "Expected a Photos-specific permission request")
      XCTAssertTrue(deny.exists, "Expected the Photos permission alert")
      snapshot("photos-permission-before-denial")
      let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
      func tapDenial() {
        let frame = deny.frame, window = springboard.frame
        let point = springboard.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(
          dx: frame.midX - window.minX, dy: frame.midY - window.minY))
        _ = point.screenPoint
        point.tap()
      }
      tapDenial()
      // The system permission presenter can ignore its first synthesized tap
      // during transition, as in the full-access case below. Keep one bounded
      // retry on this same Photos alert and the strict dismissal assertion.
      if alert.waitForExistence(timeout: 1), deny.exists,
        alert.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "photo")).firstMatch.exists {
        snapshot("photos-permission-denial-retry")
        tapDenial()
      }
      snapshot("photos-permission-after-denial")
      XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
    }
    // Voice-only runs may open the tray before any photo authorization request.
    if expectingPhotoPrompt || appeared { XCTAssertFalse(app.buttons["chat-enable-recent-photos"].exists) }
    XCTAssertTrue(app.descendants(matching: .any)["chat-attachment-tray"].firstMatch.waitForExistence(timeout: 5))
  }
  func drag(from: CGVector, to: CGVector, duration: TimeInterval = 0.2, velocity: Double = 500) {
    app.coordinate(withNormalizedOffset: from).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: to), withVelocity: XCUIGestureVelocity(rawValue: velocity), thenHoldForDuration: duration)
  }
  func pageFromRecordGutter(short: Bool = false) {
    // Keep coverage for the card-free paging route as well as card-origin drags.
    drag(from: CGVector(dx: 0.985, dy: 0.35),
      to: CGVector(dx: short ? 0.91 : 0.2, dy: 0.35),
      duration: short ? 0.5 : 0.2, velocity: short ? 30 : 500)
  }
  func pageFromRecordCard(short: Bool = false) {
    // Resolve the entire path before touch-down. A deliberate full-page drag
    // travels beyond the midpoint even without flick momentum.
    let card = firstCard.frame, appFrame = app.frame
    let origin = app.coordinate(withNormalizedOffset: .zero)
    let y = card.minY + card.height * 0.4 - appFrame.minY
    let start = origin.withOffset(CGVector(dx: card.minX + card.width * (short ? 0.55 : 0.98) - appFrame.minX, dy: y))
    let end = origin.withOffset(CGVector(dx: card.minX + card.width * (short ? 0.50 : 0.02) - appFrame.minX, dy: y))
    _ = start.screenPoint; _ = end.screenPoint
    start.press(forDuration: 0.01, thenDragTo: end,
      withVelocity: XCUIGestureVelocity(rawValue: short ? 30 : 300),
      thenHoldForDuration: short ? 0.5 : 0.2)
  }
  func revealInsight() {
    firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.4))
      .press(forDuration: 0.05,
        thenDragTo: firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.50, dy: 0.4)),
        withVelocity: .slow, thenHoldForDuration: 0.2)
    XCTAssertTrue(app.buttons["record-insight-" + firstID].waitForExistence(timeout: 5))
    waitPage("Records", target: firstCard)
  }
  func currentRunEvents() throws -> [[String: Any]] {
    let text = try String(contentsOfFile: root + "/events-" + runName + ".jsonl", encoding: .utf8)
    let rows = try text.split(separator: "\n").map {
      try JSONSerialization.jsonObject(with: Data($0.utf8)) as! [String: Any]
    }
    guard let launch = rows.lastIndex(where: { $0["event"] as? String == "launch" }) else {
      XCTFail("Missing current-launch events"); return []
    }
    return Array(rows.dropFirst(launch + 1))
  }
  func referenceSelections() throws -> [[String: Any]] {
    try currentRunEvents().filter { $0["event"] as? String == "reference-selected" }
  }
  func referenceStatus() async throws -> [String: Any] {
    let url = URL(string: (config["origin"] as! String) + "/qa/reference-status")!
    let (data, response) = try await URLSession.shared.data(from: url)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    return try JSONSerialization.jsonObject(with: data) as! [String: Any]
  }
  func assertNoReferenceDispatch(since before: [String: Any]) async throws {
    let after = try await referenceStatus()
    for key in ["messages", "runs", "providerRequests"] {
      XCTAssertEqual(try XCTUnwrap(after[key] as? Int), try XCTUnwrap(before[key] as? Int),
        "Selecting or canceling a reference must not change synthetic service \(key)")
    }
  }
  func assertExactUnsentSource(_ status: [String: Any]) throws {
    let source = try XCTUnwrap(status["source"] as? [String: Any])
    let version = try XCTUnwrap(source["version"] as? Int)
    let text = try XCTUnwrap(source["text"] as? String)
    XCTAssertEqual(source["id"] as? String, firstID)
    let preview = app.buttons["Open unsent reference, version \(version)"]
    XCTAssertTrue(preview.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Remove unsent reference"].exists)
    preview.tap()
    XCTAssertTrue(app.navigationBars["Source"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Original text · Version \(version)"].exists)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", text)).firstMatch.exists,
      "Source inspection must retain the complete selected original, not a summary or changed version")
    closeChatSource(app.navigationBars["Source"])
  }
  func browseChatHistory() {
    // Latest is distance-based. The first drag can dismiss a real keyboard;
    // continue with bounded delivered gestures until history is far enough back.
    for _ in 0..<6 {
      drag(from: CGVector(dx: 0.5, dy: 0.30), to: CGVector(dx: 0.5, dy: 0.72), duration: 0.1)
      if app.buttons["chat-latest"].isHittable { break }
    }
    XCTAssertTrue(app.buttons["chat-latest"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["chat-latest"].isHittable)
    XCTAssertFalse(app.keyboards.firstMatch.exists)
  }
  func holdFirstCard(x: CGFloat, y: CGFloat) {
    // Resolve AX geometry before touch-down. Lazy element coordinates can ask
    // for another app snapshot during the hold and delay its native timer.
    let card = firstCard.frame, window = app.frame
    let point = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(
      dx: card.minX + card.width * x - window.minX,
      dy: card.minY + card.height * y - window.minY))
    _ = point.screenPoint
    point.press(forDuration: 0.9)
  }
  func expandRecord(_ expand: XCUIElement, confirmExpansionOf recordID: String? = nil) {
    let frame = expand.frame
    let before = try? currentRunEvents()
    let count = before?.filter { $0["event"] as? String == "touch" }.count
    expand.tap()
    // A cancelled synthetic touch never invoked the control.
    if expand.label == "Show More", let count,
       let touches = try? currentRunEvents().filter({ $0["event"] as? String == "touch" }),
       touches.count == count + 2,
       touches[count]["phase"] as? Int == UITouch.Phase.began.rawValue,
       touches[count + 1]["phase"] as? Int == UITouch.Phase.cancelled.rawValue,
       let x = touches[count]["x"] as? NSNumber, let y = touches[count]["y"] as? NSNumber,
       frame.contains(CGPoint(x: x.doubleValue, y: y.doubleValue)), expand.isHittable {
      expand.tap()
    }
    waitLabel(expand, "Collapse") {
      guard let recordID, let before, let after = try? self.currentRunEvents() else { return false }
      return after.dropFirst(before.count).contains { event in
        event["event"] as? String == "set-expansion" && event["id"] as? String == recordID
          && event["old"] as? Bool == false && event["next"] as? Bool == true
      }
    }
  }
  func collapseRecord(_ expand: XCUIElement, in list: XCUIElement) {
    expand.tap()
    // A long row can collapse above the current viewport. Scroll back to
    // the same card before checking its collapsed control.
    for _ in 0..<4 where !expand.isHittable {
      list.swipeDown(velocity: .fast)
    }
    waitLabel(expand, "Show More")
    XCTAssertTrue(expand.isHittable)
  }
  func testPreviewKeepsOneExtraLineAndDisclosesHardBreaks() {
    app.launchEnvironment = ["TORMIE_QA_PREVIEW_LINES": "1", "TORMIE_QA_RUN": runName]
    app.launch()
    let disclosure = app.buttons["record-expand-lines-7"]
    XCTAssertTrue(disclosure.waitForExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["record-timestamp-lines-6"].exists)
    XCTAssertFalse(app.buttons["record-expand-lines-6"].exists)
    XCTAssertGreaterThanOrEqual(disclosure.frame.height, 44)
    let card = app.descendants(matching: .any)["record-card-lines-7"].firstMatch
    let collapsed = card.frame
    let previewHeight = disclosure.frame.minY - app.buttons["record-more-lines-7"].frame.maxY
    XCTAssertGreaterThan(previewHeight, 0)
    disclosure.tap()
    waitLabel(disclosure, "Collapse")
    XCTAssertEqual(card.frame.minY, collapsed.minY, accuracy: 1)
    // Five visible lines become seven. Allow for rounding and the missing
    // trailing line spacing, but no new gaps between existing paragraphs.
    XCTAssertEqual(card.frame.height - collapsed.height, 2 * previewHeight / 5, accuracy: 4)
    disclosure.tap()
    waitLabel(disclosure, "Show More")
    XCTAssertEqual(card.frame.height, collapsed.height, accuracy: 1)
    XCTAssertEqual(card.frame.minY, collapsed.minY, accuracy: 1)
  }
  func test01TapAndDoubleTap() {
    launch(waitForInitialRecordsLayout: true); snapshot("baseline-records")
    let expand = app.buttons["record-expand-" + firstID]
    XCTAssertTrue(expand.exists)
    let list = app.descendants(matching: .any)["workspace-records"].firstMatch
    for _ in 0..<3 {
      expandRecord(expand)
      collapseRecord(expand, in: list)
    }
    holdFirstCard(x: 0.3, y: 0.35)
    XCTAssertTrue(app.buttons["record-focus-close"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["record-focus-share"].isHittable)
    XCTAssertTrue(app.buttons["record-focus-reference"].isHittable)
    XCTAssertFalse(app.buttons["record-expand-" + firstID].isHittable)
    snapshot("focused-long-record")
    app.buttons["record-focus-close"].tap()
    waitLabel(expand, "Show More")
    // The timestamp and card padding participate in the same hold.
    holdFirstCard(x: 0.3, y: 0.08)
    XCTAssertTrue(app.buttons["record-focus-close"].waitForExistence(timeout: 5))
    app.buttons["record-focus-close"].tap()
    firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.35)).tap()
    waitLabel(expand, "Collapse")
    collapseRecord(expand, in: list)
    firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.35)).doubleTap()
    XCTAssertTrue(app.navigationBars["Edit record"].waitForExistence(timeout: 8))
    snapshot("baseline-editor")
    app.buttons["Cancel"].tap()
    XCTAssertTrue(firstCard.waitForExistence(timeout: 8))
    snapshot("baseline-after-double-tap")
  }
  func test02HorizontalNavigation() {
    launch()
    let returnStart = CGVector(dx: 0.2, dy: 0.45)
    let returnEnd = CGVector(dx: 0.8, dy: 0.45)
    for round in 0..<3 {
      if round == 1 { pageFromRecordGutter() } else { pageFromRecordCard() }
      snapshot("baseline-after-horizontal")
      waitPage("Conversation", target: app.textViews["message-draft"])
      if round == 0 { assertFirstDragTrackedBeforeRelease() }
      let eventCount = try? currentRunEvents().count
      drag(from: returnStart, to: returnEnd)
      if let eventCount, currentPage == "Conversation", let recorded = try? currentRunEvents() {
        let gesture = recorded.dropFirst(eventCount)
        let touches = gesture.filter { $0["event"] as? String == "touch" }
        let pagerFrames = gesture.filter { $0["event"] as? String == "frame" && $0["pagerX"] is Double }
        if touches.count == 2,
           touches[0]["phase"] as? Int == UITouch.Phase.began.rawValue,
           touches[1]["phase"] as? Int == UITouch.Phase.cancelled.rawValue,
           let x = touches[0]["x"] as? Double, let y = touches[0]["y"] as? Double,
           let endX = touches[1]["x"] as? Double, let endY = touches[1]["y"] as? Double,
           x == endX, y == endY, !pagerFrames.isEmpty, pagerFrames.allSatisfy({ frame in
             guard let offset = frame["pagerX"] as? Double, let width = frame["pagerWidth"] as? Double else { return false }
             return abs(offset - width) < 1 && frame["pagerDragging"] as? Bool == false
           }) {
          // Retry only a stationary touch cancelled by UIKit before the pager moved.
          drag(from: returnStart, to: returnEnd)
        }
      }
      waitPage("Records", target: firstCard)
    }
    pageFromRecordCard(short: true)
    waitPage("Records", target: firstCard)
    pageFromRecordGutter(short: true)
    waitPage("Records", target: firstCard)
    revealInsight()
    snapshot("baseline-row-action")
    firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.3)).tap()
    waitPage("Records", target: firstCard)
  }
  func test03KeyboardComposerAndHistory() {
    launch(); conversation()
    let input = app.textViews["message-draft"]
    snapshot("chat-composer-idle")
    input.tap(); typeDraft("SYNTHETIC GET-366 draft\nSecond line\nThird line", into: input)
    XCTAssertTrue(app.keyboards.firstMatch.exists)
    XCTAssertTrue(app.buttons["Send message"].isHittable)
    snapshot("baseline-keyboard")
    app.swipeDown(velocity: .slow)
    snapshot("baseline-history-with-draft")
    XCTAssertEqual(input.value as? String, "SYNTHETIC GET-366 draft\nSecond line\nThird line")
    app.buttons["chat-expand-draft"].tap()
    XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 5))
    snapshot("baseline-full-draft")
    app.buttons["Done"].tap()
    XCTAssertTrue(input.waitForExistence(timeout: 5))
    XCTAssertTrue((input.value as? String ?? "").contains("SYNTHETIC GET-366"))
    app.terminate(); app.launch()
    XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 30)); conversation()
    XCTAssertTrue((input.value as? String ?? "").contains("SYNTHETIC GET-366"))
  }
  func test04UnicodeExpansionAndLargeText() {
    launch(large: true)
    let expand = app.buttons["record-expand-" + firstID]
    let records = app.descendants(matching: .any)["workspace-records"].firstMatch
    scrollRecords(in: records) { expand.isHittable }
    XCTAssertTrue(expand.isHittable)
    expandRecord(expand)
    snapshot("baseline-large-expanded")
    app.swipeUp(velocity: .slow); app.swipeDown(velocity: .slow)
    XCTAssertFalse(app.navigationBars["Edit record"].exists)
  }
  func test05ReducedMotionAndInterruptedControls() {
    launch(reduced: true)
    for _ in 0..<3 {
      openAgentSpace()
      XCTAssertTrue(app.navigationBars.firstMatch.waitForExistence(timeout: 8))
      snapshot("baseline-reduced-settings")
      app.navigationBars["Agent Space"].buttons["Close"].tap()
      XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 8))
    }
  }
  func test06ScrollingAndStableExpansion() {
    launch()
    for _ in 0..<7 { app.swipeUp(velocity: .fast) }
    snapshot("baseline-deep-feed")
    for _ in 0..<7 { app.swipeDown(velocity: .fast) }
    XCTAssertFalse(app.navigationBars["Edit record"].exists)
    app.buttons["workspace-menu"].tap(); app.buttons["workspace-menu-chat"].tap()
    XCTAssertTrue(app.textViews["message-draft"].waitForExistence(timeout: 10))
    for _ in 0..<3 { app.swipeDown(velocity: .fast); app.swipeUp(velocity: .fast) }
    snapshot("baseline-chat-scroll")
  }
  func test07DirectButtonRoutingRegression() {
    launch()
    let search = app.buttons["workspace-search"]
    XCTAssertTrue(search.waitForExistence(timeout: 5))
    XCTAssertGreaterThanOrEqual(search.frame.width, 44)
    XCTAssertGreaterThanOrEqual(search.frame.height, 44)
    search.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5)).tap()
    let field = app.textFields["record-search-query"]
    XCTAssertTrue(field.waitForExistence(timeout: 5), "Outer button area opens a visible search field")
    XCTAssertTrue(field.isHittable)
    field.tap(); field.typeText("SYNTHETIC")
    snapshot("search-reachable")
    app.buttons["record-search-done"].tap()

    let button = app.buttons["record-expand-" + firstID]
    XCTAssertGreaterThanOrEqual(button.frame.height, 44)
    button.tap(); waitLabel(button, "Collapse")
    let path = root + "/events-" + runName + ".jsonl"
    let rows = (try! String(contentsOfFile: path, encoding: .utf8)).split(separator: "\n").compactMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
    let start = rows.lastIndex { $0["event"] as? String == "launch" } ?? 0
    let current = Array(rows[start...])
    XCTAssertTrue(current.contains { $0["event"] as? String == "press-state" && $0["pressed"] as? Bool == true }, "Explicit expansion must use its Button press feedback")
    XCTAssertFalse(current.contains { $0["event"] as? String == "single-tap" }, "Explicit button must not wait for the card double-tap recognizer")
  }
  func testDelayedWithdrawalClosesSearchEditorWithoutSubmitting() async throws {
    launch(reduced: true, dark: true, requireFirstFixture: false)
    let rows = try XCTUnwrap(config["fixtures"] as? [[String: Any]])
    let id = try XCTUnwrap(rows.first { $0["index"] as? Int == 2 }?["id"] as? String)
    let initial = try await serviceRecord(id)
    control("short-note-read", ["status": 403, "hold": true])
    defer { control("short-note-read", ["status": 0]) }
    let query = app.textFields["record-search-query"]
    tapAndWait(app.buttons["workspace-search"], for: query)
    query.tap()
    query.typeText("SYNTHETIC GET-366 SHORT")
    let edit = app.buttons["record-search-edit"]
    tapAndWait(app.buttons["record-search-hit-" + id], for: edit)
    let editor = app.textViews["record-edit-draft"]
    tapAndWait(edit, for: editor)
    editor.tap()
    editor.typeText(" Private draft")
    let text = try XCTUnwrap(editor.value as? String)
    XCTAssertTrue(text.contains("Private draft"))
    let persisted = NSPredicate { _, _ in
      (try? self.currentRunEvents())?.contains {
        $0["event"] as? String == "record-editor-checkpoint" && $0["id"] as? String == id &&
          $0["bytes"] as? Int == text.utf8.count
      } == true
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: persisted, object: nil)], timeout: 6)
    let save = app.buttons["record-edit-save"]
    XCTAssertTrue(save.isEnabled)
    control("short-note-read", ["status": 403])
    XCTAssertTrue(editor.waitForNonExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["record-search-unavailable"].waitForExistence(timeout: 5))
    XCTAssertFalse(save.exists || edit.exists || app.buttons["record-search-copy"].exists)
    snapshot("search-revoked-while-editing")
    control("short-note-read", ["status": 0])
    let unchanged = try await serviceRecord(id)
    XCTAssertEqual(try XCTUnwrap(unchanged["version"] as? Int), try XCTUnwrap(initial["version"] as? Int))
    XCTAssertEqual(unchanged["text"] as? String, initial["text"] as? String)
  }

  func testSearchReaderRetainsOfflineTextUntilExplicitDenial() throws {
    launch(reduced: true, large: true, dark: true, requireFirstFixture: false)
    let rows = try XCTUnwrap(config["fixtures"] as? [[String: Any]])
    let id = try XCTUnwrap(rows.first { $0["index"] as? Int == 2 }?["id"] as? String)
    control("short-note-read", ["status": 503])
    defer { control("short-note-read", ["status": 0]) }
    let query = app.textFields["record-search-query"]
    tapAndWait(app.buttons["workspace-search"], for: query)
    query.tap()
    query.typeText("SYNTHETIC GET-366 SHORT")
    let hit = app.buttons["record-search-hit-" + id]
    let reference = app.buttons["record-search-reference"]
    tapAndWait(hit, for: reference)
    let copy = app.buttons["record-search-copy"]
    XCTAssertTrue(copy.waitForExistence(timeout: 5))
    let words = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC GET-366 SHORT.")).firstMatch
    XCTAssertTrue(words.waitForExistence(timeout: 5))
    snapshot("search-reader-offline")
    XCUIDevice.shared.press(.home)
    control("short-note-read", ["status": 403])
    app.activate()
    let unavailable = app.staticTexts["record-search-unavailable"]
    XCTAssertTrue(unavailable.waitForExistence(timeout: 10))
    XCTAssertTrue(copy.waitForNonExistence(timeout: 4))
    XCTAssertFalse(reference.exists)
    XCTAssertFalse(words.exists)
    snapshot("search-reader-revoked")
    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(query.waitForExistence(timeout: 6))
    XCTAssertFalse(hit.exists, "The old remote result cannot repopulate the inaccessible row")
  }

  func testNotesSearchControlsReflowAtAccessibilitySize() {
    launch(reduced: true, dark: true, accessibility: true, requireFirstFixture: false)
    let query = app.textFields["record-search-query"]
    tapAndWait(app.buttons["workspace-search"], for: query)
    query.tap()
    query.typeText("SYNTHETIC")
    let filters = app.buttons["record-search-filters"]
    let tag = app.textFields["record-search-filter-tag"]
    tapAndWait(filters, for: tag)
    tag.tap()
    tag.typeText("synthetic/travel/a-long-tag-for-reading")
    let removeTag = app.buttons["record-search-clear-tag"]
    tapAndWait(app.buttons["record-search-apply-filters"], for: removeTag)
    let ask = app.buttons["record-search-ask-ai"]
    let done = app.buttons["record-search-done"]
    let clear = app.buttons["record-search-clear"]
    for button in [filters, ask, done, removeTag, clear] {
      XCTAssertTrue(button.isHittable)
      XCTAssertGreaterThanOrEqual(button.frame.height, 44)
      XCTAssertGreaterThanOrEqual(button.frame.width, 44)
      XCTAssertTrue(app.frame.contains(button.frame))
    }
    XCTAssertFalse(removeTag.frame.intersects(ask.frame))
    XCTAssertFalse(ask.frame.intersects(done.frame))
    snapshot("notes-search-accessibility")
    tapAndWait(clear, for: ask, toAppear: false)
    XCTAssertTrue(removeTag.isHittable, "Clearing words must retain the tag")
    query.typeText("SHORT")
    XCTAssertTrue(ask.waitForExistence(timeout: 5), "Typing can resume immediately")
    tapAndWait(removeTag, for: removeTag, toAppear: false)
    XCTAssertEqual(query.value as? String, "SHORT")
    done.tap()
  }

  func testMultipleUnsentReferencesKeepComposerReachable() async throws {
    launch(requireFirstFixture: false)
    let before = try await referenceStatus()
    let fixtures = try XCTUnwrap(config["fixtures"] as? [[String: Any]])
    let composer = app.textViews["message-draft"]
    for (index, keyword) in [(2, "SHORT"), (1, "UNICODE"), (0, "LONG FIRST")] {
      let id = try XCTUnwrap(fixtures.first { $0["index"] as? Int == index }?["id"] as? String)
      let query = app.textFields["record-search-query"]
      tapAndWait(app.buttons["workspace-search"], for: query)
      query.tap()
      query.typeText("SYNTHETIC GET-366 " + keyword)
      let result = app.buttons["record-search-hit-" + id]
      let reference = app.buttons["record-search-reference"]
      tapAndWait(result, for: reference)
      reference.tap()
      waitPage("Conversation", target: composer)
      if index != 0 {
        pageButton("Records").tap()
        waitPage("Records", target: app.buttons["workspace-search"])
      }
    }
    let tray = app.scrollViews["chat-draft-references"]
    XCTAssertTrue(tray.waitForExistence(timeout: 5))
    XCTAssertLessThanOrEqual(tray.frame.maxY, composer.frame.minY)
    XCTAssertLessThan(tray.frame.height, app.frame.height / 3)
    XCTAssertTrue(composer.isHittable)
    snapshot("chat-unsent-references")
    for _ in 0..<3 {
      let remove = app.buttons.matching(NSPredicate(format: "label == %@", "Remove unsent reference"))
        .allElementsBoundByIndex.first { $0.isHittable }
      try XCTUnwrap(remove).tap()
    }
    XCTAssertTrue(tray.waitForNonExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Remove unsent reference"].exists)
    try await assertNoReferenceDispatch(since: before)
  }

  func testNotesAskAISendsActiveSearch() async throws {
    launch(requireFirstFixture: false)
    conversation()
    let draftMarker = "SYNTHETIC ordinary chat draft " + UUID().uuidString
    let chatInput = app.textViews["message-draft"]
    tapAndWait(chatInput, for: app.keyboards.firstMatch)
    replaceChatDraft(chatInput, with: draftMarker)
    browseChatHistory()
    records(requireFirstFixture: false)
    let before = try await setupStatus()
    let search = app.buttons["workspace-search"]
    search.tap()
    let query = app.textFields["record-search-query"]
    XCTAssertTrue(query.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["record-search-ask-ai"].exists)
    let question = "SYNTHETIC GET-366 SHORT"
    query.tap()
    query.typeText(question)
    let ask = app.buttons["record-search-ask-ai"]
    XCTAssertTrue(ask.waitForExistence(timeout: 10))
    ask.tap()
    XCTAssertTrue(app.navigationBars["Notes research"].waitForExistence(timeout: 5))
    let asked = app.staticTexts[question]
    XCTAssertTrue(asked.waitForExistence(timeout: 10), "Ask AI sends the first scoped question without a second tap")
    snapshot("notes-ask-ai-question")
    let reply = app.staticTexts["Synthetic reply about the short note."]
    XCTAssertTrue(reply.waitForExistence(timeout: 15))
    XCTAssertTrue(app.buttons["Open source, version 1"].exists)
    let submitted = try await setupStatus()
    XCTAssertEqual(submitted["runs"] as? Int, (before["runs"] as? Int ?? -1) + 1)
    app.navigationBars["Notes research"].buttons.firstMatch.tap()
    app.buttons["record-search-done"].tap()
    conversation()
    XCTAssertEqual(chatInput.value as? String, draftMarker)
    XCTAssertFalse(asked.exists, "Notes research does not add a turn to Main")
  }
  func control(_ route: String, _ body: [String: Any]) {
    var request = URLRequest(url: URL(string: (config["origin"] as! String) + "/qa/" + route)!, timeoutInterval: 10)
    request.httpMethod = "POST"; request.httpBody = try! JSONSerialization.data(withJSONObject: body); request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let session = URLSession(configuration: .ephemeral)
    defer { session.invalidateAndCancel() }
    let ready = expectation(description: "Synthetic fixture control \(route) completed")
    let verify: @Sendable (Data?, URLResponse?, Error?) -> Void = { _, response, error in
      XCTAssertNil(error, route); XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, route); ready.fulfill()
    }
    // Reset is idempotent. A timed-out teardown may have completed on the server,
    // so retry only this operation and still require a successful response.
    if route == "reset-controls" {
      var recovery = request
      recovery.timeoutInterval = 20
      let recoveryRequest = recovery
      session.dataTask(with: request) { data, response, error in
        if (error as? URLError)?.code == .timedOut {
          print("Retrying synthetic fixture reset after a timeout.")
          session.dataTask(with: recoveryRequest, completionHandler: verify).resume()
        } else {
          verify(data, response, error)
        }
      }.resume()
      wait(for: [ready], timeout: 32)
    } else {
      session.dataTask(with: request, completionHandler: verify).resume()
      wait(for: [ready], timeout: 12)
    }
  }
  func test08HistoryDuringDelayedUpdates() {
    launch(); conversation()
    let input = app.textViews["message-draft"]
    input.tap(); input.typeText("SYNTHETIC GET-366 streaming viewport check")
    app.buttons["Send message"].tap()
    let reply = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Synthetic reply")).firstMatch
    XCTAssertTrue(reply.waitForExistence(timeout: 20), "The synthetic reply must appear after sending")
    // The live reply can grow between delivered gestures. Establish an actual
    // visible history anchor before checking that later updates preserve it.
    var visible: [XCUIElement] = []
    for _ in 0..<6 {
      drag(from: CGVector(dx: 0.5, dy: 0.28), to: CGVector(dx: 0.5, dy: 0.5), duration: 0.1)
      visible = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "SYNTHETIC GET-366 MESSAGE")).allElementsBoundByIndex.filter {
        $0.isHittable && $0.frame.minY > 100 && $0.frame.minY < 550
      }
      if !visible.isEmpty { break }
    }
    snapshot("history-arrival")
    XCTAssertFalse(visible.isEmpty, "A real historical message must be visible before the delayed-update check")
    let anchor = visible[0]; let before = anchor.frame.minY
    control("delay", ["milliseconds": 1500])
    control("message", ["text": "This generated update must preserve historical reading."])
    let settled = expectation(description: "Wait for synthetic stream and delayed sync")
    DispatchQueue.main.asyncAfter(deadline: .now() + 10) { settled.fulfill() }
    wait(for: [settled], timeout: 12)
    XCTAssertTrue(anchor.exists); XCTAssertEqual(anchor.frame.minY, before, accuracy: 8)
    XCTAssertTrue(input.isHittable)
    snapshot("baseline-history-during-stream")
    control("delay", ["milliseconds": 0])
  }
  func test09CancelledRowReveal() throws {
    launch()
    firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.4))
      .press(forDuration: 0.05,
        thenDragTo: firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.69, dy: 0.4)),
        withVelocity: XCUIGestureVelocity(rawValue: 30), thenHoldForDuration: 0.6)
    waitPage("Records", target: firstCard)
    XCTAssertFalse(app.buttons["record-insight-" + firstID].isHittable)
    XCTAssertTrue(try referenceSelections().isEmpty, "A short canceled drag must not select a reference")
    snapshot("baseline-canceled-reveal")
    pageFromRecordCard()
    XCTAssertEqual(XCTWaiter.wait(for: [pageExpectation("Conversation")], timeout: 6), .completed)
  }
  func testNotesChatSourceContinuity() async throws {
    launch(dark: true, requireFirstFixture: false)
    let notes = app.buttons["workspace-page-notes"]
    let chat = app.buttons["workspace-page-chat"]
    let composer = app.textViews["message-draft"]
    let draft = "SYNTHETIC draft kept across the workspace"
    XCTAssertTrue(chat.waitForExistence(timeout: 5))
    XCTAssertTrue(chat.isHittable)
    chat.tap()
    XCTAssertTrue(composer.waitForExistence(timeout: 8))
    clearComposer(composer)
    let before = try await referenceStatus()
    composer.typeText(draft)
    notes.tap()
    let viewport = app.descendants(matching: .any)["workspace-records"].firstMatch
    waitPage("Records", target: viewport)
    XCTAssertFalse(app.staticTexts["records-day-heading"].exists)
    let timestamp = viewport.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-timestamp-"))
      .allElementsBoundByIndex.first(where: { $0.isHittable })
    XCTAssertNotNil(timestamp, "The visible cards show their timestamps")
    app.swipeUp(velocity: .slow)
    let headerHidden = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      !chat.exists || chat.frame.maxY <= viewport.frame.minY
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [headerHidden], timeout: 4), .completed,
      "The header leaves the reading viewport while scrolling into older notes")
    drag(from: CGVector(dx: 0.5, dy: 0.35), to: CGVector(dx: 0.5, dy: 0.42), velocity: 150)
    XCTAssertTrue(chat.waitForExistence(timeout: 4))
    XCTAssertTrue(chat.isHittable, "A short reverse drag restores navigation")
    let visible = viewport.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-card-"))
      .allElementsBoundByIndex.first { $0.isHittable && viewport.frame.contains($0.frame) }
    let anchor = try XCTUnwrap(visible)
    let position = anchor.frame.minY
    snapshot("notes-chat-dark-notes")

    app.buttons["workspace-search"].tap()
    let query = app.textFields["record-search-query"]
    XCTAssertTrue(query.waitForExistence(timeout: 5))
    query.typeText("SYNTHETIC GET-366 SHORT")
    let shortID = try XCTUnwrap((config["fixtures"] as? [[String: Any]])?
      .first { $0["index"] as? Int == 2 }?["id"] as? String)
    let result = app.buttons["record-search-hit-" + shortID]
    XCTAssertTrue(result.waitForExistence(timeout: 8))
    result.tap()
    app.buttons["record-search-reference"].tap()
    waitPage("Conversation", target: composer)
    XCTAssertEqual(composer.value as? String, draft)

    let reference = app.buttons["Open unsent reference, version 1"]
    XCTAssertTrue(reference.isHittable)
    reference.tap()
    XCTAssertTrue(app.navigationBars["Source"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["SYNTHETIC GET-366 SHORT."].exists)
    snapshot("notes-chat-dark-source")
    app.buttons["source-return-to-chat"].tap()
    XCTAssertTrue(composer.isHittable)
    XCTAssertEqual(composer.value as? String, draft)
    snapshot("notes-chat-dark-draft")

    notes.tap()
    waitPage("Records", target: anchor)
    XCTAssertEqual(anchor.frame.minY, position, accuracy: 8)
    chat.tap()
    waitPage("Conversation", target: composer)
    XCTAssertEqual(composer.value as? String, draft)
    try await assertNoReferenceDispatch(since: before)
    reopenSavedComposerDraft(composer, text: draft, dark: true)
    try await assertNoReferenceDispatch(since: before)
    app.buttons["Remove unsent reference"].tap()
    clearComposer(composer)
    notes.tap()
    waitPage("Records", target: viewport)

    app.terminate()
    launch(dark: true, requireFirstFixture: false, maximumText: true, reduceTransparency: true)
    XCTAssertTrue(notes.isHittable && chat.isHittable)
    snapshot("notes-maximum-text-opaque-switch")
    tapAndWait(chat, for: composer)
    waitPage("Conversation", target: composer)
    XCTAssertTrue(notes.isHittable)
    let voice = app.buttons["chat-voice"]
    XCTAssertTrue(voice.isHittable)
    XCTAssertGreaterThanOrEqual(voice.frame.width, 44)
    snapshot("chat-maximum-text-opaque-switch")
    notes.tap()
    waitPage("Records", target: viewport)
  }

  func test10ImageAndReferenceControls() {
    launch()
    let preview = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Image preview")).firstMatch
    for _ in 0..<3 { if preview.exists { break }; app.swipeUp(velocity: .slow) }
    XCTAssertTrue(preview.waitForExistence(timeout: 10))
    for _ in 0..<3 where !preview.isHittable { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(preview.isHittable)
    snapshot("image-before-tap")
    preview.tap()
    let photoOpened = app.navigationBars["Photo"].waitForExistence(timeout: 6)
    snapshot("image-open-state")
    XCTAssertTrue(photoOpened)
    snapshot("baseline-photo-viewer")
    app.buttons["Done"].tap()
    for _ in 0..<4 { if firstCard.isHittable { break }; app.swipeDown(velocity: .fast) }
    app.buttons["record-more-" + firstID].tap()
    app.buttons["record-focus-reference"].tap()
    XCTAssertTrue(app.buttons["discussion-source"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.textViews["discussion-draft"].exists)
    for id in ["chat-attach", "chat-emoji", "chat-voice"] {
      XCTAssertTrue(app.buttons[id].exists, "Missing shared input control: " + id)
    }
    snapshot("baseline-note-discussion")
    app.buttons["close-note-discussion"].tap()
    XCTAssertTrue(app.textViews["message-draft"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["Remove unsent reference"].exists)
  }
  func test11CloseRowBeforePaging() throws {
    launch()
    // This app retains owner-bound drafts across launches. Establish an empty
    // reference through normal UI before testing whether a canceled swipe adds one.
    conversation()
    waitPage("Conversation", target: app.textViews["message-draft"])
    if app.buttons["Remove unsent reference"].exists { app.buttons["Remove unsent reference"].tap() }
    XCTAssertFalse(app.buttons["Remove unsent reference"].exists)
    records()
    waitPage("Records", target: firstCard)
    revealInsight()
    // Reverse the partial leading reveal over the card body, not its action.
    let y = firstCard.frame.midY / app.frame.height
    drag(from: CGVector(dx: 0.8, dy: y), to: CGVector(dx: 0.3, dy: y))
    waitPage("Records", target: firstCard)
    XCTAssertFalse(app.buttons["record-insight-" + firstID].isHittable)
    XCTAssertTrue(try referenceSelections().isEmpty, "Reversing a partial reveal must close it without selection")
    pageFromRecordCard()
    waitPage("Conversation", target: app.textViews["message-draft"])
    XCTAssertFalse(app.buttons["Remove unsent reference"].exists)
  }
  func test12ReturnToLatestAndAttachmentTray() {
    app.resetAuthorizationStatus(for: .photos)
    // Earlier cases intentionally append replies. Name this case's actual
    // latest message rather than assuming the seed's message 99 is still last.
    let newestText = "Return-to-latest sentinel " + phase
    control("message", ["text": newestText])
    launch()
    XCTAssertFalse(app.buttons["records-latest"].isHittable)
    // Scroll beyond one viewport before checking the return affordance. A
    // cancelled synthesized gesture must not leave this preparation halfway.
    for _ in 0..<4 {
      if app.buttons["records-latest"].exists { break }
      app.collectionViews.firstMatch.swipeUp()
    }
    XCTAssertTrue(app.buttons["records-latest"].waitForExistence(timeout: 8))
    snapshot("records-return-arrow")
    app.buttons["records-latest"].tap()
    XCTAssertTrue(firstCard.waitForExistence(timeout: 8))
    XCTAssertTrue(firstCard.isHittable)
    XCTAssertFalse(app.buttons["records-latest"].exists)
    // A recycled/returned row must not leave the pager waiting on old cells.
    pageFromRecordGutter()
    waitPage("Conversation", target: app.textViews["message-draft"])
    drag(from: CGVector(dx: 0.2, dy: 0.45), to: CGVector(dx: 0.8, dy: 0.45))
    waitPage("Records", target: firstCard)
    conversation()
    openChatAttachments(expectingPhotoPrompt: true)
    XCTAssertTrue(app.buttons["Photos"].waitForExistence(timeout: 4))
    XCTAssertTrue(app.buttons["Files"].exists)
    XCTAssertTrue(app.buttons["Message"].exists)
    snapshot("attachment-tray")
    app.buttons["Message"].tap()
    let input = app.textViews["message-draft"]
    input.typeText("x")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 4))
    assertChatKeyboardAction()
    input.typeText(XCUIKeyboardKey.delete.rawValue)
    browseChatHistory()
    snapshot("chat-return-arrow")
    app.buttons["chat-latest"].tap()
    let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == false"), object: app.buttons["chat-latest"])
    XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 8), .completed)
    let newest = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", newestText)).firstMatch
    XCTAssertTrue(newest.isHittable)
  }
  func test13RapidPageReversal() {
    launch()
    for _ in 0..<3 {
      app.buttons["workspace-menu"].tap(); app.buttons["workspace-menu-chat"].tap()
      // Intervene in the 360 ms settlement with a real touch and reverse drag.
      drag(from: CGVector(dx: 0.15, dy: 0.45), to: CGVector(dx: 0.9, dy: 0.45), duration: 0.05, velocity: 700)
      if currentPage == "Conversation" { records() }
      waitPage("Records", target: firstCard)
      pageFromRecordGutter(short: true)
      waitPage("Records", target: firstCard)
    }
    snapshot("rapid-reversal")
  }

  func test14RecoveredVoiceDraftAndPlayback() async throws {
    launch(undo: true, requireFirstFixture: false)
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]) }
    XCTAssertFalse(app.buttons["capture-undo-voice-queued"].exists)
    tapAndWait(app.buttons["workspace-menu"], for: app.buttons["Unsent captures"], atCenter: true)
    tapAndWait(app.buttons["Unsent captures"], for: app.navigationBars["Unsent captures"])
    app.buttons.containing(.staticText, identifier: "Voice draft").firstMatch.tap()
    let editor = app.textViews["capture-edit-text"]
    XCTAssertTrue(editor.waitForExistence(timeout: 8))
    let play = app.buttons["voice-play"].firstMatch
    XCTAssertTrue(play.waitForExistence(timeout: 8))
    play.tap()
    let waveform = app.descendants(matching: .any)["voice-seek"].firstMatch
    XCTAssertTrue(waveform.waitForExistence(timeout: 8))
    waveform.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    editor.tap(); editor.typeText("Synthetic caption retained after restart")
    app.buttons["Done"].tap()
    app.terminate(); launch(undo: true, requireFirstFixture: false)
    tapAndWait(app.buttons["workspace-menu"], for: app.buttons["Unsent captures"], atCenter: true)
    tapAndWait(app.buttons["Unsent captures"], for: app.navigationBars["Unsent captures"])
    app.buttons.containing(.staticText, identifier: "Synthetic caption retained after restart").firstMatch.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 8))
    XCTAssertEqual(editor.value as? String, "Synthetic caption retained after restart")
    snapshot("voice-recovered-editor")
    app.buttons["capture-edit-send"].tap()
    XCTAssertFalse(app.buttons["capture-undo-voice-queued"].exists)
    XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 8))
    let queued = app.descendants(matching: .any)["pending-record-deead372-0000-4000-8000-000000000001"].firstMatch
    XCTAssertTrue(queued.waitForExistence(timeout: 8), "The playable audio card must be visible before reconnect")
    assertOfflineVoicePlayback(in: queued)
    control("capture-gate", ["offline": false])
    let card = app.descendants(matching: .any)["record-card-deead372-0000-4000-8000-000000000001"].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 20))
    XCTAssertTrue(card.buttons["voice-play"].firstMatch.exists)
    snapshot("voice-saved-card")
    // The center of a short audio card can be the seek control. Keep
    // seeking and the caption's long-press menu independently testable.
    let caption = card.staticTexts.matching(NSPredicate(format: "label == %@", "Synthetic caption retained after restart")).firstMatch
    XCTAssertTrue(caption.waitForExistence(timeout: 5))
    caption.press(forDuration: 0.7)
    XCTAssertTrue(app.buttons["record-focus-original"].waitForExistence(timeout: 5))
    let attach = app.buttons["record-focus-transcribe"]
    snapshot("voice-caption-actions")
    XCTAssertTrue(attach.waitForExistence(timeout: 5), "The original card and its actions agree about first transcription")
    XCTAssertTrue(attach.isEnabled)
    XCTAssertTrue(attach.label.contains("Transcribe") && !attach.label.contains("again"),
      "A caption can receive a separate first transcript. Opening actions never requests it.")
    app.buttons["record-focus-close"].tap()
    XCTAssertTrue(caption.waitForExistence(timeout: 5))

    try await assertSyncedVoiceBytes(recordID: "deead372-0000-4000-8000-000000000001", fixtureName: "SYNTHETIC-recovery.wav", expectTranscription: false)
  }

  private func saveFreshOfflineVoice(alongside companion: String? = nil) async throws -> (String, Int) {
    app.terminate()
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, offlineRecorder: true, editPhoto: companion != nil)
    if let companion {
      XCTAssertTrue(app.buttons["record-more-" + companion].waitForExistence(timeout: 20))
    }
    let recordVoice = app.buttons["capture-direct-voice"]
    let finish = app.buttons["capture-voice-finish"]
    let cancel = app.buttons["capture-voice-cancel"]
    let choice = app.descendants(matching: .any)["voice-transcribe-choice"].firstMatch
    // Earlier acceptance cases may have appended dozens of notes. This
    // scenario starts at the recorder, not a particular historical cell.
    waitPage("Records", target: recordVoice)
    tapAndWait(recordVoice, for: finish)
    let recording = NSPredicate(format: "exists == true AND enabled == true AND hittable == true")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: recording, object: finish)], timeout: 8)
    let warmEvent = try XCTUnwrap(sharedVoiceEvents().last { $0["event"] as? String == "offline-voice-started" })
    let warmID = try XCTUnwrap(warmEvent["id"] as? String)
    revealVoiceOptions()
    XCTAssertTrue(choice.waitForExistence(timeout: 8), "The online capability and consent must load first")
    if choice.value as? String != "On" { choice.tap() }
    XCTAssertEqual(choice.value as? String, "On")
    cancel.tap()

    let before = try await sharedVoiceStatus()
    let providerBefore = try XCTUnwrap(before["provider"] as? Int)
    control("capture-gate", ["offline": true])
    app.terminate()
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, offlineRecorder: true, editPhoto: companion != nil)
    waitPage("Records", target: recordVoice)
    tapAndWait(recordVoice, for: finish)
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: recording, object: finish)], timeout: 8)
    revealVoiceOptions()
    XCTAssertTrue(choice.waitForExistence(timeout: 8))
    XCTAssertEqual(choice.value as? String, "On")
    XCTAssertTrue(choice.label.contains("Transcribe when available"))

    let event = try XCTUnwrap(sharedVoiceEvents().last { $0["event"] as? String == "offline-voice-started" })
    let recordID = try XCTUnwrap(event["id"] as? String)
    XCTAssertNotEqual(recordID, warmID, "The offline save must refer to the new recording")
    finish.tap()
    let saveDraft = app.buttons["voice-review-save"]
    XCTAssertTrue(saveDraft.waitForExistence(timeout: 8))
    saveDraft.tap()
    let pending = app.descendants(matching: .any)["pending-record-" + recordID].firstMatch
    XCTAssertTrue(pending.waitForExistence(timeout: 8))
    let viewport = app.frame
    let foreground = NSPredicate { _, _ in
      guard pending.exists else { return false }
      let frame = pending.frame
      return !frame.isEmpty && frame.midY > viewport.minY && frame.midY < viewport.maxY
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: foreground, object: pending)], timeout: 12)
    return (recordID, providerBefore)
  }

  private func openSyncNote(_ id: String) -> XCUIElement {
    let action = app.buttons["workspace-menu-sync"]
    tapAndWait(app.buttons["workspace-menu"], for: action)
    let row = app.buttons["sync-note-" + id].firstMatch
    tapAndWait(action, for: row)
    XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 6))
    XCTAssertGreaterThanOrEqual(row.frame.height, 44)
    return row
  }

  func testRecoveryKeepsHealthyNotesAndOffersVerifiedFiles() {
    for accessible in [false, true] {
      app.terminate()
      app.launchEnvironment = ["TORMIE_QA_RUN": runName, "TORMIE_QA_UNREADABLE_CAPTURE": "1",
        "TORMIE_QA_ACCESSIBILITY_TEXT": accessible ? "1" : "0", "TORMIE_QA_DARK": accessible ? "1" : "0",
        "TORMIE_QA_REDUCE_MOTION": accessible ? "1" : "0"]
      app.launch()
      let issue = app.buttons["sync-recover-note"].firstMatch
      XCTAssertTrue(issue.waitForExistence(timeout: 20))
      XCTAssertGreaterThanOrEqual(issue.frame.height, 44)
      let healthy = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'sync-note-'")).firstMatch
      XCTAssertTrue(healthy.waitForExistence(timeout: 6))
      snapshot(accessible ? "recovery-queue-accessible" : "recovery-queue")
      let copy = app.buttons["recovery-copy"].firstMatch
      tapAndWait(issue, for: copy)
      XCTAssertTrue(app.staticTexts["Synthetic evening walk by the river"].waitForExistence(timeout: 8))
      snapshot(accessible ? "recovery-detail-accessible" : "recovery-detail")
      let export = app.buttons["recovery-export"].firstMatch
      for _ in 0..<4 where !export.isHittable { app.swipeUp() }
      XCTAssertTrue(export.wait(for: \.isHittable, toEqual: true, timeout: 8))
      XCTAssertGreaterThanOrEqual(export.frame.height, 44)
      XCTAssertTrue(app.staticTexts["Synthetic note by the river"].exists)
    }
  }

  func testSyncStatusFollowsAnOfflineRecordingToItsTranscript() async throws {
    // Unresolved edits from a previous scenario must keep their own inbox
    // open. This scenario asserts the last pending recording has finished.
    startWithEmptyOutbox = true
    let (id, baseline) = try await saveFreshOfflineVoice()
    defer {
      control("shared-voice-gate", ["hold": false])
      control("capture-gate", ["offline": false])
    }
    let pending = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let filter = app.buttons["notes-type-text"]
    tapAndWait(pageButton("Records"), for: filter)
    tapAndWait(filter, for: app.buttons["record-type-clear"])
    XCTAssertTrue(pending.waitForNonExistence(timeout: 6))
    conversation()
    let waiting = openSyncNote(id)
    XCTAssertTrue(waiting.label.contains("Recording"))
    XCTAssertTrue(waiting.label.contains("7:25"), "The sync row must use the playable file duration. Found " + waiting.label)
    XCTAssertFalse(waiting.label.contains("SYNTHETIC-offline-original"))
    snapshot("sync-inbox-offline")
    tapAndWait(waiting, for: pending, from: waiting, timeout: 8)
    XCTAssertTrue(pending.buttons["voice-play"].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 6))
    XCTAssertFalse(app.buttons["record-type-clear"].exists)
    snapshot("sync-inbox-return")
    let row = openSyncNote(id)
    control("shared-voice-gate", ["hold": true])
    control("capture-gate", ["offline": false])
    let processing = NSPredicate(format: "label CONTAINS %@", "Transcribing")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: processing, object: row)], timeout: 35)
    XCTAssertEqual(app.buttons.matching(identifier: "sync-note-" + id).count, 1)
    snapshot("sync-inbox-processing")
    control("shared-voice-gate", ["hold": false])
    XCTAssertTrue(row.waitForNonExistence(timeout: 35))
    let done = app.descendants(matching: .any)["sync-notes-finished"].firstMatch
    XCTAssertTrue(done.waitForExistence(timeout: 8))
    snapshot("sync-inbox-finished")
    app.buttons["settings-done"].tap()
    let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(card.staticTexts["SYNTHETIC shared recognized words."].waitForExistence(timeout: 8))
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["provider"] as? Int, baseline + 1)
  }

  func testOfflinePlaybackRecoversWhenTheSameFileReturns() async throws {
    let (id, providerBefore) = try await saveFreshOfflineVoice()
    defer { control("capture-gate", ["offline": false]) }
    let card = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let local = NSPredicate { _, _ in
      (try? self.sharedVoiceEvents())?.contains {
        $0["event"] as? String == "verified-local-recording" && $0["id"] as? String == id
      } == true
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: local, object: nil)], timeout: 8)
    let event = try XCTUnwrap(sharedVoiceEvents().last {
      $0["event"] as? String == "verified-local-recording" && $0["id"] as? String == id
    })
    let file = URL(fileURLWithPath: try XCTUnwrap(event["file"] as? String))
    let original = try Data(contentsOf: URL(fileURLWithPath: root + "/SYNTHETIC-offline-original-445.m4a"))
    let held = file.appendingPathExtension("qa-held")
    let files = FileManager.default
    guard !original.isEmpty, try Data(contentsOf: file) == original,
      !files.fileExists(atPath: held.path) else { XCTFail("Expected the isolated 445-second fixture"); return }
    let reopen = card.buttons["pending-audio-open"].firstMatch
    let share = card.descendants(matching: .any)["pending-share-original"].firstMatch
    for automatic in [false, true] {
      app.terminate()
      try files.moveItem(at: file, to: held)
      defer { if files.fileExists(atPath: held.path) { try? files.moveItem(at: held, to: file) } }
      launch(requireFirstFixture: false, offlineRecorder: true)
      XCTAssertTrue(reopen.waitForExistence(timeout: 8))
      XCTAssertFalse(card.buttons["voice-play"].exists)
      let details = card.buttons["capture-delivery-status"].firstMatch
      tapAndWait(details, for: card.staticTexts["pending-transcription-intent"].firstMatch)
      XCTAssertFalse(share.exists, "Missing files cannot be shared")
      let paused = NSPredicate(format: "label CONTAINS %@", "Sync paused until the recording is available")
      XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: paused, object: details)], timeout: 8), .completed)
      XCTAssertFalse(card.buttons["pending-capture-retry"].exists)
      XCTAssertFalse(card.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", file.lastPathComponent)).firstMatch.exists)
      XCTAssertFalse(card.staticTexts["The local audio can’t be opened right now."].exists)
      if !automatic { snapshot("pending-recording-file-unavailable") }
      if automatic { XCUIDevice.shared.press(.home) }
      try files.moveItem(at: held, to: file)
      if automatic { app.activate() } else { reopen.tap() }
      XCTAssertTrue(reopen.waitForNonExistence(timeout: 5))
      XCTAssertTrue(share.waitForExistence(timeout: 6))
      XCTAssertFalse(details.label.contains("needs attention") || details.label.contains("Sync paused"))
      assertOfflineVoicePlayback(in: card)
      XCTAssertTrue(try Data(contentsOf: file) == original)
      let after = try await sharedVoiceStatus()
      XCTAssertEqual(after["provider"] as? Int, providerBefore)
      // The normal polling timer may resume the existing upload. The isolated
      // store test separately asserts that the local read starts no request.
      if automatic { snapshot("pending-recording-recovered-on-return") }
    }
    control("shared-voice-gate", ["hold": false])
    control("capture-gate", ["offline": false])
    let synced = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(synced.waitForExistence(timeout: 25))
    XCTAssertTrue(synced.staticTexts["SYNTHETIC shared recognized words."].waitForExistence(timeout: 30))
    let counts = try await sharedVoiceStatus()
    XCTAssertEqual(counts["provider"] as? Int, providerBefore + 1)
    try await assertSyncedVoiceBytes(recordID: id, fixtureName: "SYNTHETIC-offline-original-445.m4a", expectTranscription: true)
    snapshot("pending-recording-restored-and-synced")
  }

  func testRecordingDraftSurvivesSpeechArrivingWhileWriting() async throws {
    let (id, baseline) = try await saveFreshOfflineVoice()
    defer {
      control("shared-voice-gate", ["hold": false])
      control("capture-gate", ["offline": false])
    }
    let menu = app.buttons["record-more-" + id].firstMatch
    XCTAssertTrue(menu.waitForExistence(timeout: 8))
    menu.tap()
    let add = app.buttons["Add a caption"].firstMatch
    XCTAssertTrue(add.waitForExistence(timeout: 4))
    add.tap()
    let editor = app.textViews["record-edit-draft"].firstMatch
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    let caption = "Synthetic mist above the harbor"
    editor.tap(); editor.typeText(caption)
    control("shared-voice-gate", ["hold": false])
    control("capture-gate", ["offline": false])
    let authBytes = try Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))
    let auth = try XCTUnwrap(JSONSerialization.jsonObject(with: authBytes) as? [String: Any])
    let token = try XCTUnwrap(auth["access_token"] as? String)
    let origin = try XCTUnwrap(config["origin"] as? String)
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/v1/records/" + id)))
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    var arrived = false
    for _ in 0..<100 {
      let (bytes, response) = try await URLSession.shared.data(for: request)
      if (response as? HTTPURLResponse)?.statusCode == 200,
        let value = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
        let note = value["record"] as? [String: Any], note["version"] as? Int == 2,
        note["text"] as? String == "SYNTHETIC shared recognized words." { arrived = true; break }
      try await Task.sleep(for: .milliseconds(300))
    }
    XCTAssertTrue(arrived, "The shared transcript must be committed before the writer saves")
    XCTAssertEqual(editor.value as? String, caption)
    XCUIDevice.shared.press(.home)
    app.terminate()
    launch(requireFirstFixture: false, offlineRecorder: true)
    let saved = app.descendants(matching: .any)["record-card-" + id].firstMatch
    let speech = saved.staticTexts["SYNTHETIC shared recognized words."].firstMatch
    XCTAssertTrue(speech.waitForExistence(timeout: 25))
    menu.tap()
    let edit = app.buttons["record-focus-edit"]
    XCTAssertTrue(edit.waitForExistence(timeout: 5))
    edit.tap()
    let retain = app.buttons["record-review-use-draft"]
    XCTAssertTrue(retain.waitForExistence(timeout: 8))
    snapshot("caption-after-recognition-compare")
    retain.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 6))
    XCTAssertEqual(editor.value as? String, caption)
    app.buttons["record-edit-save"].tap()
    XCTAssertTrue(saved.staticTexts[caption].waitForExistence(timeout: 15))
    XCTAssertTrue(speech.waitForExistence(timeout: 8))
    try await assertSyncedVoiceBytes(recordID: id, fixtureName: "SYNTHETIC-offline-original-445.m4a",
      expectTranscription: true, authoredCaption: caption)
    let status = try await sharedVoiceStatus()
    XCTAssertEqual(status["provider"] as? Int, baseline + 1)
    snapshot("caption-after-recognition-saved")
  }

  func testVoiceDraftWaitsForExplicitResumeAcrossRelaunch() async throws {
    let (id, baseline) = try await saveFreshOfflineVoice()
    defer {
      control("shared-voice-gate", ["hold": false])
      control("capture-gate", ["offline": false])
    }
    let local = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let disclosure = local.buttons["capture-delivery-status"].firstMatch
    let keep = local.buttons["pending-keep-draft"].firstMatch
    let resume = local.buttons["pending-resume-sync"].firstMatch
    tapAndWait(disclosure, for: keep)
    XCTAssertTrue(keep.isEnabled)
    snapshot("voice-return-to-draft")
    keep.tap()
    XCTAssertTrue(resume.waitForExistence(timeout: 6))
    XCTAssertTrue(disclosure.label.contains("Draft"))
    XCTAssertFalse(local.buttons["pending-capture-retry"].exists)
    snapshot("voice-held-here")
    app.terminate()
    control("shared-voice-gate", ["hold": false])
    control("capture-gate", ["offline": false])
    launch(requireFirstFixture: false, offlineRecorder: true)
    XCTAssertTrue(resume.waitForExistence(timeout: 12))
    XCTAssertTrue(resume.wait(for: \.isEnabled, toEqual: true, timeout: 6))
    assertOfflineVoicePlayback(in: local)
    let still = try await sharedVoiceStatus()
    XCTAssertEqual(still["provider"] as? Int, baseline)
    XCTAssertTrue(local.exists)
    snapshot("voice-draft-online")
    let row = openSyncNote(id)
    XCTAssertTrue(row.label.contains("Sync paused"))
    XCTAssertFalse(app.descendants(matching: .any)["sync-notes-finished"].exists)
    XCTAssertTrue(app.staticTexts["sync-held-guide"].waitForExistence(timeout: 5))
    snapshot("paused-before-phone-switch")
    row.tap()
    XCTAssertTrue(resume.waitForExistence(timeout: 8))
    XCTAssertTrue(resume.wait(for: \.isHittable, toEqual: true, timeout: 8))
    let reviewed = try await sharedVoiceStatus()
    XCTAssertEqual(reviewed["provider"] as? Int, baseline, "Reviewing local originals is not delivery consent")
    resume.tap()
    let saved = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(saved.staticTexts["SYNTHETIC shared recognized words."].firstMatch.waitForExistence(timeout: 35))
    XCTAssertFalse(local.exists)
    let final = try await sharedVoiceStatus()
    XCTAssertEqual(final["provider"] as? Int, baseline + 1)
    try await assertSyncedVoiceBytes(recordID: id, fixtureName: "SYNTHETIC-offline-original-445.m4a", expectTranscription: true)
  }

  func testPendingRecordingKeepsTwoOfflineCaptionsThroughTranscription() async throws {
    let (id, baseline) = try await saveFreshOfflineVoice()
    defer {
      control("shared-voice-gate", ["hold": false])
      control("capture-gate", ["offline": false])
    }
    let local = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let menu = app.buttons["record-more-" + id].firstMatch
    let editor = app.textViews["record-edit-draft"].firstMatch
    let first = "Synthetic north pier"
    let caption = "Synthetic north pier at dusk"
    XCTAssertTrue(menu.waitForExistence(timeout: 8))
    menu.tap()
    let add = app.buttons["Add a caption"].firstMatch
    XCTAssertTrue(add.waitForExistence(timeout: 4))
    add.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["record-caption-explanation"].waitForExistence(timeout: 5))
    editor.tap(); editor.typeText(first)
    snapshot("pending-caption-editor")
    app.buttons["record-edit-save"].firstMatch.tap()
    XCTAssertTrue(local.staticTexts[first].waitForExistence(timeout: 8))
    app.terminate()
    launch(requireFirstFixture: false, offlineRecorder: true)
    XCTAssertTrue(local.staticTexts[first].waitForExistence(timeout: 10))
    let edit = app.buttons["Edit record"].firstMatch
    tapAndWait(menu, for: edit)
    edit.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertEqual(editor.value as? String, first)
    editor.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.15)).tap()
    editor.typeText(" at dusk")
    app.buttons["record-edit-save"].firstMatch.tap()
    XCTAssertTrue(local.staticTexts[caption].waitForExistence(timeout: 8))
    assertOfflineVoicePlayback(in: local)
    snapshot("pending-caption-edited")
    let offline = try await sharedVoiceStatus()
    XCTAssertEqual(offline["provider"] as? Int, baseline)
    control("shared-voice-gate", ["hold": false])
    control("capture-gate", ["offline": false])
    let saved = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(saved.staticTexts[caption].waitForExistence(timeout: 25))
    XCTAssertTrue(saved.staticTexts["SYNTHETIC shared recognized words."].firstMatch.waitForExistence(timeout: 30))
    XCTAssertTrue(saved.staticTexts[caption].exists)
    XCTAssertFalse(local.exists)
    let online = try await sharedVoiceStatus()
    XCTAssertEqual(online["provider"] as? Int, baseline + 1)
    try await assertSyncedVoiceBytes(recordID: id, fixtureName: "SYNTHETIC-offline-original-445.m4a",
      expectTranscription: true, authoredCaption: caption)
    snapshot("pending-caption-and-speech")
  }

  func testSilentRecordingCaptionSurvivesReopenWithoutRetry() async throws {
    let (id, baseline) = try await saveFreshOfflineVoice()
    defer {
      control("shared-voice-gate", ["hold": false])
      control("capture-gate", ["offline": false])
    }
    control("shared-voice-gate", ["no_speech": true])
    control("capture-gate", ["offline": false])
    let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
    let action = card.buttons["record-add-caption"].firstMatch
    XCTAssertTrue(action.waitForExistence(timeout: 25))
    action.tap()
    let editor = app.textViews["record-edit-draft"].firstMatch
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    let caption = "Synthetic rain from a train window"
    editor.tap()
    editor.typeText(caption)
    app.buttons["record-edit-save"].firstMatch.tap()
    XCTAssertTrue(card.staticTexts[caption].waitForExistence(timeout: 15))
    XCTAssertFalse(card.buttons["record-retry-transcription"].exists)
    snapshot("silent-recording-caption-saved")
    try await assertSyncedVoiceBytes(recordID: id, fixtureName: "SYNTHETIC-offline-original-445.m4a",
      expectTranscription: false, authoredCaption: caption)
    app.terminate()
    launch(requireFirstFixture: false, offlineRecorder: true)
    XCTAssertTrue(card.staticTexts[caption].waitForExistence(timeout: 15))
    XCTAssertFalse(action.exists || card.buttons["record-retry-transcription"].exists)
    XCTAssertFalse(card.staticTexts["record-transcription-status"].exists)
    assertOfflineVoicePlayback(in: card)
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["provider"] as? Int, baseline + 1)
    snapshot("silent-recording-caption-reopened")
  }

  func testNoClearSpeechPreservesAudioAndOffersCaptionOrExplicitRetry() async throws {
    let (id, baseline) = try await saveFreshOfflineVoice()
    defer {
      control("shared-voice-gate", ["hold": false])
      control("capture-gate", ["offline": false])
    }
    control("shared-voice-gate", ["no_speech": true])
    control("capture-gate", ["offline": false])
    let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 25))
    let caption = card.buttons["record-add-caption"].firstMatch
    let retry = card.buttons["record-retry-transcription"].firstMatch
    XCTAssertTrue(caption.waitForExistence(timeout: 25))
    XCTAssertTrue(retry.exists && retry.isEnabled)
    let message = card.staticTexts["record-transcription-status"].firstMatch
    XCTAssertEqual(message.label, "No clear speech detected. Recording saved.")
    XCTAssertFalse(card.buttons["record-check-transcription"].exists)
    snapshot("silent-recording-ready")
    assertOfflineVoicePlayback(in: card)
    caption.tap()
    let editor = app.textViews["record-edit-draft"].firstMatch
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["record-edit-save"].isEnabled)
    app.buttons["Cancel"].firstMatch.tap()
    XCTAssertTrue(retry.waitForExistence(timeout: 5))
    let waiting = try await sharedVoiceStatus()
    XCTAssertEqual(waiting["provider"] as? Int, baseline + 1, "Listening and starting a caption must not retry transcription")
    control("shared-voice-gate", ["hold": false])
    retry.tap()
    XCTAssertTrue(card.staticTexts["SYNTHETIC shared recognized words."].waitForExistence(timeout: 30))
    XCTAssertFalse(caption.exists || retry.exists)
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["provider"] as? Int, baseline + 2)
    try await assertSyncedVoiceBytes(recordID: id, fixtureName: "SYNTHETIC-offline-original-445.m4a", expectTranscription: true)
    snapshot("silent-recording-explicit-retry")
  }

  func testOfflineOutputLossInvalidatesHeldControls() async throws {
    let (id, _) = try await saveFreshOfflineVoice()
    let card = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let play = card.buttons["voice-play"].firstMatch
    let seek = card.descendants(matching: .any)["voice-seek"].firstMatch
    let flag = URL(fileURLWithPath: root + "/interrupt-" + runName)
    defer { try? FileManager.default.removeItem(at: flag) }
    func count(_ name: String) throws -> Int {
      try currentRunEvents().filter { $0["event"] as? String == name }.count
    }
    assertOfflineVoicePlayback(in: card)
    XCTAssertTrue(play.label.hasPrefix("Pause"))
    for (index, control) in [play, seek].enumerated() {
      XCTAssertTrue(control.isHittable)
      try Data().write(to: flag, options: .atomic)
      control.press(forDuration: 0.8)
      try await Task.sleep(for: .milliseconds(700))
      XCTAssertEqual(try count("synthetic-output-loss"), index + 1)
      XCTAssertEqual(try count("voice-play-called"), 1, "Touch-up must not start playback on the new output")
      XCTAssertTrue(play.waitForExistence(timeout: 5))
      XCTAssertFalse(play.label.hasPrefix("Pause"))
    }
    play.tap()
    let playing = NSPredicate(format: "label BEGINSWITH 'Pause'")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: playing, object: play)], timeout: 6)
    play.tap()
  }

  func testOfflineSpeedKeepsOriginalClockAndPausesOnBackground() async throws {
    let (id, _) = try await saveFreshOfflineVoice()
    let card = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let speed = card.buttons["voice-speed"].firstMatch
    let play = card.buttons["voice-play"].firstMatch
    let seek = card.descendants(matching: .any)["voice-seek"].firstMatch
    XCTAssertTrue(speed.waitForExistence(timeout: 8))
    XCTAssertGreaterThanOrEqual(speed.frame.height, 43)
    XCTAssertGreaterThanOrEqual(speed.frame.width, 43)
    let width = seek.frame.width
    func selectSpeed(_ rate: String) {
      let option = app.buttons.matching(NSPredicate(format: "label == %@", rate)).firstMatch
      tapAndWait(speed, for: option)
      option.tap()
      XCTAssertTrue(option.waitForNonExistence(timeout: 5))
    }
    selectSpeed("1.5×")
    XCTAssertFalse(play.label.hasPrefix("Pause"), "Changing speed alone cannot start playback")
    XCTAssertEqual(width, seek.frame.width, accuracy: 1)
    XCTAssertEqual(card.staticTexts["voice-duration"].firstMatch.label, "7:25")
    snapshot("offline-speed-paused")
    seek.coordinate(withNormalizedOffset: CGVector(dx: 120.0 / 445.0, dy: 0.5)).tap()
    func observed(_ rate: Double) -> NSPredicate {
      NSPredicate { _, _ in
        (try? self.currentRunEvents())?.contains {
          $0["event"] as? String == "voice-speed-observed" && $0["rate"] as? Double == rate &&
            (110...135).contains($0["seconds"] as? Double ?? -1)
        } == true
      }
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: observed(1.5), object: nil)], timeout: 8)
    XCTAssertTrue(play.label.hasPrefix("Pause"))
    snapshot("offline-speed-playing")
    play.tap()
    XCTAssertFalse(play.label.hasPrefix("Pause"))
    selectSpeed("0.75×")
    XCTAssertFalse(play.label.hasPrefix("Pause"), "Selecting another speed cannot resume a paused player")
    play.tap()
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: observed(0.75), object: nil)], timeout: 8)
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(play.waitForExistence(timeout: 8))
    XCTAssertFalse(play.label.hasPrefix("Pause"), "Returning to Notes must not make private audio audible")
    let stamp = try XCTUnwrap((seek.value as? String)?.split(separator: " ").first.flatMap { Int($0) })
    XCTAssertTrue((110...145).contains(stamp), "An interruption must retain the media position")
    snapshot("offline-speed-interrupted")
  }

  func testPendingVoiceAtMaximumTextKeepsPlaybackAndRetrySeparate() async throws {
    let (id, before) = try await saveFreshOfflineVoice()
    app.terminate()
    launch(reduced: true, dark: true, requireFirstFixture: false, offlineRecorder: true,
      maximumText: true, reduceTransparency: true, pendingRecording: id)
    let card = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 12))
    let status = card.buttons["capture-delivery-status"].firstMatch
    let retry = card.buttons["pending-capture-retry"].firstMatch
    let duration = card.staticTexts["voice-duration"].firstMatch
    let ready = NSPredicate(format: "exists == true AND value CONTAINS '7 minutes' AND value CONTAINS '25 seconds'")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: ready, object: status)], timeout: 12)
    XCTAssertTrue(retry.waitForExistence(timeout: 10))
    XCTAssertTrue(retry.label.contains("recording"))
    XCTAssertTrue((retry.value as? String)?.contains("7 minutes") == true)
    XCTAssertTrue(status.label.contains("Sync details"))
    XCTAssertTrue(status.label.contains("Saved here") && status.label.contains("transcription") && status.label.contains("online"), status.label)
    XCTAssertEqual(duration.label, "7:25")
    // Read all five targets from one layout. An automatic transfer can
    // temporarily replace Retry while XCTest asks for each frame separately.
    let viewport = app.frame
    let identifiers = ["voice-play", "voice-speed", "voice-seek", "capture-delivery-status", "pending-capture-retry"]
    var frames: [String: CGRect] = [:]
    func collect(_ element: XCUIElementSnapshot) {
      if identifiers.contains(element.identifier) { frames[element.identifier] = element.frame }
      for child in element.children { collect(child) }
    }
    let layoutDeadline = ProcessInfo.processInfo.systemUptime + 15
    repeat {
      frames = [:]
      if let layout = try? card.snapshot() { collect(layout) }
      if identifiers.allSatisfy({ frames[$0]?.isEmpty == false }) { break }
      try await Task.sleep(for: .milliseconds(150))
    } while ProcessInfo.processInfo.systemUptime < layoutDeadline
    for (index, id) in identifiers.enumerated() {
      let rect = try XCTUnwrap(frames[id])
      XCTAssertGreaterThanOrEqual(rect.height, 43.5, id)
      XCTAssertGreaterThanOrEqual(rect.width, 43.5, id)
      XCTAssertGreaterThanOrEqual(rect.minX, viewport.minX)
      XCTAssertLessThanOrEqual(rect.maxX, viewport.maxX)
      for next in identifiers.dropFirst(index + 1) {
        let neighbor = try XCTUnwrap(frames[next])
        XCTAssertFalse(rect.insetBy(dx: 0.5, dy: 0.5).intersects(neighbor), id + " / " + next)
      }
    }
    let scrub = try XCTUnwrap(frames["voice-seek"])
    XCTAssertGreaterThan(scrub.width, viewport.width * 0.6)
    XCTAssertLessThanOrEqual(scrub.height, 60)
    XCTAssertTrue(retry.wait(for: \.isHittable, toEqual: true, timeout: 8), "Retry stays reachable without scrolling away from playback")
    snapshot("voice-accessible-offline")
    XCTAssertTrue(status.isHittable)
    status.tap()
    let intent = card.staticTexts["pending-transcription-intent"].firstMatch
    XCTAssertTrue(intent.waitForExistence(timeout: 6))
    if !retry.isHittable { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(retry.isHittable)
    snapshot("voice-accessible-disclosed")
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["provider"] as? Int, before, "Reading a status cannot request recognition")
  }

  func testFreshOfflineVoiceAndProgressWithoutLeavingNotes() async throws {
    let (recordID, providerBefore) = try await saveFreshOfflineVoice()
    let pending = app.descendants(matching: .any)["pending-record-" + recordID].firstMatch
    app.terminate()
    launch(requireFirstFixture: false, offlineRecorder: true)
    XCTAssertTrue(pending.waitForExistence(timeout: 8), "The same audio record must reopen without the network")
    assertOfflineVoicePlayback(in: pending)
    let fixture = URL(fileURLWithPath: root + "/SYNTHETIC-offline-original-445.m4a")
    let seconds = try await AVURLAsset(url: fixture).load(.duration).seconds
    let expectedTotal = Int(seconds.rounded())
    XCTAssertEqual(expectedTotal, 445)
    let total = pending.staticTexts["voice-duration"].firstMatch
    XCTAssertEqual(total.label, String(format: "%d:%02d", expectedTotal / 60, expectedTotal % 60))
    let seek = pending.descendants(matching: .any)["voice-seek"].firstMatch
    // At 97 percent there are just 13 seconds of real audio left. Pausing
    // after proven playback keeps the end from racing the status sheet.
    let playbackControl = pending.buttons["voice-play"].firstMatch
    if seconds > 30 {
      seek.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
      let nearEnd = NSPredicate { object, _ in
        guard let value = (object as? XCUIElement)?.value as? String,
          let head = value.split(separator: " ").first, let position = Int(head) else { return false }
        return position > expectedTotal * 9 / 10 && value.hasSuffix("of \(expectedTotal) seconds")
      }
      await fulfillment(of: [XCTNSPredicateExpectation(predicate: nearEnd, object: seek)], timeout: 6)
    }
    XCTAssertTrue(playbackControl.label.hasPrefix("Pause"))
    playbackControl.tap()
    let paused = NSPredicate(format: "label BEGINSWITH %@", "Play")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: paused, object: playbackControl)], timeout: 8)
    let details = pending.buttons["capture-delivery-status"].firstMatch
    let retry = pending.buttons["pending-capture-retry"].firstMatch
    XCTAssertTrue(details.waitForExistence(timeout: 5))
    XCTAssertTrue(retry.waitForExistence(timeout: 8), "A transient failure leaves an actionable local card")
    XCTAssertTrue(pending.staticTexts["record-timestamp-" + recordID].firstMatch.exists)
    let seekCenter = seek.frame.midY
    snapshot("voice-offline-waiting")
    details.tap()
    let intent = pending.staticTexts["pending-transcription-intent"].firstMatch
    XCTAssertTrue(intent.waitForExistence(timeout: 5))
    XCTAssertTrue(intent.label.contains("Transcription requested"))
    let original = pending.descendants(matching: .any)["pending-share-original"].firstMatch
    XCTAssertTrue(original.waitForExistence(timeout: 5), "An offline, verified original is available to share")
    snapshot("voice-offline-details")
    let beforeRetry = try await sharedVoiceStatus()
    let previousAttempts = try XCTUnwrap(beforeRetry["offline_uploads"] as? Int)
    retry.tap()
    var attempted = try await sharedVoiceStatus()
    for _ in 0..<20 where (attempted["offline_uploads"] as? Int ?? 0) <= previousAttempts {
      try await Task.sleep(for: .milliseconds(100))
      attempted = try await sharedVoiceStatus()
    }
    XCTAssertGreaterThan(attempted["offline_uploads"] as? Int ?? 0, previousAttempts)
    XCTAssertEqual(attempted["offline_upload_keys"] as? Int, 1, "Retries reuse the original upload identity")
    XCTAssertTrue(retry.waitForExistence(timeout: 8))
    XCTAssertTrue(original.exists, "A failed retry must preserve the expanded card and original")
    XCTAssertEqual(seek.frame.midY, seekCenter, accuracy: 2, "Details must not move the playback target")
    details.tap()
    XCTAssertTrue(intent.waitForNonExistence(timeout: 5))
    XCTAssertEqual(seek.frame.midY, seekCenter, accuracy: 2, "Collapsing status keeps the same seek target")
    let disconnected = try await sharedVoiceStatus()
    XCTAssertEqual(disconnected["provider"] as? Int, providerBefore)

    // Keep the real player running across both receipts. Moving to the
    // middle leaves headroom for slow devices after the near-end check.
    seek.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.5)).tap()
    let middle = NSPredicate { element, _ in
      guard let raw = (element as? XCUIElement)?.value as? String, let word = raw.split(separator: " ").first,
        let value = Int(word) else { return false }
      return value > expectedTotal / 3 && value < expectedTotal * 2 / 3
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: middle, object: seek)], timeout: 6)
    // Tapping the timeline seeks and plays, even when previously paused.
    let running = NSPredicate(format: "label BEGINSWITH %@", "Pause")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: running, object: playbackControl)], timeout: 8)
    let afterSeek = try XCTUnwrap((seek.value as? String)?.split(separator: " ").first.flatMap { Int($0) })
    let moving = NSPredicate { object, _ in
      guard let value = (object as? XCUIElement)?.value as? String,
        let position = value.split(separator: " ").first.flatMap({ Int($0) }) else { return false }
      return position > afterSeek
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: moving, object: seek)], timeout: 8)
    snapshot("voice-returned-to-middle")
    let atReceipt = try XCTUnwrap((seek.value as? String)?.split(separator: " ").first.flatMap { Int($0) })
    control("shared-voice-gate", ["hold": true])
    control("capture-gate", ["offline": false])
    let synced = app.descendants(matching: .any)["record-card-" + recordID].firstMatch
    XCTAssertTrue(synced.waitForExistence(timeout: 25), "The note must sync without a manual retry")
    let progress = synced.staticTexts["record-transcription-status"].firstMatch
    let active = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "Recording synced · Transcribing…"), object: progress)
    let result = XCTWaiter.wait(for: [active], timeout: 20)
    XCTAssertEqual(result, .completed, "The synced card reports actual processing while text is held")
    XCTAssertFalse(pending.exists, "The pending version must leave after acknowledgement")
    let resumed = synced.descendants(matching: .any)["voice-seek"].firstMatch
    let playing = synced.buttons["voice-play"].firstMatch
    XCTAssertTrue(playing.label.hasPrefix("Pause"), "Upload acknowledgement must not pause local playback")
    let afterUpload = try XCTUnwrap((resumed.value as? String)?.split(separator: " ").first.flatMap { Int($0) })
    XCTAssertGreaterThanOrEqual(afterUpload, atReceipt, "Upload acknowledgement must not reset the playhead")
    let check = synced.buttons["record-check-transcription"].firstMatch
    XCTAssertTrue(check.waitForExistence(timeout: 4))
    XCTAssertTrue(synced.staticTexts["record-last-voice-progress"].firstMatch.waitForExistence(timeout: 6))
    let beforeCheck = try await sharedVoiceStatus()
    check.tap()
    XCTAssertTrue(synced.staticTexts["record-voice-checked"].firstMatch.waitForExistence(timeout: 6))
    let afterCheck = try await sharedVoiceStatus()
    XCTAssertGreaterThan(try XCTUnwrap(afterCheck["job_reads"] as? Int), try XCTUnwrap(beforeCheck["job_reads"] as? Int))
    XCTAssertEqual(afterCheck["job_submissions"] as? Int, beforeCheck["job_submissions"] as? Int)
    XCTAssertEqual(afterCheck["provider"] as? Int, providerBefore + 1)
    XCTAssertTrue(playing.label.hasPrefix("Pause"), "Checking status cannot replace the active player")
    snapshot("voice-offline-synced-processing")
    control("shared-voice-gate", ["hold": false])
    XCTAssertTrue(synced.staticTexts["SYNTHETIC shared recognized words."].waitForExistence(timeout: 30),
      "The transcription must appear on the same note without a second action")
    XCTAssertTrue(playing.label.hasPrefix("Pause"), "Recognition must leave the same player running")
    XCTAssertTrue(check.waitForNonExistence(timeout: 3))
    let advancing = NSPredicate { element, _ in
      guard let raw = (element as? XCUIElement)?.value as? String, let word = raw.split(separator: " ").first,
        let value = Int(word) else { return false }
      return value > afterUpload
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: advancing, object: resumed)], timeout: 5)
    let reconnected = try await sharedVoiceStatus()
    XCTAssertEqual(reconnected["provider"] as? Int, providerBefore + 1)
    try await assertSyncedVoiceBytes(recordID: recordID, fixtureName: "SYNTHETIC-offline-original-445.m4a", expectTranscription: true)
    snapshot("voice-offline-capture-transcribed")
  }

  func testAcknowledgedRecordingPlaysAfterAnOfflineRelaunch() async throws {
    let (id, before) = try await saveFreshOfflineVoice()
    defer {
      control("capture-gate", ["offline": false])
      control("shared-voice-gate", ["hold": false])
    }
    control("shared-voice-gate", ["hold": false])
    control("capture-gate", ["offline": false])
    let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(card.staticTexts["SYNTHETIC shared recognized words."].waitForExistence(timeout: 35))
    try await assertSyncedVoiceBytes(recordID: id, fixtureName: "SYNTHETIC-offline-original-445.m4a", expectTranscription: true)
    app.terminate()
    control("capture-gate", ["offline": true, "watchRecording": id])
    launch(requireFirstFixture: false, offlineRecorder: true)
    XCTAssertTrue(card.waitForExistence(timeout: 10))
    let play = card.buttons["voice-play"].firstMatch
    let local = NSPredicate(format: "value == %@", "Available offline")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: local, object: play)], timeout: 8)
    assertOfflineVoicePlayback(in: card)
    snapshot("synced-recording-playing-offline")
    play.tap()
    tapAndWait(app.buttons["record-more-" + id], for: app.buttons["record-focus-original"])
    let focus = app.descendants(matching: .any)["record-focus-content"].firstMatch
    let focusPlay = focus.buttons["voice-play"].firstMatch
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: local, object: focusPlay)], timeout: 8)
    tapAndWait(app.buttons["record-focus-original"], for: app.buttons["record-detail-share"])
    let original = app.buttons["voice-play"].firstMatch
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: local, object: original)], timeout: 8)
    XCTAssertTrue(original.isEnabled, "The inspector acquires its account after it first appears")
    snapshot("synced-recording-original-offline")
    let status = try await sharedVoiceStatus()
    XCTAssertEqual(status["observed_recording"] as? Bool, true)
    XCTAssertEqual(status["offline_recording_reads"] as? Int, 0)
    XCTAssertEqual(status["provider"] as? Int, before + 1)
  }

  private func assertOfflineVoicePlayback(in card: XCUIElement) {
    let play = card.buttons["voice-play"].firstMatch
    let ready = NSPredicate(format: "exists == true AND enabled == true AND hittable == true")
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: play)], timeout: 8), .completed)
    // Require a positive media position even if the player already exposes a
    // duration. On hosted devices an accessibility snapshot can take seconds.
    let advanced = NSPredicate(format: "identifier == %@ AND value MATCHES %@",
                               "voice-seek", "[1-9][0-9]* of [0-9]+ seconds")
    let playing = card.descendants(matching: .any).matching(advanced).firstMatch
    tapAndWait(play, for: playing, timeout: 20,
               message: "The actual media position must advance while the transport is disconnected")
  }

  private func assertSyncedVoiceBytes(recordID: String, fixtureName: String, expectTranscription: Bool, authoredCaption: String? = nil) async throws {
    let authBytes = try Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))
    let auth = try XCTUnwrap(JSONSerialization.jsonObject(with: authBytes) as? [String: Any])
    let token = try XCTUnwrap(auth["access_token"] as? String)
    let origin = try XCTUnwrap(config["origin"] as? String)
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/v1/records/" + recordID)))
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    var (recordBytes, recordResponse) = try await URLSession.shared.data(for: request)
    if let authoredCaption {
      for _ in 0..<60 {
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: recordBytes) as? [String: Any])
        if (body["record"] as? [String: Any])?["text"] as? String == authoredCaption { break }
        try await Task.sleep(for: .milliseconds(200))
        (recordBytes, recordResponse) = try await URLSession.shared.data(for: request)
      }
    }
    XCTAssertEqual((recordResponse as? HTTPURLResponse)?.statusCode, 200)
    let detail = try XCTUnwrap(JSONSerialization.jsonObject(with: recordBytes) as? [String: Any])
    let record = try XCTUnwrap(detail["record"] as? [String: Any])
    let assets = try XCTUnwrap(record["assets"] as? [[String: Any]])
    XCTAssertEqual(assets.count, 1)
    let assetID = try XCTUnwrap(assets.first?["id"] as? String)
    request.url = try XCTUnwrap(URL(string: origin + "/api/v1/assets/" + assetID))
    let (downloaded, assetResponse) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((assetResponse as? HTTPURLResponse)?.statusCode, 200)
    let original = try Data(contentsOf: URL(fileURLWithPath: root + "/" + fixtureName))
    XCTAssertFalse(original.isEmpty)
    XCTAssertEqual(downloaded.count, original.count)
    XCTAssertTrue(downloaded == original, "Reconnection must deliver the exact offline audio bytes")

    request.url = try XCTUnwrap(URL(string: origin + "/api/v1/records/" + recordID + "/transcription"))
    let (jobBytes, jobResponse) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((jobResponse as? HTTPURLResponse)?.statusCode, 200)
    let jobReceipt = try XCTUnwrap(JSONSerialization.jsonObject(with: jobBytes) as? [String: Any])
    if let authoredCaption { XCTAssertEqual(record["text"] as? String, authoredCaption) }
    if authoredCaption != nil && !expectTranscription {
      XCTAssertNil((record["meta"] as? [String: Any])?["transcript"] as? [String: Any])
      let job = try XCTUnwrap(jobReceipt["job"] as? [String: Any])
      XCTAssertEqual(job["status"] as? String, "failed")
      XCTAssertEqual(job["asset_id"] as? String, assetID)
    } else if expectTranscription {
      if authoredCaption != nil {
        let meta = try XCTUnwrap(record["meta"] as? [String: Any])
        let transcript = try XCTUnwrap(meta["transcript"] as? [String: Any])
        XCTAssertEqual(meta["text_layer"] as? String, "original_text")
        XCTAssertEqual(transcript["text"] as? String, "SYNTHETIC shared recognized words.")
        XCTAssertEqual(transcript["original_asset_id"] as? String, assetID)
        XCTAssertNotEqual(transcript["edited"] as? Bool, true)
      }
      let job = try XCTUnwrap(jobReceipt["job"] as? [String: Any])
      XCTAssertEqual(job["status"] as? String, "complete")
      XCTAssertEqual(job["asset_id"] as? String, assetID)
    } else {
      XCTAssertTrue(jobReceipt["job"] is NSNull, "A recovered draft must not acquire a new transcription job")
    }
  }

  // Explicitly opt-in: files are prepared only after confirming the dedicated
  // assistant account. The generated QA client routes this test's messages to
  // its isolated conversation; release sources and provider settings are used.
  func launchLiveChat(accessibility: Bool = false, reduced: Bool = false) throws -> [String: Any] {
    let file = URL(fileURLWithPath: root + "/live-chat-config.json")
    guard FileManager.default.fileExists(atPath: file.path) else { throw XCTSkip("Real synthetic chat demo was not configured") }
    let live = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any]
    app.launchEnvironment = ["TORMIE_SERVICE_URL": live["origin"] as! String,
      "TORMIE_QA_AUTH": root + "/live-chat-auth.json", "TORMIE_QA_RUN": runName,
      "TORMIE_QA_CONVERSATION": live["conversation_id"] as! String,
      "TORMIE_QA_REDUCE_MOTION": reduced ? "1" : "0",
      "TORMIE_QA_ACCESSIBILITY_TEXT": accessibility ? "1" : "0"]
    app.launch()
    XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 40))
    app.buttons["workspace-menu"].tap(); app.buttons["workspace-menu-chat"].tap()
    XCTAssertTrue(app.textViews["message-draft"].waitForExistence(timeout: 10))
    return live
  }

  func liveMessages(_ live: [String: Any]) async throws -> [[String: Any]] {
    let auth = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: root + "/live-chat-auth.json"))) as! [String: Any]
    var url = URLComponents(string: (live["origin"] as! String) + "/api/v1/messages")!
    url.queryItems = [URLQueryItem(name: "conversation_id", value: live["conversation_id"] as? String)]
    var request = URLRequest(url: url.url!)
    request.setValue("Bearer " + (auth["access_token"] as! String), forHTTPHeaderField: "Authorization")
    request.setValue((auth["user"] as! [String: Any])["id"] as? String, forHTTPHeaderField: "X-Tormie-User-ID")
    let (data, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    return (try JSONSerialization.jsonObject(with: data) as! [String: Any])["messages"] as! [[String: Any]]
  }
  func waitLiveReplies(_ live: [String: Any], count: Int) async throws -> [[String: Any]] {
    for _ in 0..<180 {
      let messages = try await liveMessages(live)
      if messages.filter({ $0["role"] as? String == "assistant" }).count >= count { return messages }
      try await Task.sleep(for: .milliseconds(500))
    }
    throw NSError(domain: "NativeChatDemo", code: 1, userInfo: [NSLocalizedDescriptionKey: "This real provider turn did not complete"])
  }
  func showReplyActions(_ actions: XCUIElement) {
    for _ in 0..<8 {
      if actions.isHittable { return }
      let latest = app.buttons["chat-latest"]
      if latest.isHittable { latest.tap() }
      else { drag(from: CGVector(dx: 0.5, dy: 0.4), to: CGVector(dx: 0.5, dy: 0.22), duration: 0.1) }
    }
    XCTAssertTrue(actions.isHittable, "The reply menu must be reachable after returning through real scroll gestures")
  }
  func test15RealMarkdownReplyAndQuote() async throws {
    let live = try launchLiveChat()
    let initial = try await liveMessages(live)
    XCTAssertTrue(initial.isEmpty, "This send demo requires a fresh isolated conversation")
    let input = app.textViews["message-draft"]
    if app.buttons["chat-remove-quote"].exists { app.buttons["chat-remove-quote"].tap() }
    if let existing = input.value as? String, !existing.isEmpty, existing != "Message Tormie" {
      input.tap(); input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: existing.count))
    }
    input.tap(); typeDraft(live["prompt"] as! String, into: input)
    snapshot("real-markdown-before-send")
    app.buttons["message-send"].tap()
    snapshot("real-markdown-replying")
    let firstMessages = try await waitLiveReplies(live, count: 1)
    let firstReply = firstMessages.first { $0["role"] as? String == "assistant" }!
    let replyID = firstReply["id"] as! String
    let actions = app.descendants(matching: .any).matching(identifier: "chat-message-" + replyID).firstMatch
    XCTAssertTrue(actions.waitForExistence(timeout: 20), "The native UI must display this exact newly completed real reply")
    try (firstReply["text"] as! String).write(toFile: root + "/" + phase + "-real-ui-markdown-reply.md", atomically: true, encoding: .utf8)
    snapshot("real-markdown-bottom-keyboard")
    let headers = (firstReply["text"] as! String).components(separatedBy: "\n")
      .first { $0.trimmingCharacters(in: .whitespaces).hasPrefix("|") }?
      .split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) } ?? []
    let table = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "markdown-table-")).firstMatch
    if headers.count >= 3, table.exists {
      for _ in 0..<4 {
        if table.isHittable { break }
        drag(from: CGVector(dx: 0.5, dy: 0.4), to: CGVector(dx: 0.5, dy: 0.22), duration: 0.1)
      }
      table.swipeLeft(velocity: .slow)
      let third = app.staticTexts[headers[2]].firstMatch
      XCTAssertTrue(third.isHittable, "The real reply's third column must be horizontally reachable")
      XCTAssertLessThanOrEqual(third.frame.midX, table.frame.maxX)
      XCTAssertEqual(currentPage, "Conversation")
      snapshot("real-markdown-third-column")
    } else { XCTFail("The requested real three-column table is missing") }
    drag(from: CGVector(dx: 0.5, dy: 0.28), to: CGVector(dx: 0.5, dy: 0.5), duration: 0.1)
    snapshot("real-markdown-table-code")
    drag(from: CGVector(dx: 0.5, dy: 0.28), to: CGVector(dx: 0.5, dy: 0.5), duration: 0.1)
    snapshot("real-markdown-lists")
    drag(from: CGVector(dx: 0.5, dy: 0.28), to: CGVector(dx: 0.5, dy: 0.5), duration: 0.1)
    snapshot("real-markdown-heading")
    showReplyActions(actions)
    actions.press(forDuration: 0.65); app.buttons["Reply"].tap()
    XCTAssertTrue(app.buttons["chat-remove-quote"].waitForExistence(timeout: 5))
    input.tap(); typeDraft("Synthetic follow-up.\nPlease summarize the quoted example in one sentence.", into: input)
    let typed = input.value as? String ?? ""
    snapshot("real-quote-composer")
    app.buttons["chat-remove-quote"].tap()
    XCTAssertEqual(input.value as? String, typed, "Removing a quote must preserve the typed reply")
    showReplyActions(actions)
    actions.press(forDuration: 0.65); app.buttons["Reply"].tap()
    app.buttons["chat-expand-draft"].tap()
    let editor = app.textViews["Complete message draft"]
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertFalse((editor.value as? String ?? "").contains("tormie://"))
    snapshot("real-quote-expanded")
    app.buttons["Done"].tap()
    app.buttons["message-send"].tap()
    let removed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.buttons["chat-remove-quote"])
    XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 10), .completed)
    let final = try await waitLiveReplies(live, count: 2)
    XCTAssertEqual(final.filter { $0["role"] as? String == "user" }.count, 2)
    let quoted = final.last { $0["role"] as? String == "user" }!["text"] as! String
    XCTAssertTrue(quoted.contains("tormie://message/" + replyID), "The real sent quote must retain the original reply identity")
    let lastReply = final.last { $0["role"] as? String == "assistant" }!["id"] as! String
    XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "chat-message-" + lastReply).firstMatch.waitForExistence(timeout: 20))
    let receipt: [String: Any] = ["synthetic_content": true, "real_service": true, "real_provider": true,
      "conversation_id": live["conversation_id"]!, "messages": final.map { ["id": $0["id"]!, "role": $0["role"]!, "text": $0["text"]!] }]
    try JSONSerialization.data(withJSONObject: receipt, options: .prettyPrinted).write(to: URL(fileURLWithPath: root + "/" + phase + "-real-ui-message-receipt.json"))
    snapshot("real-quote-sent")
  }

  func test16RealChatKeyboardCycles() throws {
    _ = try launchLiveChat()
    let input = app.textViews["message-draft"]
    for index in 0..<5 {
      input.tap()
      input.typeText("x")
      XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 4))
      let keyboard = app.keyboards.firstMatch
      XCTAssertGreaterThan(keyboard.frame.intersection(app.frame).height, 160)
      XCTAssertLessThanOrEqual(keyboard.frame.maxY, app.frame.maxY + 2)
      assertChatKeyboardAction()
      XCTAssertTrue(app.buttons["message-send"].exists)
      snapshot("keyboard-focus-\(index)")
      input.typeText(XCUIKeyboardKey.delete.rawValue)
      drag(from: CGVector(dx: 0.5, dy: 0.28), to: CGVector(dx: 0.5, dy: 0.5), duration: 0.1)
      let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.keyboards.firstMatch)
      XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 5), .completed, "Each cycle must actually dismiss its keyboard")
      snapshot("keyboard-dismiss-\(index)")
    }
  }

  func test17RealMarkdownAccessibilityAndReducedMotion() throws {
    _ = try launchLiveChat(accessibility: true, reduced: true)
    snapshot("real-accessibility-bottom")
    let input = app.textViews["message-draft"]
    input.tap()
    input.typeText("x")
    XCTAssertTrue(app.buttons["Send message"].exists)
    snapshot("real-accessibility-keyboard")
    input.typeText(XCUIKeyboardKey.delete.rawValue)
    app.swipeDown(velocity: .slow)
    app.swipeDown(velocity: .slow)
    snapshot("real-accessibility-markdown")
  }

  func test18OpenSavedQuoteAndReadCode() async throws {
    let live = try launchLiveChat()
    let messages = try await liveMessages(live)
    let id = try XCTUnwrap(messages.first { $0["role"] as? String == "assistant" }?["id"] as? String)
    let quote = app.buttons["quoted-reply-" + id]
    for _ in 0..<6 {
      if quote.isHittable { break }
      drag(from: CGVector(dx: 0.5, dy: 0.28), to: CGVector(dx: 0.5, dy: 0.5), duration: 0.1)
    }
    XCTAssertTrue(quote.isHittable)
    quote.tap()
    XCTAssertTrue(app.staticTexts["Native Markdown specimen"].waitForExistence(timeout: 8))
    snapshot("saved-quote-original")
    let copy = app.buttons["Copy code"].firstMatch
    for _ in 0..<6 {
      if copy.isHittable { break }
      drag(from: CGVector(dx: 0.5, dy: 0.4), to: CGVector(dx: 0.5, dy: 0.22), duration: 0.1)
    }
    XCTAssertTrue(copy.isHittable)
    snapshot("saved-quote-code-and-markers")
  }

  func test15FocusedRecordReadingAndActions() {
    launch()
    app.buttons["record-more-" + firstID].tap()
    let content = app.scrollViews["record-focus-content"]
    XCTAssertTrue(content.waitForExistence(timeout: 5))
    let original = app.staticTexts["record-full-text"]
    XCTAssertTrue(original.label.trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("A calm place to keep an original thought."))
    let focused = app.descendants(matching: .any)["focused-record-card-" + firstID].firstMatch
    XCTAssertFalse(focused.buttons["Show More"].exists)
    XCTAssertFalse(app.buttons["record-focus-transcribe"].exists, "Ordinary text has no audio to transcribe")
    content.swipeUp()
    XCTAssertTrue(app.buttons["record-focus-edit"].isHittable)
    XCTAssertTrue(app.buttons["record-focus-original"].isHittable)
    app.buttons["record-focus-copy"].tap()
    XCTAssertTrue(app.staticTexts["Copied"].exists)
    app.buttons["record-focus-share"].tap()
    XCTAssertTrue(app.navigationBars["Share"].waitForExistence(timeout: 5))
    let preview = app.descendants(matching: .any)["share-card-preview"].firstMatch
    XCTAssertTrue(preview.waitForExistence(timeout: 5))
    let rendered = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND enabled == true"), object: app.buttons["Share image"])
    XCTAssertEqual(XCTWaiter.wait(for: [rendered], timeout: 12), .completed, "A rendered preview must enable image export")
    snapshot("focused-record-share")
    let closeShare = app.navigationBars["Share"].buttons["Done"]
    XCTAssertTrue(closeShare.waitForExistence(timeout: 5))
    closeShare.tap()
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: app.buttons["record-focus-edit"])
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 5), .completed)
    app.buttons["record-focus-edit"].tap()
    XCTAssertTrue(app.navigationBars["Edit record"].waitForExistence(timeout: 8))
    app.buttons["Cancel"].tap()
    XCTAssertTrue(firstCard.waitForExistence(timeout: 8))
  }
  func test26LongPressVoiceRetranscription() {
    app.launchEnvironment = ["TORMIE_QA_RECORD_TRANSCRIPTION": "1", "TORMIE_QA_RUN": runName]
    app.launch()
    let card = app.descendants(matching: .any)["record-card-39700000-0000-4000-8000-000000000001"].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 15)); card.press(forDuration: 0.7)
    snapshot("voice-held-before-assertion")
    let action = app.buttons["record-focus-transcribe"]
    XCTAssertTrue(action.waitForExistence(timeout: 5)); XCTAssertTrue(action.isHittable)
    XCTAssertTrue(action.label.contains("Transcribe again")); action.tap()
    let busy = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == false"), object: action)
    XCTAssertEqual(XCTWaiter.wait(for: [busy], timeout: 2), .completed)
    XCTAssertTrue(app.staticTexts["record-full-text"].label.contains("previous recognized words"))
    XCTAssertTrue(app.staticTexts["Your audio and previous text are kept. Try again later."].waitForExistence(timeout: 6))
    snapshot("voice-retranscription-failed")
    XCTAssertTrue(action.isEnabled); action.tap()
    let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS 'revised recognized words'"), object: app.staticTexts["record-full-text"])
    XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 6), .completed)
    XCTAssertTrue(action.isEnabled)
    snapshot("voice-retranscription-updated")
  }
  private func launchSharedVoice(cancelGesture: Bool = false) {
    app.launchEnvironment = ["TORMIE_SERVICE_URL": config["origin"] as! String,
      "TORMIE_QA_AUTH": root + "/synthetic-auth.json", "TORMIE_QA_RUN": runName,
      "TORMIE_QA_SHARED_VOICE": "1", "TORMIE_QA_WAVEFORM_CANCEL": cancelGesture ? "1" : "0"]
    app.launch()
    let found = app.descendants(matching: .any)["voice-seek"].firstMatch.waitForExistence(timeout: 30)
    if !found {
      snapshot("shared-voice-startup-failed")
      if app.state == .runningForeground || app.state == .runningBackground {
        try? app.debugDescription.write(toFile: root + "/" + runName + "-startup-hierarchy.txt", atomically: true, encoding: .utf8)
      }
    }
    XCTAssertTrue(found)
  }
  private func sharedVoiceStatus() async throws -> [String: Any] {
    let url = URL(string: (config["origin"] as! String) + "/qa/shared-voice-status")!
    let (data, response) = try await URLSession.shared.data(from: url)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    return try JSONSerialization.jsonObject(with: data) as! [String: Any]
  }
  private func sharedVoiceEvents() throws -> [[String: Any]] {
    let text = try String(contentsOfFile: root + "/events-" + runName + ".jsonl", encoding: .utf8)
    return try text.split(separator: "\n").map { try JSONSerialization.jsonObject(with: Data($0.utf8)) as! [String: Any] }
  }
  func testSharedVoiceCancelledGesture() async throws {
    launchSharedVoice(cancelGesture: true)
    let waveform = app.descendants(matching: .any)["voice-seek"].firstMatch
    let before = try await sharedVoiceStatus()
    let position = waveform.value as? String
    waveform.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)).press(forDuration: 0.05,
      thenDragTo: waveform.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5)),
      withVelocity: XCUIGestureVelocity(rawValue: 60), thenHoldForDuration: 0.3)
    let events = try sharedVoiceEvents()
    XCTAssertTrue(events.contains { $0["event"] as? String == "waveform-cancel-injected" }, "The generated QA build must actually cancel an accepted UIKit waveform pan")
    XCTAssertTrue(events.contains { $0["event"] as? String == "waveform-cancelled" }, "The production cancelled branch must run")
    XCTAssertFalse(events.contains { $0["event"] as? String == "waveform-commit" })
    XCTAssertEqual(waveform.value as? String, position)
    XCTAssertTrue(app.buttons["voice-play"].firstMatch.label.hasPrefix("Play"))
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["ranges"] as? Int, before["ranges"] as? Int, "Cancelled seeking cannot load original bytes")
    XCTAssertEqual(after["provider"] as? Int, before["provider"] as? Int)
    XCTAssertEqual(app.staticTexts["qa-shared-page"].label, "Records")
    snapshot("shared-voice-cancelled")
  }
  func testSharedVoiceClockSwitchKeepsPositionAndSilence() async throws {
    launchSharedVoice()
    let baseline = try await sharedVoiceStatus()
    let speed = app.buttons["voice-speed"].firstMatch
    let seek = app.descendants(matching: .any)["voice-seek"].firstMatch
    let before = seek.frame.width
    let initial = seek.value as? String
    XCTAssertEqual(app.buttons.matching(identifier: "voice-play").count, 1)
    for expected in ["Elapsed time", "Time remaining"] {
      let toggle = app.buttons["voice-toggle-clock"].firstMatch
      tapAndWait(speed, for: toggle)
      toggle.tap()
      XCTAssertTrue(toggle.waitForNonExistence(timeout: 5))
      XCTAssertTrue((speed.value as? String)?.contains(expected) == true)
      XCTAssertEqual(seek.frame.width, before, accuracy: 1)
      XCTAssertEqual(seek.value as? String, initial)
    }
    let status = try await sharedVoiceStatus()
    XCTAssertEqual(status["ranges"] as? Int, baseline["ranges"] as? Int)
    snapshot("shared-voice-clock")
  }

  func testSharedVoiceWaveformAndJobSync() async throws {
    control("shared-voice-gate", ["hold": true])
    // The fixture service also counted earlier scenarios on this same asset.
    let baseline = try await sharedVoiceStatus()
    let priorRanges = try XCTUnwrap(baseline["ranges"] as? Int)
    let priorWaveforms = try XCTUnwrap(baseline["waveforms"] as? Int)
    launchSharedVoice()
    let waveform = app.descendants(matching: .any)["voice-seek"].firstMatch
    var status = try await sharedVoiceStatus()
    for _ in 0..<100 {
      if status["waveform_status"] as? String == "complete" { break }
      try await Task.sleep(for: .milliseconds(100)); status = try await sharedVoiceStatus()
    }
    XCTAssertEqual(status["waveform_status"] as? String, "complete", "The actual service must complete its deterministic waveform worker")
    var receivedEnvelope = false
    for _ in 0..<100 {
      receivedEnvelope = try sharedVoiceEvents().contains {
        $0["event"] as? String == "waveform-data" && $0["status"] as? String == "complete" && ($0["bins"] as? Int ?? 0) > 0
      }
      if receivedEnvelope { break }
      try await Task.sleep(for: .milliseconds(100))
    }
    XCTAssertTrue(receivedEnvelope, "The production waveform must receive the analyzed envelope")
    // Subtracting fractional screen coordinates can round 44 down by a few ULPs.
    let minimumTarget: CGFloat = 44 - 0.000001
    XCTAssertGreaterThanOrEqual(waveform.frame.height, minimumTarget, "The slim waveform keeps its full scrub target")
    let playbackButton = app.buttons["voice-play"].firstMatch
    XCTAssertGreaterThanOrEqual(playbackButton.frame.width, minimumTarget)
    XCTAssertGreaterThanOrEqual(playbackButton.frame.height, minimumTarget)
    status = try await sharedVoiceStatus()
    XCTAssertGreaterThan(status["waveforms"] as? Int ?? 0, priorWaveforms)
    XCTAssertEqual(status["ranges"] as? Int, priorRanges, "Visible waveform reads must not load original media")
    let before = waveform.value as? String
    let rowBefore = app.staticTexts["SYNTHETIC scroll row 0"].frame.minY
    let point = waveform.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    point.press(forDuration: 0.05, thenDragTo: point.withOffset(CGVector(dx: 0, dy: -60)),
      withVelocity: XCUIGestureVelocity(rawValue: 100), thenHoldForDuration: 0.1)
    XCTAssertEqual(waveform.value as? String, before, "Vertical scrolling cannot seek")
    XCTAssertLessThan(app.staticTexts["SYNTHETIC scroll row 0"].frame.minY, rowBefore - 5, "Vertical waveform-origin dragging must actually scroll the native List")
    XCTAssertEqual(app.staticTexts["qa-shared-page"].label, "Records")
    XCTAssertFalse(try sharedVoiceEvents().contains { $0["event"] as? String == "waveform-commit" })
    waveform.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)).press(forDuration: 0.05,
      thenDragTo: waveform.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.5)),
      withVelocity: XCUIGestureVelocity(rawValue: 150), thenHoldForDuration: 0.15)
    let play = app.buttons["voice-play"].firstMatch
    let started = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH 'Pause'"), object: play)
    XCTAssertEqual(XCTWaiter.wait(for: [started], timeout: 12), .completed)
    XCTAssertEqual(app.staticTexts["qa-shared-page"].label, "Records", "Waveform dragging must win over card paging")
    XCTAssertFalse(app.buttons["Insight"].exists, "Waveform seeking cannot reveal the native record action")
    let commits = try sharedVoiceEvents().filter { $0["event"] as? String == "waveform-commit" }
    XCTAssertEqual(commits.count, 1)
    XCTAssertEqual((commits.first?["seconds"] as? NSNumber)?.doubleValue ?? -1, 7.8, accuracy: 1.0)
    status = try await sharedVoiceStatus()
    for _ in 0..<100 {
      if (status["ranges"] as? Int ?? 0) > priorRanges { break }
      try await Task.sleep(for: .milliseconds(100)); status = try await sharedVoiceStatus()
    }
    XCTAssertGreaterThan(status["ranges"] as? Int ?? 0, priorRanges, "Playback must use actual authenticated HTTP byte ranges")
    let playheadProbe = app.buttons["qa-playhead-probe"]
    let playbackDeadline = ProcessInfo.processInfo.systemUptime + 10
    repeat {
      playheadProbe.tap()
      let sample = try sharedVoiceEvents().last { $0["event"] as? String == "voice-playhead-probe" }
      let samples = sample?["samples"] as? Int ?? 0
      let advance = (sample?["last"] as? Double ?? 0) - (sample?["first"] as? Double ?? 0)
      if samples >= 10 && advance > 0.25 { break }
      try await Task.sleep(for: .milliseconds(150))
    } while ProcessInfo.processInfo.systemUptime < playbackDeadline
    play.tap()
    let paused = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH 'Play'"), object: play)
    XCTAssertEqual(XCTWaiter.wait(for: [paused], timeout: 5), .completed)
    try await Task.sleep(for: .milliseconds(100))
    playheadProbe.tap()
    let activeProbe = try sharedVoiceEvents().last { $0["event"] as? String == "voice-playhead-probe" }!
    let samples = activeProbe["samples"] as? Int ?? 0
    let advance = (activeProbe["last"] as? Double ?? 0) - (activeProbe["first"] as? Double ?? 0)
    XCTAssertGreaterThanOrEqual(samples, 10, "Playback delivers at least ten advancing playhead samples")
    XCTAssertGreaterThan(advance, 0.25, "Playhead frames must sample actual advancing AVPlayer media time")
    XCTAssertGreaterThanOrEqual(Double(samples - 1) / max(advance, 0.25), 8,
      "An active original advances its UIKit playhead substantially faster than the coarse 4 Hz text observer")
    try await Task.sleep(for: .milliseconds(400))
    playheadProbe.tap()
    let pausedProbe = try sharedVoiceEvents().last { $0["event"] as? String == "voice-playhead-probe" }!
    XCTAssertEqual(pausedProbe["ticks"] as? Int, activeProbe["ticks"] as? Int, "Paused playback must leave no display-link loop")
    let prepareCount = try sharedVoiceEvents().filter { $0["event"] as? String == "voice-player-prepare" }.count
    let start = app.buttons["record-start-transcription"].firstMatch
    XCTAssertTrue(start.waitForExistence(timeout: 5))
    XCTAssertEqual(app.staticTexts["record-transcription-status"].firstMatch.label, "Recording synced · No transcript")
    snapshot("voice-original-without-transcript")
    start.tap()
    for _ in 0..<100 {
      status = try await sharedVoiceStatus()
      if (status["job"] as? [String: Any])?["status"] as? String == "processing" { break }
      try await Task.sleep(for: .milliseconds(100))
    }
    XCTAssertEqual((status["job"] as? [String: Any])?["status"] as? String, "processing")
    XCTAssertEqual(status["version"] as? Int, 1)
    XCTAssertEqual(app.staticTexts["qa-shared-version"].label, "Version 1")
    let progress = app.staticTexts["record-transcription-status"].firstMatch
    let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "Recording synced · Transcribing…"), object: progress)
    XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 8), .completed, "Same-version job updates must reach the production card")
    XCTAssertFalse(start.exists, "The same recording cannot open another admission during processing")
    control("shared-voice-gate", ["hold": false])
    XCTAssertTrue(app.staticTexts["SYNTHETIC shared recognized words."].waitForExistence(timeout: 20))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC typed voice caption.")).firstMatch.exists)
    XCTAssertEqual(app.staticTexts["qa-shared-version"].label, "Version 2")
    XCTAssertEqual(try sharedVoiceEvents().filter { $0["event"] as? String == "voice-player-prepare" }.count, prepareCount, "Progress and new words must retain the actual original player")
    snapshot("shared-voice-text-first-complete")
    waveform.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let resumed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH 'Pause'"), object: play)
    XCTAssertEqual(XCTWaiter.wait(for: [resumed], timeout: 5), .completed)
    var resumedSamples = pausedProbe["samples"] as? Int ?? 0
    for _ in 0..<8 {
      try await Task.sleep(for: .milliseconds(100))
      app.buttons["qa-playhead-probe"].tap()
      resumedSamples = try sharedVoiceEvents().last { $0["event"] as? String == "voice-playhead-probe" }?["samples"] as? Int ?? 0
      if resumedSamples > (pausedProbe["samples"] as? Int ?? 0) { break }
    }
    XCTAssertGreaterThan(resumedSamples, pausedProbe["samples"] as? Int ?? 0, "Actual playing must restart the playhead link after a paused seek")
    app.buttons["qa-playhead-toggle"].tap()
    XCTAssertTrue(waveform.waitForNonExistence(timeout: 5))
    try await Task.sleep(for: .milliseconds(100))
    app.buttons["qa-playhead-probe"].tap()
    let removedProbe = try sharedVoiceEvents().last { $0["event"] as? String == "voice-playhead-probe" }!
    try await Task.sleep(for: .milliseconds(400))
    app.buttons["qa-playhead-probe"].tap()
    let settledProbe = try sharedVoiceEvents().last { $0["event"] as? String == "voice-playhead-probe" }!
    XCTAssertEqual(settledProbe["ticks"] as? Int, removedProbe["ticks"] as? Int, "Dismantled waveform views must invalidate their display link")
  }
  func test16FocusedRecordLargeTextAndReducedMotion() {
    launch(reduced: true, large: true, accessibility: true)
    app.buttons["record-more-" + firstID].tap()
    let content = app.scrollViews["record-focus-content"]
    XCTAssertTrue(content.waitForExistence(timeout: 5))
    content.swipeUp()
    XCTAssertTrue(app.buttons["record-focus-close"].isHittable)
    XCTAssertTrue(app.buttons["record-focus-share"].isHittable)
    snapshot("focused-record-large-reduced")
    app.buttons["record-focus-close"].tap()
    XCTAssertTrue(firstCard.isHittable)
  }
  private func revealVoiceOptions() {
    let options = app.buttons["voice-transcription-options"]
    let content = app.scrollViews["voice-recording-content"]
    for _ in 0..<5 where !options.isHittable { content.swipeUp(velocity: .slow) }
    XCTAssertTrue(options.isHittable, "The recording exposes its processing options")
    if options.value as? String != "Expanded" { options.tap() }
    XCTAssertEqual(options.value as? String, "Expanded")
  }
  func test17SyntheticGlassVoiceAndLiveText() {
    launch(voice: true)
    let transcript = app.staticTexts["voice-live-transcript"]
    let viewport = app.scrollViews["voice-transcript-viewport"]
    let finish = app.buttons["capture-voice-finish"]
    XCTAssertTrue(transcript.waitForExistence(timeout: 5))
    XCTAssertTrue(transcript.label.contains("明天"))
    XCTAssertEqual(app.staticTexts["voice-recording-state"].label, "Recording")
    XCTAssertTrue(app.staticTexts["voice-recording-elapsed"].exists)
    XCTAssertEqual(finish.label, "Stop and review")
    XCTAssertFalse(app.buttons["voice-live-captions"].exists)
    XCTAssertEqual(app.buttons["voice-transcription-options"].value as? String, "Collapsed")
    let initialTranscript = viewport.frame
    let initialFinish = finish.frame
    snapshot("synthetic-glass-voice-before-toggle")
    app.buttons["qa-extend-voice-transcript"].tap()
    XCTAssertTrue(transcript.label.contains("Synthetic final words."))
    XCTAssertEqual(viewport.frame.height, initialTranscript.height, accuracy: 2)
    XCTAssertEqual(finish.frame.minY, initialFinish.minY, accuracy: 2)
    revealVoiceOptions()
    try? app.debugDescription.write(toFile: root + "/" + phase + "-voice-hierarchy.txt", atomically: true, encoding: .utf8)
    let liveText = app.descendants(matching: .any)["voice-live-captions"].firstMatch
    XCTAssertTrue(liveText.waitForExistence(timeout: 5))
    XCTAssertTrue(["on", "1"].contains((liveText.value as? String ?? "").lowercased()))
    liveText.tap()
    XCTAssertTrue(["off", "0"].contains((liveText.value as? String ?? "").lowercased()))
    liveText.tap()
    XCTAssertTrue(["on", "1"].contains((liveText.value as? String ?? "").lowercased()))
    XCTAssertTrue(app.buttons["capture-voice-finish"].isHittable)
    XCTAssertTrue(app.buttons["capture-voice-cancel"].isHittable)
    snapshot("synthetic-glass-voice-live-text")
    app.buttons["capture-voice-cancel"].tap()
    XCTAssertTrue(app.staticTexts["Synthetic recording closed"].waitForExistence(timeout: 5))
  }
  func test18SyntheticGlassVoiceLargeDark() throws {
    launch(reduced: true, large: true, voice: true, dark: true, accessibility: true)
    XCTAssertTrue(app.buttons["capture-voice-finish"].isHittable)
    XCTAssertTrue(app.buttons["capture-voice-cancel"].isHittable)
    snapshot("synthetic-glass-voice-large-dark")
    try app.debugDescription.write(toFile: root + "/" + phase + "-voice-large-settings-hierarchy.txt", atomically: true, encoding: .utf8)
    revealVoiceOptions()
    let content = app.scrollViews["voice-recording-content"]
    XCTAssertTrue(content.waitForExistence(timeout: 5), "Settings must belong to the recording module's real ScrollView")
    let liveText = try XCTUnwrap((app.buttons.matching(identifier: "voice-live-captions").allElementsBoundByIndex
      + app.switches.matching(identifier: "voice-live-captions").allElementsBoundByIndex).first,
      "Live text must expose an actual button or switch, not only an accessibility wrapper")
    let transcription = try XCTUnwrap((app.buttons.matching(identifier: "voice-transcribe-choice").allElementsBoundByIndex
      + app.switches.matching(identifier: "voice-transcribe-choice").allElementsBoundByIndex).first,
      "Transcription must expose an actual button or switch, not only an accessibility wrapper")
    let liveValue = liveText.value as? String, transcriptionValue = transcription.value as? String
    for _ in 0..<4 {
      // Both points remain inside the module's scrollable body, above its
      // separate Send/Cancel footer. This never taps a processing setting.
      XCTAssertTrue(content.isHittable)
      content.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.75))
        .press(forDuration: 0.05, thenDragTo: content.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.25)),
          withVelocity: .slow, thenHoldForDuration: 0.05)
      if liveText.isHittable && transcription.isHittable { break }
    }
    XCTAssertTrue(liveText.isHittable && liveText.isEnabled, "The actual live-text setting remains reachable at large text")
    XCTAssertTrue(transcription.isHittable && transcription.isEnabled, "The actual transcription setting remains reachable at large text")
    XCTAssertEqual(liveText.value as? String, liveValue)
    XCTAssertEqual(transcription.value as? String, transcriptionValue)
    XCTAssertTrue(app.buttons["capture-voice-finish"].isHittable)
    XCTAssertTrue(app.buttons["capture-voice-cancel"].isHittable)
    snapshot("synthetic-glass-voice-large-dark-settings")

    launch(reduced: true, voice: true, dark: true, maximumText: true, reduceTransparency: true)
    XCTAssertTrue(app.buttons["capture-voice-finish"].isHittable)
    XCTAssertTrue(app.buttons["capture-voice-cancel"].isHittable)
    snapshot("synthetic-glass-voice-maximum-dark")
    app.buttons["capture-voice-cancel"].tap()
    XCTAssertTrue(app.staticTexts["Synthetic recording closed"].waitForExistence(timeout: 5))
  }

  func test19UnicodeAndHugeFocus() {
    launch()
    for index in [1, 3] {
      let fixtures = config["fixtures"] as! [[String: Any]]
      let id = fixtures.first { $0["index"] as? Int == index }!["id"] as! String
      let more = app.buttons["record-more-" + id]
      for _ in 0..<8 {
        if more.isHittable { break }
        app.swipeUp(velocity: .slow)
      }
      XCTAssertTrue(more.isHittable)
      more.tap()
      let text = app.staticTexts["record-full-text"]
      XCTAssertTrue(text.waitForExistence(timeout: 5))
      if index == 1 { XCTAssertTrue(text.label.contains("👨‍👩‍👧‍👦 日本語 العربية")) }
      else { XCTAssertGreaterThan(text.label.count, 100_000) }
      app.scrollViews["record-focus-content"].swipeUp()
      XCTAssertTrue(app.buttons["record-focus-reference"].isHittable)
      snapshot(index == 1 ? "focused-unicode" : "focused-huge")
      app.buttons["record-focus-close"].tap()
    }
  }
  func test20RepeatedKeyboardDismissal() {
    launch(); conversation()
    for round in 0..<3 {
      openChatAttachments()
      XCTAssertTrue(app.buttons["Message"].waitForExistence(timeout: 4))
      app.buttons["Message"].tap()
      let input = app.textViews["message-draft"]
      input.typeText("x")
      XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 4))
      XCTAssertGreaterThan(app.keyboards.firstMatch.frame.intersection(app.frame).height, 160)
      assertChatKeyboardAction()
      snapshot("repeated-keyboard-focus-\(round)")
      input.typeText(XCUIKeyboardKey.delete.rawValue)
      browseChatHistory()
      snapshot("repeated-keyboard-\(round)")
      app.buttons["chat-latest"].tap()
      let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == false"), object: app.buttons["chat-latest"])
      XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 8), .completed)
    }
  }
  func test21NewRepliesKeepFollowing() {
    launch(); conversation()
    let marker = "TAIL-" + UUID().uuidString
    let input = app.textViews["message-draft"]
    input.tap(); typeDraft("\nSYNTHETIC GET-386 tail-follow check " + marker, into: input)
    app.buttons["Send message"].tap()
    let reply = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC COMPLETE " + marker)).firstMatch
    XCTAssertTrue(reply.waitForExistence(timeout: 25))
    snapshot("new-reply-before-settlement-assertion")
    let path = root + "/events-" + runName + ".jsonl"
    let atBottom = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { return false }
      let rows = text.split(separator: "\n").compactMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
      guard let complete = rows.last(where: { $0["event"] as? String == "chat-reply-complete" && $0["marker"] as? String == marker }),
        let time = complete["time"] as? Double else { return false }
      return rows.contains { row in
        row["event"] as? String == "chat-reply-viewport" && row["marker"] as? String == marker
          && row["probe"] as? Int == 3 && (row["time"] as? Double ?? 0) > time
          && (row["distance"] as? Double ?? .infinity) <= 2
      }
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [atBottom], timeout: 8), .completed)
    XCTAssertFalse(app.buttons["chat-latest"].isHittable)
    snapshot("new-reply-follow")
  }

  func test24PhotosFullAccessAndForegroundRefresh() {
    app.resetAuthorizationStatus(for: .photos)
    launch(); conversation()
    app.buttons["chat-attach"].tap()
    let alert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
    XCTAssertTrue(alert.waitForExistence(timeout: 8))
    let allow = alert.buttons["Allow Full Access"]
    XCTAssertTrue(allow.exists)
    allow.tap()
    if alert.waitForExistence(timeout: 1), alert.buttons["Allow Full Access"].exists { alert.buttons["Allow Full Access"].tap() }
    XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
    let recents = app.descendants(matching: .any)["chat-recent-photos"].firstMatch
    XCTAssertTrue(recents.waitForExistence(timeout: 3) || app.staticTexts["No recent photos yet."].waitForExistence(timeout: 3))
    XCTAssertFalse(app.buttons["chat-enable-recent-photos"].exists)
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(app.buttons["Photos"].waitForExistence(timeout: 5))
    XCTAssertTrue(recents.exists || app.staticTexts["No recent photos yet."].exists)
    app.navigationBars["Add to message"].buttons["Done"].tap()
  }

  func test25DeniedPhotosKeepsSystemPickerAndDoesNotReprompt() {
    app.resetAuthorizationStatus(for: .photos)
    launch(); conversation()
    openChatAttachments(expectingPhotoPrompt: true)
    app.buttons["Photos"].tap()
    let picker = app.navigationBars["Photos"].firstMatch
    XCTAssertTrue(picker.waitForExistence(timeout: 10))
    let cancel = picker.buttons["Cancel"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 10), "The system Photos picker must remain usable after denying full-library access")
    cancel.tap()
    XCTAssertTrue(picker.waitForNonExistence(timeout: 8), "Cancel must dismiss the system Photos picker")
    let attach = app.buttons["chat-attach"]
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: attach)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 5), .completed)
    attach.tap()
    let panel = app.navigationBars["Add to message"]
    XCTAssertTrue(panel.waitForExistence(timeout: 5))
    let alert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
    XCTAssertFalse(alert.waitForExistence(timeout: 2), "Denied access must not prompt repeatedly")
    XCTAssertFalse(app.buttons["chat-enable-recent-photos"].exists)
    XCTAssertTrue(app.buttons["Photos"].exists)
    panel.buttons["Done"].tap()
  }

  private var systemShareClose: XCUIElement {
    app.buttons.matching(NSPredicate(format: "identifier == %@ OR label ==[c] %@", "header.closeButton", "Close")).firstMatch
  }

  func test23ShareCardFormatsAndSystemCancellation() {
    launch()
    app.buttons["record-more-" + firstID].tap()
    XCTAssertTrue(app.buttons["record-focus-share"].waitForExistence(timeout: 5))
    app.buttons["record-focus-share"].tap()
    let studio = app.navigationBars["Share"]
    XCTAssertTrue(studio.waitForExistence(timeout: 8))
    app.buttons["share-card-customize"].tap()
    for format in ["Square · 1:1", "Story · 9:16", "Portrait · 4:5"] {
      let picker = app.buttons["share-card-format"]
      let content = app.scrollViews["share-card-content"]
      XCTAssertTrue(content.waitForExistence(timeout: 5))
      for _ in 0..<4 {
        let exportTop = app.buttons["Share image"].frame.minY
        if picker.exists, picker.frame.maxY < exportTop - 8, picker.isHittable { break }
        // Start inside the content's side padding, above the fixed export bar.
        // An application-wide swipe can start on that bar or the image preview.
        let frame = content.frame
        let x = frame.minX + 10
        let top = max(frame.minY, studio.frame.maxY) + 24
        let bottom = min(frame.maxY, exportTop) - 24
        XCTAssertGreaterThan(bottom - top, 100)
        let origin = app.coordinate(withNormalizedOffset: .zero)
        origin.withOffset(CGVector(dx: x, dy: bottom)).press(forDuration: 0.05,
          thenDragTo: origin.withOffset(CGVector(dx: x, dy: top)))
      }
      XCTAssertTrue(picker.isHittable)
      XCTAssertLessThan(picker.frame.maxY, app.buttons["Share image"].frame.minY - 8, "Scroll the picker above the fixed export actions before tapping")
      picker.tap()
      app.buttons[format].tap()
      let share = app.buttons["Share image"]
      let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true AND hittable == true"), object: share)
      XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 12), .completed)
      share.tap()
      let close = systemShareClose
      XCTAssertTrue(close.waitForExistence(timeout: 10))
      snapshot("share-system-" + format.components(separatedBy: " ").first!.lowercased())
      close.tap()
      XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true AND hittable == true"), object: share)], timeout: 8), .completed)
      XCTAssertTrue(studio.exists)
    }
    studio.buttons["Done"].tap()
    XCTAssertTrue(app.buttons["record-focus-edit"].waitForExistence(timeout: 5))
  }

  func test62MessageSourcePreviewKeepsExactVersion() async throws {
    let sentinel = "SYNTHETIC message source preview " + UUID().uuidString
    control("message", ["text": sentinel, "withHistoricalSource": true])
    let initial = try await syntheticSavedMessages()
    let targetID = try XCTUnwrap(initial.first { ($0["text"] as? String)?.contains(sentinel) == true }?["id"] as? String)
    // The source is in Chat. Earlier cases may leave the first Notes fixture
    // far below the viewport, where looking for it scrolls the menu offscreen.
    launch(reduced: true, dark: true, requireFirstFixture: false, waitForInitialRecordsLayout: true)
    conversation()
    let before = try await referenceStatus()
    let target = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", sentinel)).firstMatch
    XCTAssertTrue(target.waitForExistence(timeout: 10))
    let previewTrigger = app.descendants(matching: .any)["chat-message-" + targetID].buttons["source-preview-trigger"]
    XCTAssertTrue(previewTrigger.waitForExistence(timeout: 6))
    let sourcePreview = app.navigationBars["Sources"]
    tapAndWait(previewTrigger, for: sourcePreview)
    let preview = app.buttons["source-preview-open"]
    XCTAssertTrue(preview.label.contains("Original text · Version 1"))
    XCTAssertTrue(preview.label.contains("SYNTHETIC quoted version one."))
    XCTAssertFalse(preview.label.contains("SYNTHETIC later version two."))
    snapshot("chat-source-preview")
    app.buttons["source-preview-open"].tap()
    let previewOriginal = app.navigationBars["Source"]
    XCTAssertTrue(previewOriginal.waitForExistence(timeout: 6))
    XCTAssertTrue(app.staticTexts["Original text · Version 1"].exists)
    XCTAssertTrue(app.staticTexts["Current original · version 2"].waitForExistence(timeout: 12))
    XCTAssertTrue(app.staticTexts["SYNTHETIC quoted version one."].exists)
    XCTAssertFalse(app.staticTexts["SYNTHETIC later version two."].exists)
    closeChatSource(previewOriginal)
    XCTAssertTrue(previewOriginal.waitForNonExistence(timeout: 6))
    XCTAssertTrue(target.isHittable)
    try await assertNoReferenceDispatch(since: before)
  }

  func test22QuietMessageActionsAndReaction() async throws {
    let sentinel = "SYNTHETIC GET-389 quiet action " + UUID().uuidString
    control("message", ["text": sentinel, "withHistoricalSource": true])
    let initial = try await syntheticSavedMessages()
    let targetID = try XCTUnwrap(initial.first { ($0["text"] as? String)?.contains(sentinel) == true }?["id"] as? String)
    launch(reduced: true, dark: true); conversation()
    let before = try await referenceStatus()
    let target = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", sentinel)).firstMatch
    XCTAssertTrue(target.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "reply-actions-")).firstMatch.exists)
    target.press(forDuration: 0.65)
    XCTAssertTrue(app.buttons["Reply"].waitForExistence(timeout: 4))
    XCTAssertFalse(app.menuItems["Copy"].exists, "The text-selection menu must not duplicate the reply actions")
    let replyButton = app.buttons["Reply"]
    let firstFrame = replyButton.frame
    var previousEdge = firstFrame.minY
    for name in ["Reply", "Copy", "Sources", "Share card", "More actions"] {
      let button = app.buttons[name]
      XCTAssertTrue(button.isHittable)
      let frame = button.frame
      XCTAssertEqual(frame.midX, firstFrame.midX, accuracy: 3, "Quick actions share one vertical menu")
      XCTAssertGreaterThanOrEqual(frame.width, 44 - 0.000001)
      XCTAssertGreaterThanOrEqual(frame.height, 44 - 0.000001)
      XCTAssertGreaterThanOrEqual(frame.minY, previousEdge - 1)
      previousEdge = frame.maxY
    }
    snapshot("compact-reply-actions")
    app.buttons["Sources"].tap()
    let source = app.navigationBars["Source"]
    XCTAssertTrue(source.waitForExistence(timeout: 6))
    XCTAssertTrue(app.staticTexts["Original text · Version 1"].exists)
    XCTAssertTrue(app.staticTexts["SYNTHETIC quoted version one."].exists)
    XCTAssertFalse(app.staticTexts["SYNTHETIC later version two."].exists)
    snapshot("reply-exact-historical-source")
    closeChatSource(source)
    XCTAssertTrue(target.isHittable)
    target.press(forDuration: 0.65)
    app.buttons["More actions"].tap()
    XCTAssertTrue(app.buttons["Select messages"].exists)
    app.buttons["More reactions"].tap()
    XCTAssertTrue(app.navigationBars["Reaction"].waitForExistence(timeout: 4))
    app.buttons["React with 👍"].tap()
    XCTAssertTrue(app.buttons["Your reaction, 👍"].waitForExistence(timeout: 8))
    try await assertSavedUserReaction(targetID, "👍")
    try await assertNoReferenceDispatch(since: before)
    target.press(forDuration: 0.65); app.buttons["More actions"].tap(); app.buttons["More reactions"].tap()
    XCTAssertTrue(app.navigationBars["Reaction"].waitForExistence(timeout: 4))
    app.buttons["React with ❤️"].tap()
    XCTAssertTrue(app.buttons["Your reaction, ❤️"].waitForExistence(timeout: 8))
    try await assertSavedUserReaction(targetID, "❤️")
    XCTAssertFalse(app.buttons["Your reaction, 👍"].exists)
    try await assertNoReferenceDispatch(since: before)
    snapshot("quiet-reaction")
    target.press(forDuration: 0.65)
    app.buttons["More actions"].tap()
    app.buttons["Select messages"].tap()
    XCTAssertTrue(app.staticTexts["1 selected"].waitForExistence(timeout: 4))
    XCTAssertFalse(app.textViews["message-draft"].exists)
    snapshot("quiet-multi-selection")
    app.buttons["Done"].tap()
    XCTAssertTrue(app.textViews["message-draft"].waitForExistence(timeout: 4))
    target.press(forDuration: 0.65)
    app.buttons["More actions"].tap()
    app.buttons["More reactions"].tap()
    let remove = app.buttons["Remove my reaction"]
    XCTAssertTrue(remove.waitForExistence(timeout: 6))
    XCTAssertTrue(remove.isHittable)
    remove.tap()
    let removed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.buttons["Your reaction, ❤️"])
    XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 8), .completed)
    try await assertSavedUserReaction(targetID, nil)
    try await assertNoReferenceDispatch(since: before)
  }

  func test27LocalCaptureWhileAcknowledgementIsHeld() async throws {
    launch(resetCaptureShortcuts: true)
    let token = UUID().uuidString
    let first = "SYNTHETIC GET-334 first retained original " + token
    let second = "SYNTHETIC GET-334 second retained original " + token
    control("capture-gate", ["hold": true, "texts": [first, second]])
    let write = app.buttons["capture-shortcut-write"]
    let editor = app.textViews["record-draft"]
    for text in [first, second] {
      write.tap(); XCTAssertTrue(editor.waitForExistence(timeout: 5))
      editor.tap(); editor.typeText(text)
      XCTAssertEqual(editor.value as? String, text)
      app.buttons["record-save"].tap()
      let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: editor)
      XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 5), .completed, "Local commit must dismiss its editor without HTTP")
      let available = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: write)
      XCTAssertEqual(XCTWaiter.wait(for: [available], timeout: 5), .completed, "The next capture must be usable while HTTP is held")
      // The card identifier propagates through SwiftUI's wrappers. Read the
      // actual receipt text rather than relying on a child identifier.
      let statuses = app.staticTexts.matching(NSPredicate(format: "label IN %@", [
        "Saving on this device…", "Saved here · waiting to send", "Sending…", "Saved here · needs attention"
      ]))
      XCTAssertTrue(statuses.firstMatch.waitForExistence(timeout: 5))
      let committed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
        !statuses.allElementsBoundByIndex.contains { $0.label.contains("Saving on this device") }
      }, object: nil)
      XCTAssertEqual(XCTWaiter.wait(for: [committed], timeout: 5), .completed, "A committed capture cannot keep showing local saving")
    }
    let pending = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "pending-record-"))
    // SwiftUI exposes several accessibility wrappers for one card. Count its
    // stable capture identity, then require those exact identities on reopen.
    let capturedIDs = Set(pending.allElementsBoundByIndex.map(\.identifier))
    XCTAssertEqual(capturedIDs.count, 2, "Both durable originals must be immediately visible")
    let held = expectation(description: "Verify the actual server write gate is holding")
    URLSession.shared.dataTask(with: URL(string: (config["origin"] as! String) + "/qa/capture-status")!) { data, _, error in
      XCTAssertNil(error)
      let result = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      XCTAssertGreaterThan(result?["held"] as? Int ?? 0, 0)
      XCTAssertEqual((result?["records"] as? [[String: String]] ?? []).count, 0)
      held.fulfill()
    }.resume()
    await fulfillment(of: [held], timeout: 10)
    snapshot("local-captures-held-network")
    app.terminate(); launch(requireFirstFixture: false)
    XCTAssertEqual(Set(pending.allElementsBoundByIndex.map(\.identifier)), capturedIDs, "Relaunch must restore the same two local obligations")
    snapshot("local-captures-reopened")
    control("capture-gate", ["hold": false])
    let synced = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in pending.count == 0 }, object: nil)
    await fulfillment(of: [synced], timeout: 15)
    // A lazy list can briefly remove both wrappers while replacing just one
    // card. Verify the same two IDs against the actual service journal too.
    let statusURL = URL(string: (config["origin"] as! String) + "/qa/capture-status")!
    let deadline = ContinuousClock.now + .seconds(12)
    var records = [[String: String]]()
    repeat {
      let (data, response) = try await URLSession.shared.data(from: statusURL)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
      let result = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
      records = try XCTUnwrap(result["records"] as? [[String: String]])
      if records.count >= 2 { break }
      try await Task.sleep(for: .milliseconds(150))
    } while ContinuousClock.now < deadline
    XCTAssertEqual(records.count, 2, "Recovered retries must not duplicate either original")
    XCTAssertEqual(Set(records.compactMap { $0["text"] }), Set([first, second]))
    XCTAssertEqual(Set(records.compactMap { $0["id"] }.map { "pending-record-" + $0 }), capturedIDs)
    XCTAssertEqual(pending.count, 0)
    snapshot("local-captures-synced")
  }

  func testPRODUCT01OfflineTextEditAndShare() throws {
    launch(requireFirstFixture: false, resetCaptureShortcuts: true)
    let token = UUID().uuidString
    let original = "SYNTHETIC PRODUCT-01 original " + token
    let suffix = " edited offline"
    let edited = original + suffix
    control("capture-gate", ["offline": true, "texts": [original, edited]])
    defer { control("capture-gate", ["hold": false]) }

    let writer = app.textViews["record-draft"]
    app.buttons["capture-shortcut-write"].tap()
    XCTAssertTrue(writer.waitForExistence(timeout: 5))
    writer.tap()
    writer.typeText(original)
    app.buttons["record-save"].tap()
    let pending = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "pending-record-"))
    let local = pending.firstMatch
    XCTAssertTrue(local.waitForExistence(timeout: 6))
    let id = local.identifier.replacingOccurrences(of: "pending-record-", with: "")
    XCTAssertNotNil(UUID(uuidString: id))
    let more = app.buttons["record-more-" + id]
    XCTAssertTrue(more.waitForExistence(timeout: 5))
    more.tap()
    let edit = app.buttons["Edit record"].firstMatch
    XCTAssertTrue(edit.waitForExistence(timeout: 8), "A saved offline text card must expose Edit record")
    edit.tap()
    let editor = app.textViews["record-edit-draft"]
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    editor.press(forDuration: 0.05)
    editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: original.count) + edited)
    app.buttons["record-edit-save"].tap()
    let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: editor)
    XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 6), .completed)

    app.terminate()
    launch(requireFirstFixture: false)
    let restored = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", edited)).firstMatch
    XCTAssertTrue(restored.waitForExistence(timeout: 7))
    XCTAssertTrue(pending.allElementsBoundByIndex.contains { $0.identifier == "pending-record-" + id })
    let shareAction = app.descendants(matching: .any)["record-share-local"].firstMatch
    tapAndWait(more, for: shareAction)
    XCTAssertEqual(shareAction.label, "Share")
    let studio = app.navigationBars["Share"]
    tapAndWait(shareAction, for: studio, from: shareAction)
    let image = app.buttons["Share image"]
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true AND hittable == true"), object: image)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 12), .completed)
    image.tap()
    let close = systemShareClose
    XCTAssertTrue(close.waitForExistence(timeout: 10))
    close.tap()
    studio.buttons["Done"].tap()

    control("capture-gate", ["hold": false])
    let synced = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(synced.waitForExistence(timeout: 20))
    XCTAssertTrue(restored.exists)
    let auth = try JSONSerialization.jsonObject(with:
      Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))) as! [String: Any]
    let origin = config["origin"] as! String
    var request = URLRequest(url: URL(string: origin + "/api/v1/records/" + id)!)
    request.setValue("Bearer " + (auth["access_token"] as! String), forHTTPHeaderField: "Authorization")
    request.setValue((auth["user"] as! [String: Any])["id"] as? String, forHTTPHeaderField: "X-Tormie-User-ID")
    let readback = expectation(description: "The same card and both versions are available over the API")
    URLSession.shared.dataTask(with: request) { data, response, _ in
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
      let result = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      let current = result?["record"] as? [String: Any]
      XCTAssertEqual(current?["id"] as? String, id)
      XCTAssertEqual(current?["version"] as? Int, 2)
      XCTAssertEqual((result?["versions"] as? [[String: Any]])?.compactMap { $0["text"] as? String }, [original, edited])
      readback.fulfill()
    }.resume()
    wait(for: [readback], timeout: 5)
  }

  func testSentenceSelectionSeeksTheAttachedOriginal() async throws {
    let id = UUID().uuidString.lowercased()
    control("voice-edit-note", ["id": id, "timing": true])
    launch(requireFirstFixture: false)
    let menu = app.buttons["record-more-" + id].firstMatch
    XCTAssertTrue(menu.waitForExistence(timeout: 12))
    let open = app.buttons["record-focus-original"]
    tapAndWait(menu, for: open)
    open.tap()
    let picker = app.buttons["recording-passages"].firstMatch
    XCTAssertTrue(picker.waitForExistence(timeout: 10))
    let baseline = try await sharedVoiceStatus()
    picker.tap()
    let middle = app.buttons["recording-passage-13"].firstMatch
    XCTAssertTrue(middle.waitForExistence(timeout: 5))
    XCTAssertTrue(middle.label.contains("中间一句。"))
    if !middle.isHittable { app.swipeUp(velocity: .slow) }
    middle.tap()
    let seek = app.descendants(matching: .any)["voice-seek"].firstMatch
    let play = app.buttons["voice-play"].firstMatch
    let reached = NSPredicate { element, _ in
      guard let value = (element as? XCUIElement)?.value as? String,
        let first = value.split(separator: " ").first, let time = Int(first) else { return false }
      return time >= 5 && time < 12
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: reached, object: seek)], timeout: 12)
    XCTAssertTrue(play.label.hasPrefix("Pause"))
    play.tap()
    let selected = try sharedVoiceEvents().last { $0["event"] as? String == "waveform-commit" }
    XCTAssertEqual((selected?["seconds"] as? NSNumber)?.doubleValue ?? -1, 4.25, accuracy: 0.001)
    snapshot("timed-recording-sentence")
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["provider"] as? Int, baseline["provider"] as? Int)
    XCTAssertEqual(after["job_submissions"] as? Int, baseline["job_submissions"] as? Int)
  }

  func testOfflineCorrectAttachedVoiceWithoutChangingCaption() async throws {
    let id = UUID().uuidString.lowercased()
    control("voice-edit-note", ["id": id])
    launch(requireFirstFixture: false)
    let saved = app.descendants(matching: .any)["record-card-" + id].firstMatch
    let pending = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    XCTAssertTrue(saved.waitForExistence(timeout: 10))
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["hold": false]) }
    let editor = app.textViews["record-edit-transcript"]
    func openCorrection(local: Bool) {
      let more = app.buttons["record-more-" + id].firstMatch
      XCTAssertTrue(more.waitForExistence(timeout: 6))
      let original = app.buttons[local ? "View original and versions" : "record-focus-original"].firstMatch
      tapAndWait(more, for: original)
      original.tap()
      let correct = app.buttons["record-correct-transcript"]
      XCTAssertTrue(correct.waitForExistence(timeout: 6))
      correct.tap()
      XCTAssertTrue(editor.waitForExistence(timeout: 5))
    }
    for (from, to) in [("SYNTHETIC voice A","SYNTHETIC voice B"), ("SYNTHETIC voice B","SYNTHETIC voice C")] {
      let local = pending.exists
      openCorrection(local: local)
      XCTAssertEqual(editor.value as? String, from)
      editor.tap()
      editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: from.count) + to)
      XCTAssertEqual(editor.value as? String, to)
      if !local {
        let durable = NSPredicate { _, _ in
          (try? self.currentRunEvents())?.contains {
            $0["event"] as? String == "transcript-checkpoint" &&
              $0["id"] as? String == id && $0["bytes"] as? Int == to.utf8.count
          } == true
        }
        await fulfillment(of: [XCTNSPredicateExpectation(predicate: durable, object: nil)], timeout: 8)
        app.terminate()
        launch(requireFirstFixture: false)
        XCTAssertTrue(saved.waitForExistence(timeout: 10))
        XCTAssertFalse(pending.exists, "An unsaved correction cannot enter the delivery queue")
        openCorrection(local: false)
        XCTAssertTrue(app.descendants(matching: .any)["transcript-edit-recovered"].firstMatch.waitForExistence(timeout: 6))
        XCTAssertEqual(editor.value as? String, to)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC handwritten A")).firstMatch.exists)
        snapshot("offline-transcript-draft-restored")
      }
      app.navigationBars["Original record"].buttons["Done"].tap()
      XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
      XCTAssertTrue(pending.waitForExistence(timeout: 6))
      XCTAssertTrue(pending.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC handwritten A")).firstMatch.waitForExistence(timeout: 5))
      XCTAssertTrue(pending.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", to)).firstMatch.waitForExistence(timeout: 5))
      if !local {
        app.terminate()
        launch(requireFirstFixture: false)
        XCTAssertTrue(pending.waitForExistence(timeout: 6))
      }
    }
    snapshot("offline-corrected-voice")
    control("capture-gate", ["hold": false])
    XCTAssertTrue(saved.waitForExistence(timeout: 25))
    let auth = try XCTUnwrap(JSONSerialization.jsonObject(with:
      Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))) as? [String: Any])
    var request = URLRequest(url: URL(string: (config["origin"] as! String) + "/api/v1/records/" + id)!)
    request.setValue("Bearer " + (auth["access_token"] as! String), forHTTPHeaderField: "Authorization")
    request.setValue((auth["user"] as! [String: Any])["id"] as? String, forHTTPHeaderField: "X-Tormie-User-ID")
    let (data, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    let versions = try XCTUnwrap(body["versions"] as? [[String: Any]])
    XCTAssertEqual(versions.compactMap { $0["text"] as? String }, Array(repeating:"SYNTHETIC handwritten A",count:3))
    let transcripts = versions.compactMap { ($0["meta"] as? [String: Any])?["transcript"] as? [String: Any] }
    XCTAssertEqual(transcripts.compactMap { $0["text"] as? String }, ["SYNTHETIC voice A", "SYNTHETIC voice B", "SYNTHETIC voice C"])
    let ids = versions.compactMap { ($0["assets"] as? [[String: Any]])?.first?["id"] as? String }
    XCTAssertEqual(ids.count, 3)
    XCTAssertEqual(Set(ids).count, 1)
    XCTAssertEqual(transcripts.compactMap { $0["original_asset_id"] as? String }, ids)
  }

  func testOfflineConflictShowsBaseAndBothEdits() async throws {
    try await reviewOfflineEdits(viaSync: false)
  }

  func testSyncStatusOpensTheRightVersionComparison() async throws {
    try await reviewOfflineEdits(viaSync: true)
  }

  func testAnotherEditDuringComparisonRequiresReviewingTheNewVersion() async throws {
    try await reviewOfflineEdits(viaSync: false, anotherEdit: true)
  }

  private func reviewOfflineEdits(viaSync: Bool, anotherEdit: Bool = false) async throws {
    let id = UUID().uuidString.lowercased()
    control("edit-probe", ["id": id, "action": "compare"])
    launch(reduced: !anotherEdit, large: anotherEdit, dark: anotherEdit, requireFirstFixture: false)
    let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
    let pending = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 10))
    app.buttons["record-more-" + id].tap()
    let action = app.buttons["record-focus-edit"].firstMatch
    XCTAssertTrue(action.waitForExistence(timeout: 5))
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "hittable == true"), object: action)], timeout: 5), .completed)
    action.tap()
    let editor = app.textViews["record-edit-draft"]
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertEqual(editor.value as? String, "SYNTHETIC A")
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["hold": false]) }
    editor.press(forDuration: 0.05)
    editor.typeText(XCUIKeyboardKey.delete.rawValue)
    await fulfillment(of: [XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "value == %@", "SYNTHETIC "), object: editor)], timeout: 5)
    editor.typeText("B")
    await fulfillment(of: [XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "value == %@", "SYNTHETIC B"), object: editor)], timeout: 5)
    app.buttons["record-edit-save"].tap()
    XCTAssertTrue(pending.waitForExistence(timeout: 5))
    control("edit-probe", ["id": id, "action": "peer"])
    control("capture-gate", ["hold": false])
    let compare = pending.buttons["record-review-edits"].firstMatch
    XCTAssertTrue(compare.waitForExistence(timeout: 30))
    snapshot("conflict-one-card")
    if viaSync {
      let row = openSyncNote(id)
      XCTAssertTrue(row.label.contains("Compare edits"))
      XCTAssertTrue(row.label.contains("SYNTHETIC B"))
      snapshot("sync-inbox-conflict")
      row.tap()
    } else { compare.tap() }
    let remote = app.staticTexts["record-review-latest"].firstMatch
    XCTAssertTrue(remote.waitForExistence(timeout: 8))
    XCTAssertEqual(remote.label, "SYNTHETIC C")
    XCTAssertEqual(app.staticTexts["record-review-local"].firstMatch.label, "SYNTHETIC B")
    XCTAssertFalse(app.buttons["record-review-merge"].exists)
    XCTAssertTrue(app.buttons["record-review-copy"].exists)
    let saveVersion = app.buttons["record-review-confirm"]
    let saveCopy = app.buttons["record-review-copy"]
    XCTAssertGreaterThanOrEqual(saveVersion.frame.height, 44)
    XCTAssertGreaterThanOrEqual(saveCopy.frame.height, 44)
    XCTAssertFalse(saveVersion.frame.intersects(saveCopy.frame))
    XCTAssertEqual(saveVersion.label, "Save as next version")
    XCTAssertEqual(saveCopy.label, "Save as a separate note")
    let disclosure = app.buttons["record-review-show-base"].firstMatch
    XCTAssertGreaterThanOrEqual(disclosure.frame.height, 44)
    disclosure.tap()
    let baseline = app.staticTexts["record-review-base"].firstMatch
    XCTAssertTrue(baseline.waitForExistence(timeout: 3))
    XCTAssertEqual(baseline.label, "SYNTHETIC A")
    XCTAssertEqual(disclosure.value as? String, "Expanded")
    snapshot("conflict-three-versions")
    disclosure.tap()
    XCTAssertTrue(baseline.waitForNonExistence(timeout: 3))
    XCTAssertEqual(disclosure.value as? String, "Collapsed")
    if anotherEdit {
      control("edit-probe", ["id": id, "action": "later-peer"])
      let update = app.buttons["record-review-newer"]
      XCTAssertTrue(update.waitForExistence(timeout: 30))
      XCTAssertFalse(saveVersion.exists)
      XCTAssertEqual(remote.label, "SYNTHETIC C")
      XCTAssertEqual(app.staticTexts["record-review-local"].firstMatch.label, "SYNTHETIC B")
      snapshot("conflict-arrived")
      update.tap()
      waitLabel(remote, "SYNTHETIC D")
      XCTAssertTrue(saveVersion.waitForExistence(timeout: 5))
      XCTAssertFalse(update.exists)
      XCTAssertEqual(app.staticTexts["record-review-local"].firstMatch.label, "SYNTHETIC B")
      snapshot("conflict-renewed")
    }
    saveVersion.tap()
    XCTAssertTrue(card.waitForExistence(timeout: 15))
    XCTAssertFalse(pending.exists)
    let probe = URL(string: (config["origin"] as! String) + "/qa/edit-probe")!
    let (data, _) = try await URLSession.shared.data(from: probe)
    let after = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    let expected = anotherEdit ? ["SYNTHETIC A", "SYNTHETIC C", "SYNTHETIC D", "SYNTHETIC B"]
      : ["SYNTHETIC A", "SYNTHETIC C", "SYNTHETIC B"]
    XCTAssertEqual(after["versions"] as? [String], expected)
  }

  func testOfflineInterruptedComparisonRecoversUnsavedWordsAndPhoto() async throws {
    let id = UUID().uuidString.lowercased()
    let other = UUID().uuidString.lowercased()
    control("edit-probe", ["id": id, "action": "compare", "other": other])
    launch(reduced: true, requireFirstFixture: false, editPhoto: true)
    let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 12))
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]) }
    editWhileDisconnected(id, from: "SYNTHETIC A", to: "SYNTHETIC B")
    editWhileDisconnected(other, from: "SYNTHETIC A", to: "SYNTHETIC D")
    control("edit-probe", ["id": id, "action": "peer"])
    control("capture-gate", ["offline": false])
    let first = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let second = app.descendants(matching: .any)["pending-record-" + other].firstMatch
    let compare = first.buttons["record-review-edits"].firstMatch
    XCTAssertTrue(compare.waitForExistence(timeout: 30))
    XCTAssertTrue(second.buttons["record-review-edits"].firstMatch.waitForExistence(timeout: 15))
    snapshot("conflict-two-local-notes")
    let back = app.buttons["record-review-back"]
    let editor = app.textViews["record-edit-draft"]
    tapAndWait(compare, for: back)
    XCTAssertEqual(app.staticTexts["record-review-local"].firstMatch.label, "SYNTHETIC B")
    tapAndWait(back, for: editor)
    tapAndWait(app.buttons["record-insert-image"], for: app.buttons["Remove synthetic-portrait.png"])
    editor.press(forDuration: 0.05)
    let final = "SYNTHETIC bridge"
    editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "SYNTHETIC B".count) + final)
    XCTAssertEqual(editor.value as? String, final)
    let saved = NSPredicate { _, _ in
      (try? self.currentRunEvents())?.contains {
        $0["event"] as? String == "record-editor-checkpoint" && $0["id"] as? String == id &&
          $0["bytes"] as? Int == final.utf8.count && $0["additions"] as? Int == 1
      } == true
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: saved, object: nil)], timeout: 8)
    app.terminate()
    launch(reduced: true, requireFirstFixture: false)
    XCTAssertTrue(compare.waitForExistence(timeout: 10))
    tapAndWait(compare, for: back)
    XCTAssertEqual(app.staticTexts["record-review-local"].firstMatch.label, final)
    XCTAssertEqual(app.staticTexts["record-review-latest"].firstMatch.label, "SYNTHETIC C")
    snapshot("reopened-conflict-checkpoint")
    tapAndWait(back, for: editor)
    XCTAssertEqual(editor.value as? String, final)
    XCTAssertTrue(app.buttons["Remove synthetic-portrait.png"].exists)
    XCTAssertTrue(app.descendants(matching: .any)["record-edit-recovered"].firstMatch.exists)
    snapshot("reopened-editor-checkpoint")
    let untouched = try await serviceRecord(id)
    XCTAssertEqual(untouched["text"] as? String, "SYNTHETIC C")
    XCTAssertEqual(untouched["version"] as? Int, 2)
    XCTAssertTrue((untouched["assets"] as? [[String: Any]] ?? []).isEmpty)
    let neighbor = try await serviceRecord(other)
    XCTAssertEqual(neighbor["text"] as? String, "SYNTHETIC E")
    XCTAssertTrue((neighbor["assets"] as? [[String: Any]] ?? []).isEmpty)
  }

  private func editWhileDisconnected(_ id: String, from: String, to: String, addPhoto: Bool = false) {
    let editor = app.textViews["record-edit-draft"]
    let local = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let more = app.buttons["record-more-" + id].firstMatch
    XCTAssertTrue(more.waitForExistence(timeout: 6))
    let pending = local.exists
    more.tap()
    let action = app.buttons[pending ? "Edit record" : "record-focus-edit"].firstMatch
    XCTAssertTrue(action.waitForExistence(timeout: 5))
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "hittable == true"), object: action)], timeout: 5), .completed)
    action.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertEqual(editor.value as? String, from)
    if addPhoto {
      tapAndWait(app.buttons["record-insert-image"], for: app.buttons["Remove synthetic-portrait.png"])
    }
    editor.press(forDuration: 0.05)
    editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: from.count) + to)
    XCTAssertEqual(editor.value as? String, to)
    app.buttons["record-edit-save"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 3), "Done closes after local storage before a PATCH reply is available")
    XCTAssertTrue(local.waitForExistence(timeout: 5))
  }

  func testLocalQuoteResolvesAfterSyncWithoutSending() async throws {
    let id = UUID().uuidString.lowercased()
    control("edit-probe", ["id": id, "action": "compare"])
    launch(reduced: true, dark: true, requireFirstFixture: false)
    let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 10))
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["hold": false]) }
    let words = "SYNTHETIC private revision"
    editWhileDisconnected(id, from: "SYNTHETIC A", to: words)
    let before = try await referenceStatus()
    let menu = app.buttons["record-more-" + id].firstMatch
    let action = app.buttons["record-quote-local"]
    tapAndWait(menu, for: action)
    let quote = app.buttons["On this device · Not sent"]
    tapAndWait(action, for: quote)
    XCTAssertEqual(quote.value as? String, words)
    snapshot("chat-quote-local")
    tapAndWait(quote, for: app.buttons["source-return-to-chat"])
    XCTAssertTrue(app.staticTexts[words].waitForExistence(timeout: 5))
    app.buttons["source-return-to-chat"].tap()
    try await assertNoReferenceDispatch(since: before)
    control("capture-gate", ["hold": false])
    let confirmed = app.buttons["Open unsent reference, version 2"]
    XCTAssertTrue(confirmed.waitForExistence(timeout: 35))
    XCTAssertEqual(confirmed.value as? String, words)
    XCTAssertFalse(quote.exists)
    snapshot("chat-quote-confirmed")
    try await assertNoReferenceDispatch(since: before)
    app.buttons["Remove unsent reference"].tap()
    XCTAssertTrue(confirmed.waitForNonExistence(timeout: 5))
  }

  func testEditLatestOfflineVersionFromSearch() async throws {
    let id = UUID().uuidString.lowercased()
    control("edit-probe", ["id": id, "action": "compare"])
    launch(reduced: true, dark: true, requireFirstFixture: false)
    let saved = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(saved.waitForExistence(timeout: 10))
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["hold": false]) }
    let b = "SYNTHETIC Lantern", c = "SYNTHETIC Forest"
    editWhileDisconnected(id, from: "SYNTHETIC A", to: b)
    let query = app.textFields["record-search-query"]
    tapAndWait(app.buttons["workspace-search"], for: query)
    query.tap()
    query.typeText("Lantern")
    let hit = app.buttons["record-search-hit-" + id]
    let edit = app.buttons["record-search-edit"]
    XCTAssertTrue(hit.waitForExistence(timeout: 8))
    tapAndWait(hit, for: edit)
    snapshot("search-pending-reader")
    let editor = app.textViews["record-edit-draft"]
    tapAndWait(edit, for: editor)
    XCTAssertEqual(editor.value as? String, b)
    editor.press(forDuration: 0.05)
    editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: b.count) + c)
    XCTAssertEqual(editor.value as? String, c)
    snapshot("search-second-edit")
    app.buttons["record-edit-save"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
    let visible = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", c)).firstMatch
    XCTAssertTrue(visible.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["record-search-reference"].exists)
    snapshot("search-updated-reader")
    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(query.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["record-search-retry"].waitForExistence(timeout: 12))
    XCTAssertFalse(hit.exists, "A removed word cannot resurrect the previous local match")
    app.buttons["record-search-clear"].tap()
    query.tap()
    query.typeText("Forest")
    XCTAssertTrue(hit.waitForExistence(timeout: 8))
    XCTAssertEqual(app.buttons.matching(identifier: "record-search-hit-" + id).count, 1)
    app.terminate()
    launch(requireFirstFixture: false)
    XCTAssertTrue(visible.waitForExistence(timeout: 10))
    XCTAssertFalse(saved.exists)
    control("capture-gate", ["hold": false])
    XCTAssertTrue(saved.waitForExistence(timeout: 25))
    let result = try await serviceRecord(id)
    XCTAssertEqual(result["text"] as? String, c)
    let probe = URL(string: (config["origin"] as! String) + "/qa/edit-probe")!
    let (data, _) = try await URLSession.shared.data(from: probe)
    let versions = try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["versions"] as? [String])
    XCTAssertEqual(versions, ["SYNTHETIC A", b, c])
    snapshot("search-edit-synced")
  }

  func testOfflineEditWhileCommittedReplyIsMissing() async throws {
    let id = UUID().uuidString.lowercased()
    control("edit-probe", ["id": id])
    launch(requireFirstFixture: false)
    let saved = app.descendants(matching: .any)["record-card-" + id].firstMatch
    let local = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    let probe = URL(string: (config["origin"] as! String) + "/qa/edit-probe")!
    func status() async throws -> [String: Any] {
      let (data, _) = try await URLSession.shared.data(from: probe)
      return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
    XCTAssertTrue(saved.waitForExistence(timeout: 10))
    editWhileDisconnected(id, from: "SYNTHETIC A", to: "SYNTHETIC B")
    var snapshotB = try await status()
    for _ in 0..<30 where snapshotB["held"] as? Int != 1 {
      try await Task.sleep(for: .milliseconds(100))
      snapshotB = try await status()
    }
    XCTAssertEqual(snapshotB["held"] as? Int, 1)
    XCTAssertEqual(snapshotB["versions"] as? [String], ["SYNTHETIC A","SYNTHETIC B"])
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["hold": false]) }
    editWhileDisconnected(id, from: "SYNTHETIC B", to: "SYNTHETIC C")
    let showingC = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "SYNTHETIC C")).firstMatch
    XCTAssertTrue(showingC.waitForExistence(timeout: 5))
    snapshot("offline-edit-held-reply")
    app.terminate()
    launch(requireFirstFixture: false)
    XCTAssertTrue(local.waitForExistence(timeout: 5))
    XCTAssertTrue(showingC.waitForExistence(timeout: 5))
    XCTAssertFalse(saved.exists)
    snapshot("offline-edit-restored")
    let query = app.textFields["record-search-query"]
    let result = app.buttons["record-search-hit-" + id]
    let retry = app.buttons["record-search-retry"]
    tapAndWait(app.buttons["workspace-search"], for: query)
    query.tap()
    query.typeText("SYNTHETIC A")
    XCTAssertTrue(retry.waitForExistence(timeout: 12))
    XCTAssertFalse(result.exists, "The cached version must not match a removed phrase")
    app.buttons["record-search-clear"].tap()
    query.tap()
    query.typeText("SYNTHETIC C")
    XCTAssertTrue(result.waitForExistence(timeout: 5))
    XCTAssertTrue(retry.waitForExistence(timeout: 12))
    XCTAssertEqual(app.buttons.matching(identifier: "record-search-hit-" + id).count, 1)
    XCTAssertTrue(result.label.contains("Not synced yet"))
    snapshot("offline-search-local")
    tapAndWait(result, for: app.buttons["record-search-copy"])
    XCTAssertTrue(showingC.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["record-search-reference"].exists)
    snapshot("offline-search-reader")
    // Stay in the reader while the receipt arrives. The same note becomes
    // selectable as a source only after the acknowledged version is visible.
    control("capture-gate", ["hold": false])
    XCTAssertTrue(app.buttons["record-search-reference"].waitForExistence(timeout: 25))
    XCTAssertTrue(showingC.exists)
    snapshot("offline-search-acknowledged")
    tapAndWait(app.navigationBars.buttons.element(boundBy: 0), for: result,
               from: app.buttons["record-search-reference"])
    XCTAssertFalse(result.label.contains("Not synced yet"))
    XCTAssertEqual(app.buttons.matching(identifier: "record-search-hit-" + id).count, 1)
    app.buttons["record-search-done"].tap()
    XCTAssertTrue(saved.waitForExistence(timeout: 25))
    XCTAssertFalse(local.exists)
    let after = try await status()
    XCTAssertEqual(after["committed"] as? Int, 1)
    XCTAssertEqual(after["versions"] as? [String], ["SYNTHETIC A","SYNTHETIC B","SYNTHETIC C"])
    XCTAssertTrue(showingC.exists)
  }

  func test28PartialInsightAndOpeningChatStayUnsent() async throws {
    launch(requireFirstFixture: false)
    try revealExactReferenceCard("partial-reference")
    let before = try await referenceStatus()
    revealInsight()
    XCTAssertTrue(try referenceSelections().isEmpty, "Partial reveal alone cannot select or send")
    try await assertNoReferenceDispatch(since: before)
    snapshot("reference-partial-native-action")
    firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.3)).tap()
    app.buttons["record-replies-" + firstID].tap()
    XCTAssertTrue(app.buttons["discussion-source"].waitForExistence(timeout: 6))
    XCTAssertFalse(app.navigationBars["Replies"].exists)
    XCTAssertTrue(app.textViews["discussion-draft"].exists)
    for id in ["chat-attach", "chat-emoji", "chat-voice"] {
      XCTAssertTrue(app.buttons[id].exists, "Missing shared input control: " + id)
    }
    try await assertNoReferenceDispatch(since: before)
    snapshot("note-discussion-reference")
  }

  func referenceFirstNoteInMain() {
    app.buttons["record-more-" + firstID].tap()
    app.buttons["record-focus-original"].tap()
    let main = app.buttons["Reference in main chat"]
    XCTAssertTrue(main.waitForExistence(timeout: 6))
    if !main.isHittable { app.swipeUp() }
    main.tap()
  }

  func revealExactReferenceCard(_ prefix: String) throws {
    let recordList = app.descendants(matching: .any)["workspace-records"].firstMatch
    // A single AX traversal of the 5,000-note fixture can take most of
    // eight seconds on a hosted Simulator. Allow the second hit test to run.
    waitPage("Records", target: recordList, controlTimeout: 20)
    func safeReferenceViewport() -> CGRect? {
      guard recordList.exists else { return nil }
      let viewport = recordList.frame.intersection(app.frame)
      guard viewport.width >= app.frame.width - 2 else { return nil }
      let menu = app.buttons["workspace-menu"]
      let top = menu.exists && menu.isHittable ? max(viewport.minY, menu.frame.maxY) : viewport.minY
      let visibleDock = ["capture-shortcut-write", "capture-direct-voice", "capture-shortcut-add"]
        .map { app.buttons[$0] }.filter { $0.exists && $0.isHittable }
      guard let dockTop = visibleDock.map({ $0.frame.minY }).min() else { return nil }
      let bottom = min(viewport.maxY, dockTop)
      guard viewport.width.isFinite, top.isFinite, bottom.isFinite,
        viewport.width > 0, bottom > top else { return nil }
      return CGRect(x: viewport.minX, y: top,
        width: viewport.width, height: bottom - top)
    }
    func referenceTargetIsFullyReachable() -> Bool {
      guard let safe = safeReferenceViewport(), firstCard.exists else { return false }
      let card = firstCard.frame
      let start = CGPoint(x: card.minX + card.width * 0.85, y: card.minY + card.height * 0.4)
      let end = CGPoint(x: card.midX, y: card.minY + card.height * 0.4)
      let swipeViewport = safe.insetBy(dx: 0, dy: 16)
      return card.width > 0 && card.height > 0 && safe.contains(card)
        && swipeViewport.contains(start) && swipeViewport.contains(end)
    }
    // Earlier captures remain in the shared feed; locate this exact original.
    snapshot("\(prefix)-target-before-scroll")
    var measuredTarget = false
    var recoveredCancelledScroll = false
    for _ in 0..<24 {
      if referenceTargetIsFullyReachable() { break }
      guard let safe = safeReferenceViewport() else { break }
      // Search with overlapping viewports, then align the exact card gently.
      let maxShift = safe.height * (firstCard.exists ? 0.2 : 0.6)
      var shift = maxShift
      if firstCard.exists {
        measuredTarget = true
        let card = firstCard.frame
        guard card.height.isFinite, card.minY.isFinite, card.maxY.isFinite,
          card.height > 0, card.height <= safe.height else { break }
        if card.minY < safe.minY { shift = card.minY - safe.minY - 8 }
        else if card.maxY > safe.maxY { shift = card.maxY - safe.maxY + 8 }
        else { break }
      } else if measuredTarget {
        // Once measured, disappearing is an alignment failure, not permission
        // to keep flinging past this exact original.
        break
      }
      // A tiny final correction can remain below UIKit's pan threshold.
      // Deliver a real scroll while retaining the same bounded safe path.
      let minimumDrag = min(32, safe.height * 0.2)
      shift = shift > 0 ? max(minimumDrag, shift) : min(-minimumDrag, shift)
      shift = min(maxShift, max(-maxShift, shift))
      let origin = app.coordinate(withNormalizedOffset: .zero)
      let start = origin.withOffset(CGVector(dx: safe.midX - app.frame.minX,
        dy: safe.midY - app.frame.minY + shift / 2))
      let end = origin.withOffset(CGVector(dx: safe.midX - app.frame.minX,
        dy: safe.midY - app.frame.minY - shift / 2))
      let eventCount = try currentRunEvents().count
      start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.4)
      // An interrupted setup scroll can present a record's context menu.
      // Close it once only when the host observed both the long press and
      // cancellation. The actual horizontal reference swipe is never retried.
      let close = app.buttons["record-focus-close"]
      if !recoveredCancelledScroll, close.exists {
        let events = try currentRunEvents().dropFirst(eventCount)
        if events.contains(where: { $0["event"] as? String == "card-long-press" }),
           events.last(where: { $0["event"] as? String == "touch" })?["phase"] as? Int == 4 {
          recoveredCancelledScroll = true
          tapAndWait(close, for: close, toAppear: false)
        }
      }
    }
    guard referenceTargetIsFullyReachable() else {
      snapshot("\(prefix)-target-unreachable")
      try? app.debugDescription.write(toFile: root + "/" + runName + "-" + prefix + "-target-unreachable.txt", atomically: true, encoding: .utf8)
      XCTFail("The original Reference card and both swipe points must be inside the visible List above capture controls")
      throw NSError(domain: "ReferenceInteractionAudit", code: 2)
    }
    snapshot("\(prefix)-target-visible")
  }

  func test29FullInsightStaysInNotes() async throws {
    launch(requireFirstFixture: false)
    try revealExactReferenceCard("insight")
    let before = try await referenceStatus()
    let count = try XCTUnwrap(before["runs"] as? Int)
    firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.4))
      .press(forDuration: 0.05, thenDragTo: firstCard.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.4)),
        withVelocity: .slow, thenHoldForDuration: 0.2)
    waitPage("Records", target: firstCard)
    var after = try await referenceStatus()
    let deadline = Date().addingTimeInterval(10)
    while after["runs"] as? Int == count && Date() < deadline {
      try await Task.sleep(for: .milliseconds(100))
      after = try await referenceStatus()
    }
    XCTAssertEqual(after["runs"] as? Int, count + 1)
    XCTAssertTrue(try referenceSelections().isEmpty)
    app.buttons["record-replies-" + firstID].tap()
    XCTAssertTrue(app.buttons["discussion-source"].waitForExistence(timeout: 6))
    try await assertNoReferenceDispatch(since: after)
  }

  func test29MainReferenceOncePreservesDraft() async throws {
    launch(requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    if app.buttons["Remove unsent reference"].exists { app.buttons["Remove unsent reference"].tap() }
    input.tap()
    let old = (input.value as? String).flatMap { ["Message Tormie", "Type or hold to talk"].contains($0) ? nil : $0 } ?? ""
    let draft = "SYNTHETIC GET-410 keep this typed question " + UUID().uuidString
    input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count) + draft)
    records(requireFirstFixture: false)
    try revealExactReferenceCard("full-reference")
    let before = try await referenceStatus()
    let initialSelections = try referenceSelections().count
    for attempt in 1...2 {
      referenceFirstNoteInMain()
      waitPage("Conversation", target: input)
      XCTAssertEqual(input.value as? String, draft, "Reference must preserve the typed draft")
      let selections = try referenceSelections()
      XCTAssertEqual(selections.count, initialSelections + attempt,
        "Each explicit Main reference must select exactly once")
      XCTAssertEqual(selections.last?["id"] as? String, firstID)
      let source = try XCTUnwrap(before["source"] as? [String: Any])
      XCTAssertEqual(selections.last?["version"] as? Int, source["version"] as? Int)
      try assertExactUnsentSource(before)
      let attach = app.buttons["chat-attach"]
      let send = app.buttons["message-send"]
      let composerReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
        input.exists && input.isHittable && (input.value as? String) == draft
          && [attach, send].allSatisfy { $0.exists && $0.isHittable }
          && send.isEnabled
      }, object: nil)
      await fulfillment(of: [composerReady], timeout: 8)
      XCTAssertEqual(input.value as? String, draft, "Closing Source must preserve the typed draft")
      for action in [attach, send] {
        XCTAssertTrue(action.exists)
        XCTAssertTrue(action.isHittable)
      }
      XCTAssertTrue(send.isEnabled, "The existing draft must remain ready to send without sending it")
      XCTAssertFalse(app.buttons["chat-voice"].exists, "Typed content keeps one Send primary")
      openChatAttachments()
      let voiceFallback = app.buttons["chat-voice-fallback"]
      XCTAssertTrue(voiceFallback.isHittable, "Typed drafts retain voice through +")
      tapAndWait(app.navigationBars["Add to message"].buttons["Done"], for: voiceFallback, toAppear: false)
      XCTAssertEqual(input.value as? String, draft)

      try await assertNoReferenceDispatch(since: before)
      snapshot("reference-full-once-\(attempt)")
      if attempt == 1 {
        records(requireFirstFixture: false)
        try revealExactReferenceCard("full-reference-return")
      }
    }
    reopenSavedComposerDraft(input, text: draft)
    let expected = try XCTUnwrap(before["source"] as? [String: Any])
    let version = try XCTUnwrap(expected["version"] as? Int)
    XCTAssertTrue(app.buttons["Open unsent reference, version \(version)"].waitForExistence(timeout: 5))
    try await assertNoReferenceDispatch(since: before)
    replaceChatDraft(input, with: "")
    XCTAssertTrue(app.buttons["Remove unsent reference"].exists)
    app.buttons["message-send"].tap()
    let working = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Tormie is replying")).firstMatch
    XCTAssertTrue(working.waitForExistence(timeout: 8), "The accepted source-only message must show a working symbol")
    XCTAssertFalse(app.staticTexts["Wait for the current reply before sending another message."].exists)
    snapshot("card-only-reply-working")
    let reply = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "SYNTHETIC reply to your card.")).firstMatch
    XCTAssertTrue(reply.waitForExistence(timeout: 12), "The selected card alone must trigger a visible reply")
    let sent = try await syntheticSavedMessages()
    let userMessage = try XCTUnwrap(sent.last(where: { $0["role"] as? String == "user" }))
    let sources = try XCTUnwrap(userMessage["sources"] as? [[String: Any]])
    XCTAssertEqual(userMessage["text"] as? String, "")
    XCTAssertTrue(sources.contains { $0["record_id"] as? String == firstID && $0["version"] as? Int == expected["version"] as? Int })
    snapshot("card-only-reply-received")
    let link = app.links["Cited card"]
    let citationVisible = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: link)
    await fulfillment(of: [citationVisible], timeout: 10)
    link.tap()
    let sourceSheet = app.navigationBars["Source"]
    XCTAssertTrue(sourceSheet.waitForExistence(timeout: 6))
    XCTAssertTrue(app.staticTexts["Original text · Version \(version)"].exists)
    snapshot("card-only-exact-source")
    closeChatSource(sourceSheet)
    records(requireFirstFixture: false)
    try revealExactReferenceCard("reading-reply")
    let replyBadge = app.buttons["record-replies-" + firstID]
    XCTAssertTrue(replyBadge.waitForExistence(timeout: 10))
    replyBadge.tap()
    tapAndWait(app.buttons["discussion-replies"], for: app.navigationBars["Replies"])
    XCTAssertTrue(app.navigationBars["Replies"].waitForExistence(timeout: 6))
    XCTAssertTrue(reply.waitForExistence(timeout: 8))
    snapshot("read-reply-from-original-card")
  }

  func syntheticSavedMessages() async throws -> [[String: Any]] {
    let auth = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))) as! [String: Any]
    var request = URLRequest(url: URL(string: (config["origin"] as! String) + "/api/v1/messages")!)
    request.setValue("Bearer " + (auth["access_token"] as! String), forHTTPHeaderField: "Authorization")
    request.setValue((auth["user"] as! [String: Any])["id"] as? String, forHTTPHeaderField: "X-Tormie-User-ID")
    let (data, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    let body = try JSONSerialization.jsonObject(with: data) as? [String: Any]
    return try XCTUnwrap(body?["messages"] as? [[String: Any]])
  }

  func testProduct22CitationsReturnToSameReadingPosition() throws {
    control("product22-citations", [:])
    launch(requireFirstFixture: false)
    conversation()
    XCTAssertTrue(app.staticTexts["SYNTHETIC quick reply."].waitForExistence(timeout: 10))
    snapshot("product22-compact-reply")
    let anchor = app.links["Citation 1"]
    let second = app.links["Citation 2"]
    XCTAssertFalse(anchor.isHittable, "The earlier answer must start outside the latest viewport")
    for _ in 0..<8 {
      if anchor.isHittable && second.isHittable && (125...610).contains(anchor.frame.midY) { break }
      drag(from: CGVector(dx: 0.5, dy: 0.35), to: CGVector(dx: 0.5, dy: 0.57), duration: 0.25, velocity: 225)
    }
    XCTAssertTrue(anchor.isHittable && second.isHittable, "Both links must be visible inside the earlier answer")
    let measurements = try currentRunEvents().filter { $0["event"] as? String == "assistant-bubble-width" }
    let shortWidth = try XCTUnwrap(measurements.last { $0["sample"] as? String == "short" }?["width"] as? Double)
    let readingWidth = try XCTUnwrap(measurements.last { $0["sample"] as? String == "reading" }?["width"] as? Double)
    XCTAssertGreaterThan(shortWidth, 0)
    XCTAssertLessThan(shortWidth, readingWidth * 0.78, "The short reply uses a meaningfully narrower surface")
    let before = anchor.frame.minY
    for (index, label) in ["First", "Second"].enumerated() {
      app.links["Citation \(index+1)"].tap()
      let sheet = app.navigationBars["Source"]
      XCTAssertTrue(sheet.waitForExistence(timeout: 6))
      XCTAssertTrue(app.staticTexts["Original text · Version 1"].exists)
      XCTAssertTrue(app.staticTexts["SYNTHETIC citation original \(label)."].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Current original · version 2"].exists)
      XCTAssertFalse(app.staticTexts["SYNTHETIC replacement \(label)."].exists)
      snapshot("product22-exact-citation-\(index+1)")
      closeChatSource(sheet)
      let restored = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: anchor)
      XCTAssertEqual(XCTWaiter.wait(for: [restored], timeout: 6), .completed)
      XCTAssertEqual(anchor.frame.minY, before, accuracy: 4)
    }
    snapshot("product22-restored-reading-position")
  }

  func testProduct23MainReferenceUsesGrantedTodayAndSpaceContext() async throws {
    let todayStart = Calendar.current.startOfDay(for: Date())
    control("product23-reference", ["today_start_ms": Int64(todayStart.timeIntervalSince1970 * 1_000)])
    launch(requireFirstFixture: false)
    conversation()
    let prompt = "Compare this note with notes from today using my saved guidance."
    let input = app.textViews["message-draft"]
    let priorQuote = app.buttons["chat-remove-quote"]
    if priorQuote.exists { tapAndWait(priorQuote, for: priorQuote, toAppear: false) }
    XCTAssertFalse(app.buttons["Remove unsent reference"].exists)
    replaceChatDraft(input, with: prompt)
    records(requireFirstFixture: false)
    try revealExactReferenceCard("product23-reference")
    let before = try await referenceStatus()
    referenceFirstNoteInMain()
    waitPage("Conversation", target: input)
    XCTAssertEqual(input.value as? String, prompt)
    try assertExactUnsentSource(before)
    try await assertNoReferenceDispatch(since: before)
    let includeToday = app.switches["chat-reference-today"]
    XCTAssertTrue(includeToday.waitForExistence(timeout: 5))
    XCTAssertEqual(includeToday.value as? String, "0")
    includeToday.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "1"), object: includeToday)
    XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 5), .completed)
    try await assertNoReferenceDispatch(since: before)
    snapshot("product23-exact-reference-unsent")
    let send = app.buttons["message-send"]
    XCTAssertTrue(send.isHittable && send.isEnabled)
    send.tap()
    let reply = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@",
      "Synthetic mobile insight grounded in the selected note and both authorized same-day originals.")).firstMatch
    let citation = app.links["Source 2"]
    if !citation.waitForExistence(timeout: 15) {
      for _ in 0..<3 where !citation.exists {
        drag(from: CGVector(dx: 0.5, dy: 0.74), to: CGVector(dx: 0.5, dy: 0.37), duration: 0.2, velocity: 350)
      }
    }
    if !citation.exists { snapshot("product23-missing-chat-citation") }
    XCTAssertTrue(citation.exists)
    XCTAssertTrue(reply.exists)
    let endpoint = URL(string: try XCTUnwrap(config["origin"] as? String) + "/qa/product23-status")!
    let (data, response) = try await URLSession.shared.data(from: endpoint)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    let evidence = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(evidence["exactAnchor"] as? Bool, true)
    XCTAssertEqual(evidence["spaceSeen"] as? Bool, true)
    XCTAssertEqual(evidence["hiddenSeen"] as? Bool, false)
    let day = try XCTUnwrap(evidence["day"] as? [String: String])
    let bounds = try XCTUnwrap(evidence["bounds"] as? [String: String])
    XCTAssertEqual(day["timezone"], TimeZone.current.identifier)
    XCTAssertEqual(bounds["timezone"], day["timezone"])
    XCTAssertEqual(bounds["field"], "captured_at")
    let wanted = try XCTUnwrap(evidence["expected"] as? [[String: Any]])
    let got = try XCTUnwrap(evidence["inspected"] as? [[String: Any]])
    XCTAssertEqual(got.count, 2)
    for item in got {
      XCTAssertEqual(item["version"] as? Int, 1)
      XCTAssertTrue(wanted.contains { ($0["id"] as? String) == (item["id"] as? String) && ($0["text"] as? String) == (item["text"] as? String) })
    }
    let run = try XCTUnwrap(evidence["run"] as? [String: Any])
    XCTAssertEqual(run["status"] as? String, "complete")
    XCTAssertEqual(run["spaceVersion"] as? Int, evidence["spaceVersion"] as? Int)
    let grounding = try XCTUnwrap(run["grounding"] as? [String: Any])
    XCTAssertEqual(grounding["state"] as? String, "verified_sources")
    snapshot("product23-grounded-insight")
  }

  func testProduct24ReviewsEditsAndSavesOneNote() async throws {
    launch(requireFirstFixture: false)
    let input = app.descendants(matching: .any)["message-draft"].firstMatch
    tapAndWait(app.buttons["workspace-page-chat"], for: input)
    let card = app.buttons["chat-note-review"].firstMatch
    let editor = app.textViews["chat-note-review-text"]
    let endpoint = URL(string: try XCTUnwrap(config["origin"] as? String) + "/qa/product24-status")!
    func savedNotes() async throws -> [[String: Any]] {
      let (data, response) = try await URLSession.shared.data(from: endpoint)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
      let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
      return try XCTUnwrap(body["records"] as? [[String: Any]])
    }
    func submit(_ suffix: String) {
      replaceChatDraft(input, with: "Create a synthetic note for native review " + suffix)
      app.buttons["message-send"].tap()
      XCTAssertTrue(card.waitForExistence(timeout: 15))
      XCTAssertFalse(editor.exists)
      XCTAssertEqual(card.value as? String, "Synthetic native proposal.")
    }
    submit("and wait for me to cancel.")
    var notes = try await savedNotes()
    XCTAssertTrue(notes.isEmpty)
    app.buttons["chat-note-actions"].firstMatch.tap()
    app.buttons["chat-note-cancel"].firstMatch.tap()
    XCTAssertTrue(app.staticTexts["Note cancelled"].waitForExistence(timeout: 10))
    notes = try await savedNotes()
    XCTAssertTrue(notes.isEmpty)
    XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
    tapAndWait(input, for: app.keyboards.firstMatch)
    submit("and wait for me to edit it.")
    XCTAssertFalse(app.staticTexts["Waiting for permission"].exists)
    snapshot("product24-draft-card")
    card.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertEqual(editor.value as? String, "Synthetic native proposal.")
    replaceChatDraft(editor, with: "Synthetic native edited note.")
    snapshot("product24-editable-note-card")
    app.buttons["chat-note-back"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
    notes = try await savedNotes()
    XCTAssertTrue(notes.isEmpty)
    card.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertEqual(editor.value as? String, "Synthetic native edited note.")
    app.buttons["chat-note-save"].tap()
    let open = app.buttons["chat-note-open"].firstMatch
    XCTAssertTrue(open.waitForExistence(timeout: 10))
    notes = try await savedNotes()
    XCTAssertEqual(notes.count, 1)
    XCTAssertEqual(notes.first?["text"] as? String, "Synthetic native edited note.")
    XCTAssertEqual(notes.first?["version"] as? Int, 1)
    open.tap()
    XCTAssertTrue(app.navigationBars["Source"].waitForExistence(timeout: 6))
    XCTAssertTrue(app.staticTexts["Synthetic native edited note."].waitForExistence(timeout: 8))
    snapshot("product24-edited-original")
  }

  func visibleMenuAction(_ title: String) -> XCUIElement? {
    for item in [app.menuItems[title].firstMatch, app.buttons[title].firstMatch] where item.exists {
      let frame = item.frame
      if !frame.isInfinite, !frame.intersection(app.frame).isEmpty, item.isHittable { return item }
    }
    return nil
  }

  func composerDraftValue(_ input: XCUIElement) -> String? {
    guard input.exists else { return nil }
    let value = input.value as? String
    if input.elementType == .textView { return value }
    if let value, !value.isEmpty, value != input.placeholderValue, value != input.label,
      value != "Type or hold to talk" { return value }
    // XCTest can substitute the placeholder for an empty value. Consult the
    // native text witness so a literal draft matching the prompt survives.
    let probe = app.staticTexts["chat-input-state"]
    guard probe.exists else { return nil }
    switch probe.value as? String {
    case "empty": return ""
    case "nonempty": return value.flatMap { $0.isEmpty ? nil : $0 }
    default: return nil
    }
  }

  func waitForTerminalCaret(_ draft: String, timeout: TimeInterval) -> Bool {
    let caret = "marked=false;focused=true;exact=true;selection=\(draft.utf16.count):0"
    let atEnd = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", caret),
      object: app.staticTexts["chat-input-state"])
    return XCTWaiter.wait(for: [atEnd], timeout: timeout) == .completed
  }

  func clearSingleComposerCharacter(_ input: XCUIElement, draft: String) {
    input.tap()
    input.press(forDuration: 1.0)
    let menu = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      self.visibleMenuAction("Select All") != nil || self.visibleMenuAction("Cut") != nil
    }, object: nil)
    guard XCTWaiter.wait(for: [menu], timeout: 5) == .completed else {
      XCTFail("The native edit menu must open for the single-character draft"); return
    }
    if let selectAll = visibleMenuAction("Select All") { selectAll.tap() }
    let fullRange = "marked=false;focused=true;exact=true;selection=0:\(draft.utf16.count)"
    let selected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", fullRange),
      object: app.staticTexts["chat-input-state"])
    guard XCTWaiter.wait(for: [selected], timeout: 5) == .completed,
      let current = composerDraftValue(input), Data(current.utf8) == Data(draft.utf8),
      let cut = visibleMenuAction("Cut") else {
      snapshot("single-character-selection-unavailable")
      XCTFail("Cut must target the complete original character"); return
    }
    cut.tap()
    let empty = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      self.composerDraftValue(input) == ""
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [empty], timeout: 5), .completed)
  }

  func replaceChatDraft(_ input: XCUIElement, with text: String, exerciseWordSelection: Bool = false) {
    func body() -> String? {
      composerDraftValue(input)
    }
    func evidence(_ reason: String) {
      let label = "draft-selection-" + reason + "-" + UUID().uuidString
      snapshot(label)
      try? app.debugDescription.write(toFile: root + "/" + phase + "-" + label + ".txt",
        atomically: true, encoding: .utf8)
    }
    func fail(_ reason: String) {
      evidence("failed")
      XCTFail("Native draft replacement stopped: " + reason)
    }
    // Each native action has its own bounded accessibility transition.
    // An already visible menu stays usable while other element queries settle.
    func waitFor(timeout: TimeInterval = 8, _ condition: @escaping () -> Bool) -> Bool {
      if condition() { return true }
      let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in condition() }, object: nil)
      return XCTWaiter.wait(for: [ready], timeout: timeout) == .completed
    }
    func editableMenu() -> Bool {
      self.visibleMenuAction("Cut") != nil && self.visibleMenuAction("Copy") != nil
    }

    guard input.exists && input.isHittable else { fail("The draft field is unavailable"); return }
    let isComposer = input.identifier == "message-draft"
    let nativeInput = app.staticTexts["chat-input-state"]
    if !isComposer || !nativeInput.exists
      || !nativeInput.label.hasPrefix("marked=false;focused=true;exact=true;") {
      input.tap()
    }
    var originalDraft: String?
    guard waitFor({ originalDraft = body(); return originalDraft != nil }),
      let original = originalDraft else { fail("The original draft cannot be read"); return }
    let originalBytes = Data(original.utf8)
    func unchanged() -> Bool { body().map { Data($0.utf8) } == originalBytes }

    if !original.isEmpty {
      input.press(forDuration: 1.0)
      if exerciseWordSelection {
        guard waitFor({ self.visibleMenuAction("Select") != nil || editableMenu() }) else { fail("The native word-selection menu did not appear"); return }
        guard unchanged() else { fail("Word-selection setup changed the original draft bytes"); return }
        if let select = visibleMenuAction("Select") { select.tap() }
        guard waitFor(editableMenu) else {
          fail("Native Cut and Copy did not appear after selecting a word"); return
        }
        guard unchanged() else { fail("Native word selection changed the original draft bytes"); return }
        // Optional QA metadata is read-only; the native menu remains the authority.
        let probe = app.staticTexts["chat-input-state"]
        if probe.exists {
          guard waitFor({
            guard probe.exists else { return false }
            let selection = probe.label.components(separatedBy: ";")
              .first { $0.hasPrefix("selection=") }?
              .dropFirst("selection=".count).split(separator: ":").compactMap { Int($0) } ?? []
            return selection.count == 2 && selection[0] >= 0 && selection[1] > 0
              && selection[0] <= original.utf16.count
              && selection[1] <= original.utf16.count - selection[0]
              && selection[1] < original.utf16.count
          }) else {
            fail("The native word selection did not expose a partial range"); return
          }
        }
        snapshot("draft-word-witness-" + UUID().uuidString)
        guard unchanged() else { fail("The word-selection witness changed the original draft bytes"); return }
      }

      func hasSelectAll() -> Bool { visibleMenuAction("Select All") != nil }
      guard waitFor({ hasSelectAll() || editableMenu() }) else {
        fail("No editable native selection menu appeared"); return
      }
      if !hasSelectAll() {
        guard unchanged() else { fail("The draft bytes changed before caret recovery"); return }
        guard editableMenu() else { fail("Caret recovery requires native Cut and Copy"); return }
        // Collapse the partial selection at one physical window point, then
        // reopen at that same point. Never retarget after keyboard reflow.
        let window = app.windows.firstMatch
        guard window.exists else { fail("The current window is unavailable"); return }
        let field = input.frame
        let windowFrame = window.frame
        guard !field.isEmpty, !field.isNull, !field.isInfinite, field.width > 16 else {
          fail("The draft frame is unavailable"); return
        }
        let point = CGPoint(x: field.maxX - 2, y: field.maxY - 2)
        guard field.contains(point), windowFrame.contains(point) else {
          fail("The caret point is outside the draft field or window"); return
        }
        let caret = window.coordinate(withNormalizedOffset: .zero)
          .withOffset(CGVector(dx: point.x - windowFrame.minX, dy: point.y - windowFrame.minY))
        caret.tap()
        guard unchanged() else { fail("The draft bytes changed during caret recovery"); return }
        guard input.isHittable, input.frame.contains(point) else {
          fail("The field moved during caret recovery"); return
        }
        caret.press(forDuration: 1.0)
        guard waitFor(hasSelectAll) else {
          fail("Native Select All was unavailable after caret recovery"); return
        }
      }
      guard unchanged() else { fail("The draft bytes changed before Select All"); return }
      guard let selectAll = visibleMenuAction("Select All") else { fail("Native Select All was unavailable before its tap"); return }
      selectAll.tap()
      if isComposer {
        let fullSelection = "marked=false;focused=true;exact=true;selection=0:\(original.utf16.count)"
        guard waitFor(timeout: 6, {
          nativeInput.exists && nativeInput.label == fullSelection
        }) else {
          fail("Native Select All did not select the entire original draft"); return
        }
      }
      guard unchanged() else { fail("Selecting all changed the original draft bytes"); return }
      input.typeText(text.isEmpty ? XCUIKeyboardKey.delete.rawValue : text)
    } else if !text.isEmpty { input.typeText(text) }

    let expectedBytes = Data(text.utf8)
    var replaced: String?
    guard waitFor(timeout: 6, {
      replaced = body()
      return replaced.map { Data($0.utf8) } == expectedBytes
    }), let replaced else {
      fail("Native replacement did not establish the exact intended body and UTF-8 bytes"); return
    }
    XCTAssertEqual(replaced, text, "Native replacement must establish the exact intended draft")
    XCTAssertEqual(Data(replaced.utf8), expectedBytes, "Native replacement must preserve exact UTF-8 bytes")
  }

  func test30ChatTimeThenFullReplyPreservesDraft() async throws {
    let sentinel = "SYNTHETIC GET-411 short saved message " + UUID().uuidString
    control("message", ["text": sentinel])
    let messages = try await syntheticSavedMessages()
    let saved = try XCTUnwrap(messages.first { ($0["text"] as? String)?.contains(sentinel) == true })
    let id = try XCTUnwrap(saved["id"] as? String)
    launch(requireFirstFixture: false); conversation()
    let target = app.descendants(matching: .any).matching(identifier: "chat-message-" + id).firstMatch
    let input = app.textViews["message-draft"]
    if app.buttons["chat-remove-quote"].exists { app.buttons["chat-remove-quote"].tap() }
    let draft = "SYNTHETIC draft retained"
    let old = try XCTUnwrap(composerDraftValue(input))
    replaceChatDraft(input, with: draft)
    showReplyActions(target)
    let before = try await referenceStatus()
    let selectedBefore = try currentRunEvents().filter { $0["event"] as? String == "chat-reply-selected" }.count
    let start = target.coordinate(withNormalizedOffset: CGVector(dx: 0.82, dy: 0.5))
    start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: -56, dy: 0)),
      withVelocity: .slow, thenHoldForDuration: 1.2)
    XCTAssertFalse(app.buttons["chat-remove-quote"].exists, "A time-only drag cannot prepare a quote")
    XCTAssertEqual(input.value as? String, draft)
    snapshot("chat-short-time-released")
    for attempt in 1...2 {
      showReplyActions(target)
      let fullStart = target.coordinate(withNormalizedOffset: CGVector(dx: 0.82, dy: 0.5))
      fullStart.press(forDuration: 0.05, thenDragTo: fullStart.withOffset(CGVector(dx: -160, dy: 0)),
        withVelocity: .slow, thenHoldForDuration: 1.2)
      XCTAssertTrue(app.buttons["chat-remove-quote"].waitForExistence(timeout: 5))
      XCTAssertEqual(input.value as? String, draft, "Full Reply must retain the typed body")
      let events = try currentRunEvents().filter { $0["event"] as? String == "chat-reply-selected" }
      XCTAssertEqual(events.count, selectedBefore + attempt, "Each independent full gesture selects exactly once")
      XCTAssertEqual(events.last?["id"] as? String, id)
      XCTAssertTrue(app.keyboards.firstMatch.exists, "An intentional Reply refocuses its composer")
      try await assertNoReferenceDispatch(since: before)
      snapshot("chat-full-reply-\(attempt)")
    }
    app.buttons["chat-remove-quote"].tap()
    showReplyActions(target); target.press(forDuration: 0.65)
    XCTAssertTrue(app.buttons["Reply"].waitForExistence(timeout: 4))
    app.buttons["Reply"].tap()
    XCTAssertTrue(app.buttons["chat-remove-quote"].waitForExistence(timeout: 4))
    try await assertNoReferenceDispatch(since: before)
    app.buttons["chat-remove-quote"].tap()
    try assertComposerBytes(input, draft)
    // XCTest can deliver only part of a batch. Bound each caret check and require
    // every batch to shorten the verified draft so slow simulator IPC cannot
    // exhaust the allowance for the final empty caret check.
    var remaining = draft
    while !remaining.isEmpty {
      guard waitForTerminalCaret(remaining, timeout: 5) else { XCTFail("Cleanup requires the exact draft and terminal caret"); return }
      let keyCount = min(8, remaining.count)
      input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: keyCount))
      let next = try XCTUnwrap(composerDraftValue(input))
      let removed = remaining.count - next.count
      guard (1...keyCount).contains(removed), remaining.utf8.starts(with: next.utf8) else {
        XCTFail("Cleanup must remove a nonempty suffix of the exact draft bytes")
        return
      }
      remaining = next
    }
    guard waitForTerminalCaret(remaining, timeout: 5) else { XCTFail("Cleanup must clear the draft at the terminal caret"); return }
    if !old.isEmpty { input.typeText(old) }
    let restored = try XCTUnwrap(composerDraftValue(input))
    XCTAssertEqual(Data(restored.utf8), Data(old.utf8), "Cleanup must restore the original draft bytes")
  }

  func test31LongChatReplyWithLargeTextAndReducedMotion() async throws {
    let sentinel = "SYNTHETIC GET-411 long saved message " + UUID().uuidString
    control("message", ["text": sentinel + "\n\n" + String(repeating: "A long synthetic paragraph keeps its original words. 中文 🌿\n\n", count: 70)])
    let messages = try await syntheticSavedMessages()
    let saved = try XCTUnwrap(messages.first { ($0["text"] as? String)?.contains(sentinel) == true })
    let id = try XCTUnwrap(saved["id"] as? String)
    launch(reduced: true, accessibility: true, requireFirstFixture: false); conversation()
    if app.buttons["chat-remove-quote"].exists { app.buttons["chat-remove-quote"].tap() }
    let before = try await referenceStatus()
    let message = app.descendants(matching: .any)["chat-message-" + id].firstMatch
    let menu = app.buttons["workspace-menu"].firstMatch
    let input = app.textViews["message-draft"]
    func swipeLongMessage(by distance: CGFloat) {
      let window = app.frame
      let top = max(window.minY, menu.frame.maxY) + 12
      let bottom = min(window.maxY, input.frame.minY) - 12
      XCTAssertGreaterThan(bottom, top + 40, "The conversation must expose a swipeable viewport")
      let viewport = CGRect(x: window.minX, y: top, width: window.width, height: bottom - top)
      let origin = app.coordinate(withNormalizedOffset: .zero)
      func coordinate(x: CGFloat, y: CGFloat) -> XCUICoordinate {
        origin.withOffset(CGVector(dx: x - window.minX, dy: y - window.minY))
      }
      for _ in 0..<8 {
        if message.exists {
          let visible = message.frame.intersection(viewport).insetBy(dx: 12, dy: 8)
          if !visible.isNull, visible.height >= 30, visible.width > distance {
            let start = coordinate(x: visible.maxX, y: visible.midY)
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: -distance, dy: 0)),
              withVelocity: .slow, thenHoldForDuration: 1.2)
            return
          }
        }
        let latest = app.buttons["chat-latest"]
        if latest.isHittable { latest.tap() }
        else {
          coordinate(x: viewport.midX, y: viewport.maxY - 12)
            .press(forDuration: 0.05, thenDragTo: coordinate(x: viewport.midX, y: viewport.minY + 12),
              withVelocity: .slow, thenHoldForDuration: 0.2)
        }
      }
      snapshot("chat-long-message-unreachable")
      XCTFail("The saved long message must expose a visible interior for the swipe")
    }
    let eventCount = try currentRunEvents().count
    swipeLongMessage(by: 56)
    let partial = try currentRunEvents().dropFirst(eventCount).filter { $0["event"] as? String == "chat-swipe" }
    XCTAssertTrue(partial.contains { ($0["travel"] as? Double ?? 0) > 0 }, "The short drag must reach the message recognizer")
    XCTAssertFalse(partial.contains { $0["armed"] as? Bool == true }, "A short drag must not arm Reply")
    XCTAssertFalse(app.buttons["chat-remove-quote"].exists)
    swipeLongMessage(by: 160)
    XCTAssertTrue(app.buttons["chat-remove-quote"].waitForExistence(timeout: 5))
    let events = try currentRunEvents().filter { $0["event"] as? String == "chat-reply-selected" }
    XCTAssertEqual(events.count, 1)
    XCTAssertEqual(events.last?["id"] as? String, id)
    try await assertNoReferenceDispatch(since: before)
    snapshot("chat-long-large-reduced-reply")
    let quote = app.buttons["chat-remove-quote"]
    tapAndWait(quote, for: quote, toAppear: false)
  }

  private func typeDraft(_ text: String, into input: XCUIElement) {
    for (index, line) in text.components(separatedBy: "\n").enumerated() {
      // iOS Simulator dispatches Shift + LF as the hardware Return press.
      // XCUIKeyboardKey.return and CR can silently drop it between typeText calls.
      if index > 0 {
        // The Simulator can drop Shift on its first hardware event after
        // software typing. At the end of this draft Shift-Right is inert.
        // Establish the hardware path before testing the actual Return.
        if index == 1 { input.typeKey(.rightArrow, modifierFlags: .shift) }
        input.typeKey(XCUIKeyboardKey(rawValue: "\n"), modifierFlags: .shift)
      }
      if !line.isEmpty { input.typeText(line) }
    }
  }

  func clearComposer(_ input: XCUIElement, exerciseWordSelection: Bool = false) {
    if app.buttons["chat-remove-quote"].exists { app.buttons["chat-remove-quote"].tap() }
    if app.buttons["Remove unsent reference"].exists { app.buttons["Remove unsent reference"].tap() }
    if !exerciseWordSelection, let draft = composerDraftValue(input), draft.count == 1 {
      clearSingleComposerCharacter(input, draft: draft)
      return
    }
    replaceChatDraft(input, with: "", exerciseWordSelection: exerciseWordSelection)
  }

  func reopenSavedComposerDraft(_ input: XCUIElement, text: String,
    dark: Bool = false, composerVoice: Bool = false) {
    app.terminate()
    launch(dark: dark, composerVoice: composerVoice, requireFirstFixture: false)
    conversation()
    let expected = Data(text.utf8)
    let restored = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      self.composerDraftValue(input).map { Data($0.utf8) } == expected
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [restored], timeout: 8), .completed,
      "Reopening Chat must restore the exact draft bytes before cleanup")
  }

  func openEmojiPalette() throws {
    let button = app.buttons["chat-emoji"]
    XCTAssertTrue(button.isEnabled && button.isHittable)
    XCTAssertGreaterThanOrEqual(button.frame.width, 44)
    XCTAssertGreaterThanOrEqual(button.frame.height, 44)
    button.tap()
    guard app.buttons["chat-emoji-choice-0"].waitForExistence(timeout: 5) else {
      snapshot("emoji-presentation-rejected-" + runName)
      try? app.debugDescription.write(toFile: root + "/" + runName + "-emoji-presentation-hierarchy.txt", atomically: true, encoding: .utf8)
      let state = app.staticTexts["chat-input-state"]
      XCTFail("Emoji palette did not appear. Native field: " + (state.exists ? state.label : "missing QA state"))
      throw NSError(domain: "EmojiInteractionAudit", code: 1)
    }
    XCTAssertTrue(app.scrollViews["chat-emoji-palette"].isHittable)
    XCTAssertTrue(app.buttons["chat-emoji-done"].isHittable)
  }
  func chooseEmoji(_ index: Int) {
    let palette = app.scrollViews["chat-emoji-palette"]
    XCTAssertTrue(palette.waitForExistence(timeout: 5) && palette.isHittable)
    let choice = app.buttons["chat-emoji-choice-\(index)"]
    for _ in 0..<5 {
      if choice.isHittable { break }
      palette.swipeUp(velocity: .slow)
    }
    XCTAssertTrue(choice.isHittable)
    choice.tap()
  }
  func assertSavedUserReaction(_ id: String, _ emoji: String?) async throws {
    let messages = try await syntheticSavedMessages()
    let target = try XCTUnwrap(messages.first { $0["id"] as? String == id })
    let reactions = (target["reactions"] as? [[String: Any]] ?? []).filter { $0["actor"] as? String == "user" }
    XCTAssertEqual(reactions.count, emoji == nil ? 0 : 1, "Reaction belongs to the exact selected original message")
    if let emoji { XCTAssertEqual(reactions.first?["emoji"] as? String, emoji) }
  }
  func assertComposerBytes(_ input: XCUIElement, _ expected: String) throws {
    let actual = try XCTUnwrap(input.value as? String)
    XCTAssertEqual(Array(actual.utf8), Array(expected.utf8), "Native editing must retain exact original Unicode bytes")
  }

  func test37EmojiInsertionSelectionDeletionAndExplicitSend() async throws {
    launch(composerVoice: true, requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    clearComposer(input)
    records(requireFirstFixture: false)
    waitPage("Records", target: app.descendants(matching: .any)["workspace-records"].firstMatch)
    conversation(); waitPage("Conversation", target: input)
    let keyboardHidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.keyboards.firstMatch)
    XCTAssertEqual(XCTWaiter.wait(for: [keyboardHidden], timeout: 5), .completed,
      "Emoji-first input must work without first typing a character")
    let before = try await referenceStatus()
    try openEmojiPalette(); chooseEmoji(1); app.buttons["chat-emoji-done"].tap()
    let firstEmoji = "👍🏽"
    try assertComposerBytes(input, firstEmoji)
    try await assertNoReferenceDispatch(since: before)
    clearSingleComposerCharacter(input, draft: firstEmoji)
    let prefix = "中文 e\u{301} EN "
    input.typeText(prefix)
    try openEmojiPalette()
    for index in [1, 0, 10, 11, 12] {
      chooseEmoji(index)
      XCTAssertTrue(app.buttons["chat-emoji-done"].isHittable, "Repeated insertion keeps the palette open")
    }
    try await assertNoReferenceDispatch(since: before)
    snapshot("emoji-repeated-complex-originals")
    app.buttons["chat-emoji-done"].tap()
    var remaining = prefix + "👍🏽❤️👨‍👩‍👧‍👦🇨🇳1️⃣"
    try assertComposerBytes(input, remaining)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 4))
    for _ in 0..<5 {
      remaining.removeLast()
      input.typeText(XCUIKeyboardKey.delete.rawValue)
      let expectedBytes = Data(remaining.utf8)
      let deleted = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
        self.composerDraftValue(input).map { Data($0.utf8) } == expectedBytes
      }, object: nil)
      XCTAssertEqual(XCTWaiter.wait(for: [deleted], timeout: 5), .completed,
        "Each keyboard Delete must remove exactly one complete trailing character")
      try assertComposerBytes(input, remaining)
    }
    try assertComposerBytes(input, prefix)

    // Use the native edit menu, not an unverified hardware shortcut, to establish
    // a real selected range before opening the palette.
    input.press(forDuration: 1)
    let item = app.menuItems["Select All"].firstMatch
    let button = app.buttons["Select All"].firstMatch
    let selection = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in item.isHittable || button.isHittable }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [selection], timeout: 5), .completed)
    if item.isHittable { item.tap() } else if button.isHittable { button.tap() }
    else { XCTFail("The native Select All action disappeared before delivery"); return }
    let nativeSelection = app.staticTexts["chat-input-state"]
    let selectedRange = "marked=false;focused=true;exact=true;selection=0:\(prefix.utf16.count)"
    let selectedNativeInput = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", selectedRange), object: nativeSelection)
    XCTAssertEqual(XCTWaiter.wait(for: [selectedNativeInput], timeout: 5), .completed,
      "The real owned field must expose the exact selected UTF-16 range before Emoji presentation")
    try openEmojiPalette()
    app.buttons["chat-emoji-choice-1"].tap()
    app.buttons["chat-emoji-done"].tap()
    try assertComposerBytes(input, "👍🏽")
    XCTAssertTrue(app.buttons["message-send"].isEnabled)
    try await assertNoReferenceDispatch(since: before)
    snapshot("emoji-selected-replacement-unsent")

    let oldIDs = Set(try await syntheticSavedMessages().compactMap { $0["id"] as? String })
    app.buttons["message-send"].tap()
    var saved = try await syntheticSavedMessages()
    for _ in 0..<60 {
      if saved.contains(where: { !oldIDs.contains($0["id"] as? String ?? "") && $0["role"] as? String == "user" }) { break }
      try await Task.sleep(for: .milliseconds(100)); saved = try await syntheticSavedMessages()
    }
    let sent = saved.filter { !oldIDs.contains($0["id"] as? String ?? "") && $0["role"] as? String == "user" }
    XCTAssertEqual(sent.count, 1, "Only explicit Send creates one original Emoji message")
    XCTAssertEqual(Array(try XCTUnwrap(sent.first?["text"] as? String).utf8), Array("👍🏽".utf8))
    // Settle this explicit synthetic turn before a later no-dispatch case takes
    // its baseline. This provider is the harness's loopback fixture only.
    for _ in 0..<80 {
      if saved.contains(where: { !oldIDs.contains($0["id"] as? String ?? "") && $0["role"] as? String == "assistant" }) { break }
      try await Task.sleep(for: .milliseconds(200)); saved = try await syntheticSavedMessages()
    }
    XCTAssertEqual(saved.filter { !oldIDs.contains($0["id"] as? String ?? "") && $0["role"] as? String == "assistant" }.count, 1)
    XCTAssertEqual(saved.filter { !oldIDs.contains($0["id"] as? String ?? "") && $0["role"] as? String == "user" }.count, 1)
    snapshot("emoji-original-message-sent")
  }

  func test38EmojiPreservesReplyReferenceAndPagedDraft() async throws {
    let sentinel = "SYNTHETIC GET-413 quoted original " + UUID().uuidString
    control("message", ["text": sentinel])
    let messages = try await syntheticSavedMessages()
    let saved = try XCTUnwrap(messages.first { ($0["text"] as? String)?.contains(sentinel) == true })
    let id = try XCTUnwrap(saved["id"] as? String)
    launch(requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    // Exercise partial selection during cleanup of this case's own multiword draft.
    clearComposer(input)
    let text = "SYNTHETIC GET-413 中文 e\u{301} keep this body "
    input.typeText(text)
    let before = try await referenceStatus()
    let recordList = app.descendants(matching: .any)["workspace-records"].firstMatch
    records(requireFirstFixture: false); waitPage("Records", target: recordList)
    try revealExactReferenceCard("emoji-reference")
    referenceFirstNoteInMain()
    waitPage("Conversation", target: input)
    let target = app.descendants(matching: .any).matching(identifier: "chat-message-" + id).firstMatch
    showReplyActions(target); target.press(forDuration: 0.65)
    XCTAssertTrue(app.buttons["Reply"].waitForExistence(timeout: 4)); app.buttons["Reply"].tap()
    XCTAssertTrue(app.buttons["chat-remove-quote"].waitForExistence(timeout: 5))
    try openEmojiPalette(); chooseEmoji(14); app.buttons["chat-emoji-done"].tap()
    try assertComposerBytes(input, text + "🌱")
    XCTAssertTrue(app.buttons["chat-remove-quote"].exists)
    try assertExactUnsentSource(before)
    try assertComposerBytes(input, text + "🌱")
    try await assertNoReferenceDispatch(since: before)
    records(); waitPage("Records", target: firstCard)
    conversation(); waitPage("Conversation", target: input)
    try assertComposerBytes(input, text + "🌱")
    XCTAssertTrue(app.buttons["chat-remove-quote"].exists)
    XCTAssertTrue(app.buttons["Remove unsent reference"].exists)
    snapshot("emoji-reply-reference-retained")
    try await assertNoReferenceDispatch(since: before)
    clearComposer(input, exerciseWordSelection: true)
  }

  func test39EmojiLargeTextReducedMotionAndVoiceExclusion() async throws {
    launch(reduced: true, dark: true, accessibility: true, composerVoice: true, requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    clearComposer(input)
    let before = try await referenceStatus()
    app.buttons["chat-voice"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 4))
    XCTAssertTrue(app.buttons["chat-emoji"].exists)
    XCTAssertFalse(app.buttons["chat-emoji"].isEnabled, "A palette cannot cover active capture")
    XCTAssertFalse(app.buttons["chat-emoji-done"].exists)
    app.buttons["capture-voice-cancel"].tap()
    input.tap()
    let prompt = "Message Tormie"
    input.typeText(prompt)
    let nativeDraftReady = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "nonempty"),
      object: app.staticTexts["chat-input-state"])
    XCTAssertEqual(XCTWaiter.wait(for: [nativeDraftReady], timeout: 4), .completed)
    XCTAssertEqual(composerDraftValue(input), prompt, "Literal prompt text is a real draft")
    let suffix = " SYNTHETIC GET-413 大字 draft "
    input.typeText(suffix)
    let text = prompt + suffix
    snapshot("emoji-large-dark-typed")
    try openEmojiPalette()
    let first = app.buttons["chat-emoji-choice-0"]
    let targetReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      first.isHittable && first.frame.width >= 44 && first.frame.height >= 44
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [targetReady], timeout: 8), .completed,
      "The complete Emoji target must reach at least 44 pt after native presentation")
    XCTAssertGreaterThanOrEqual(first.frame.width, 44)
    XCTAssertGreaterThanOrEqual(first.frame.height, 44)
    // Tap the cell's corner, outside the visible glyph, to exercise its full
    // touch region rather than a center hit on the Emoji drawing alone.
    first.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.1)).tap()
    let last = app.buttons["chat-emoji-choice-15"]
    for _ in 0..<5 {
      if last.isHittable { break }
      app.scrollViews["chat-emoji-palette"].swipeUp(velocity: .slow)
    }
    XCTAssertTrue(last.isHittable)
    last.tap()
    XCTAssertTrue(app.buttons["chat-emoji-done"].isHittable)
    snapshot("emoji-large-dark-palette")
    app.buttons["chat-emoji-done"].tap()
    let composerReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      !self.app.buttons["chat-emoji-done"].exists && !self.app.scrollViews["chat-emoji-palette"].exists
        && input.isHittable && self.app.keyboards.firstMatch.exists
        && ["chat-attach", "chat-emoji", "chat-expand-draft", "message-send"].allSatisfy { self.app.buttons[$0].isHittable }
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [composerReady], timeout: 8), .completed,
      "Closing the palette must expose the current composer and native keyboard")
    try assertComposerBytes(input, text + "❤️✅")
    for id in ["chat-attach", "chat-emoji", "chat-expand-draft", "message-send"] {
      XCTAssertTrue(app.buttons[id].isHittable, "Large-text composer action \(id) remains reachable")
    }
    // This is a rendering allowance after observable dismissal, not evidence
    // that IME composition or any input authority has settled.
    try await Task.sleep(for: .milliseconds(400))
    snapshot("emoji-large-dark-composer")
    try await assertNoReferenceDispatch(since: before)
    clearComposer(input)
  }

  func test32ComposerPrimaryNewlinesAndVoiceFallback() async throws {
    launch(composerVoice: true, requireFirstFixture: false); conversation()
    XCTAssertTrue(app.staticTexts["qa-synthetic-chat-voice"].exists)
    let input = app.textViews["message-draft"]
    clearComposer(input)
    XCTAssertTrue(app.buttons["chat-voice"].isHittable)
    XCTAssertFalse(app.buttons["message-send"].exists)
    let before = try await referenceStatus()
    let first = "SYNTHETIC GET-412 first line"
    let second = "Second line 中文 🌿"
    let text = first + "\n" + second
    // Clearing an empty composer can leave the simulator's software
    // keyboard unfocused. The first simulated modified Return then arrives
    // as an ordinary Send. Establish the same editing target as test03.
    input.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8))
    input.typeText(first)
    try assertComposerBytes(input, first)
    input.typeKey(.rightArrow, modifierFlags: .shift)
    try assertComposerBytes(input, first)
    input.typeKey(XCUIKeyboardKey(rawValue: "\n"), modifierFlags: .shift)
    // Check the modified key before typing more. An ordinary Return would
    // submit the first line and leave the second line in later voice tests.
    try await assertNoReferenceDispatch(since: before)
    try assertComposerBytes(input, first + "\n")
    input.typeText(second)
    let complete = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: input)
    XCTAssertEqual(XCTWaiter.wait(for: [complete], timeout: 5), .completed,
      "Both lines and the composed characters must reach the text view")
    XCTAssertEqual(input.value as? String, text, "Shift-Return inserts a native newline without sending")
    XCTAssertTrue(app.buttons["message-send"].isEnabled)
    XCTAssertFalse(app.buttons["chat-voice"].exists)
    snapshot("composer-multiline-send-primary")
    openChatAttachments()
    let fallback = app.buttons["chat-voice-fallback"]
    XCTAssertTrue(fallback.isHittable)
    fallback.tap()
    XCTAssertTrue(app.buttons["Start recording"].waitForExistence(timeout: 5))
    app.buttons["Start recording"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["capture-voice-cancel"].isHittable)
    app.buttons["capture-voice-cancel"].tap()
    app.buttons["Close"].tap()
    XCTAssertEqual(input.value as? String, text, "Cancelling fallback recording preserves the complete native draft")
    try await assertNoReferenceDispatch(since: before)
    records(requireFirstFixture: false); conversation()
    XCTAssertEqual(input.value as? String, text, "Paging preserves the multiline unsent draft")
    reopenSavedComposerDraft(input, text: text, composerVoice: true)
    try await assertNoReferenceDispatch(since: before)
    clearComposer(input)
    input.typeText(" ")
    XCTAssertTrue(app.buttons["message-send"].exists)
    XCTAssertFalse(app.buttons["message-send"].isEnabled, "Whitespace retains disabled Send, never a surprise recorder")
    XCTAssertFalse(app.buttons["chat-voice"].exists)
    input.typeText("\n")
    XCTAssertEqual(input.value as? String, " ")
    try await assertNoReferenceDispatch(since: before)
    clearComposer(input)
    let prompt = "SYNTHETIC Return " + UUID().uuidString
    let existing = Set(try await syntheticSavedMessages().compactMap { $0["id"] as? String })
    input.typeText(prompt + "\n")
    // ChatSentText includes the speaker in the accessible label. A long
    // streaming reply can move that row above the visible transcript.
    let row = app.staticTexts.matching(NSPredicate(format: "label == %@", "You: " + prompt)).firstMatch
    if !row.waitForExistence(timeout: 5) {
      for _ in 0..<8 where !row.exists {
        drag(from: CGVector(dx: 0.5, dy: 0.30), to: CGVector(dx: 0.5, dy: 0.72), duration: 0.1)
      }
    }
    XCTAssertTrue(row.exists, "The complete sent message must be readable in Chat")
    XCTAssertEqual(composerDraftValue(input), "")
    // Settle the explicit turn before another test measures no dispatch.
    var delivered = [[String: Any]]()
    for _ in 0..<100 {
      delivered = try await syntheticSavedMessages().filter { !existing.contains($0["id"] as? String ?? "") }
      if delivered.contains(where: { $0["role"] as? String == "assistant" }) { break }
      try await Task.sleep(for: .milliseconds(200))
    }
    let sent = delivered.filter { $0["role"] as? String == "user" }
    XCTAssertEqual(sent.count, 1, "One Return must produce one original message")
    XCTAssertEqual(sent.first?["text"] as? String, prompt)
    XCTAssertEqual(delivered.filter { $0["role"] as? String == "assistant" }.count, 1)
  }

  func assertComposerPlaceholderHoldAndTapToType() async throws {
    launch(composerVoice: true, requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    XCTAssertTrue(input.waitForExistence(timeout: 4))
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    let before = try await referenceStatus()
    // Press the advertised input region, well away from the microphone.
    input.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: recordingHoldDuration)
    let rows = try currentRunEvents()
    let began = try XCTUnwrap(rows.lastIndex { $0["event"] as? String == "chat-voice-touch" && $0["phase"] as? String == "begin" })
    let ended = try XCTUnwrap(rows.indices.first { $0 > began && rows[$0]["event"] as? String == "chat-voice-touch" && rows[$0]["phase"] as? String == "end" })
    let view = rows[began]["view"] as? String
    XCTAssertEqual(rows[ended]["view"] as? String, view)
    let held = Array(rows[(began + 1)..<ended])
    XCTAssertTrue(held.contains { $0["event"] as? String == "chat-voice-started" },
      "Holding Type or hold to talk must start the recorder before release")
    XCTAssertTrue(held.contains { $0["event"] as? String == "chat-voice-update" && $0["active"] as? Bool == true && $0["tracking"] as? Bool == true && $0["view"] as? String == view },
      "The input keeps its UIKit touch owner when the recording module appears")
    XCTAssertFalse(held.contains { $0["event"] as? String == "chat-voice-action" && ["lock", "cancel"].contains($0["action"] as? String ?? "") })
    var after = try await referenceStatus()
    for _ in 0..<60 {
      if (after["messages"] as? Int ?? 0) == (before["messages"] as? Int ?? 0) + 1 { break }
      try await Task.sleep(for: .milliseconds(100)); after = try await referenceStatus()
    }
    XCTAssertEqual(after["messages"] as? Int, (before["messages"] as? Int ?? 0) + 1)
    XCTAssertEqual(after["providerRequests"] as? Int, before["providerRequests"] as? Int)
    XCTAssertFalse(app.keyboards.firstMatch.exists, "Holding the idle input must not open the keyboard")
    snapshot("composer-placeholder-held-original-sent")
    input.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 4))
    let text = "SYNTHETIC hold input tap still types 中文"
    input.typeText(text)
    XCTAssertEqual(input.value as? String, text)
    XCTAssertTrue(app.buttons["message-send"].isHittable)
    let starts = try currentRunEvents().filter { $0["event"] as? String == "chat-voice-started" }.count
    input.press(forDuration: 0.65)
    XCTAssertEqual(try currentRunEvents().filter { $0["event"] as? String == "chat-voice-started" }.count, starts,
      "Holding an edited draft keeps native selection instead of recording")
    try await assertNoReferenceDispatch(since: after)
    clearComposer(input)
  }

  func assertIdleMicrophoneHoldKeepsSlideFeedback() async throws {
    launch(composerVoice: true, requireFirstFixture: false); conversation()
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    let before = try await referenceStatus()
    app.buttons["chat-voice"].press(forDuration: recordingHoldDuration)
    let rows = try currentRunEvents()
    let began = try XCTUnwrap(rows.lastIndex { $0["event"] as? String == "chat-voice-touch" && $0["phase"] as? String == "begin" })
    let ended = try XCTUnwrap(rows.indices.first { $0 > began && rows[$0]["event"] as? String == "chat-voice-touch" && rows[$0]["phase"] as? String == "end" })
    let held = rows[(began + 1)..<ended]
    XCTAssertTrue(held.contains { $0["event"] as? String == "chat-voice-started" },
      "The idle microphone must start the recorder before release")
    let feedback = held.filter { $0["event"] as? String == "voice-module-holding" }
    XCTAssertEqual(feedback.last?["holding"] as? Bool, true,
      "Unmounting an untouched input tracker must not clear the microphone's held slide feedback")
    var after = try await referenceStatus()
    for _ in 0..<60 {
      if (after["messages"] as? Int ?? 0) == (before["messages"] as? Int ?? 0) + 1 { break }
      try await Task.sleep(for: .milliseconds(100)); after = try await referenceStatus()
    }
    XCTAssertEqual(after["messages"] as? Int, (before["messages"] as? Int ?? 0) + 1)
    XCTAssertEqual(after["providerRequests"] as? Int, before["providerRequests"] as? Int)
  }

  func test33ComposerHeldVoiceTracksWithKeyboard() async throws {
    try await assertIdleMicrophoneHoldKeepsSlideFeedback()
    try await assertComposerPlaceholderHoldAndTapToType()
    launch(composerVoice: true, requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    clearComposer(input); input.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 4))
    let before = try await referenceStatus()
    let mic = app.buttons["chat-voice"]
    XCTAssertTrue(mic.isHittable)
    XCTAssertGreaterThanOrEqual(mic.frame.width, 44)
    XCTAssertGreaterThanOrEqual(mic.frame.height, 44)
    mic.press(forDuration: recordingHoldDuration)
    let rows = try currentRunEvents()
    let began = try XCTUnwrap(rows.lastIndex { $0["event"] as? String == "chat-voice-touch" && $0["phase"] as? String == "begin" })
    let ended = try XCTUnwrap(rows.indices.first { $0 > began && rows[$0]["event"] as? String == "chat-voice-touch" && rows[$0]["phase"] as? String == "end" })
    let view = rows[began]["view"] as? String
    XCTAssertEqual(rows[ended]["view"] as? String, view, "Touch down/up belong to the same UIKit control")
    let held = Array(rows[(began + 1)..<ended])
    XCTAssertTrue(held.contains { $0["event"] as? String == "chat-voice-action" && $0["action"] as? String == "start" && $0["view"] as? String == view })
    XCTAssertTrue(held.contains { $0["event"] as? String == "chat-voice-started" },
      "The keyboard microphone must start the recorder before release")
    XCTAssertTrue(held.contains { $0["event"] as? String == "chat-voice-update" && $0["active"] as? Bool == true && $0["tracking"] as? Bool == true && $0["view"] as? String == view },
      "Inline module must appear while the original UIKit view still tracks the held finger")
    XCTAssertFalse(held.contains { $0["event"] as? String == "chat-voice-action" && ["lock", "cancel"].contains($0["action"] as? String ?? "") },
      "Stationary held input cannot become lock/cancel because layout moved")
    var after = try await referenceStatus()
    for _ in 0..<60 {
      if (after["messages"] as? Int ?? 0) == (before["messages"] as? Int ?? 0) + 1 { break }
      try await Task.sleep(for: .milliseconds(100)); after = try await referenceStatus()
    }
    XCTAssertEqual(after["messages"] as? Int, (before["messages"] as? Int ?? 0) + 1, "One release hands off one original message")
    XCTAssertEqual(after["providerRequests"] as? Int, before["providerRequests"] as? Int, "Synthetic recorder acceptance does not call a model")
    XCTAssertTrue(app.buttons["chat-voice"].isHittable, "The next empty composer returns after local handoff")
    snapshot("composer-held-keyboard-original-sent")
  }

  func test34ComposerPendingPermissionReleaseAndPageExit() async throws {
    launch(composerVoice: true, delayedVoice: true, requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    let before = try await referenceStatus()
    input.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1.2)
    try await Task.sleep(for: .milliseconds(1400))
    let pendingRows = try currentRunEvents()
    let permissionIndex = try XCTUnwrap(pendingRows.firstIndex { $0["event"] as? String == "chat-voice-permission" },
      "This hold must actually enter the permission await; cancelling an unstarted task is a different valid boundary")
    let releaseIndex = try XCTUnwrap(pendingRows.firstIndex { $0["event"] as? String == "chat-voice-touch" && $0["phase"] as? String == "end" })
    XCTAssertLessThan(permissionIndex, releaseIndex, "Permission must be pending before normal touch release")
    XCTAssertEqual(try currentRunEvents().filter { $0["event"] as? String == "chat-voice-permission-returned" }.count, 1,
      "Release must actually cancel the pending await, not merely leave permission unresolved")
    XCTAssertEqual(pendingRows.last { $0["event"] as? String == "chat-voice-permission-returned" }?["cancelled"] as? Bool, true)
    XCTAssertFalse(try currentRunEvents().contains { $0["event"] as? String == "chat-voice-started" }, "Permission granted after normal release cannot start audio")
    XCTAssertTrue(app.buttons["chat-voice"].isHittable)
    app.buttons["chat-voice"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 4))
    records(requireFirstFixture: false)
    try await Task.sleep(for: .milliseconds(1400))
    conversation()
    XCTAssertEqual(try currentRunEvents().filter { $0["event"] as? String == "chat-voice-permission-returned" }.count, 2,
      "Page exit must cancel the second pending start task")
    XCTAssertFalse(try currentRunEvents().contains { $0["event"] as? String == "chat-voice-started" }, "Leaving a mounted Chat page invalidates pending hands-free permission")
    XCTAssertFalse(app.otherElements["capture-voice-module"].exists)
    try await assertNoReferenceDispatch(since: before)
    snapshot("composer-pending-permission-page-exit")
  }

  func test35ComposerLargeTextLockAndExplicitCancel() async throws {
    launch(composerVoice: true, requireFirstFixture: false, waitForInitialRecordsLayout: true); conversation()
    let idleInput = app.textViews["message-draft"]
    let idleBefore = try await referenceStatus()
    let idleStart = idleInput.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    idleStart.press(forDuration: 0.4, thenDragTo: idleStart.withOffset(CGVector(dx: 0, dy: -100)), withVelocity: .slow, thenHoldForDuration: 0.2)
    let inputLocked = app.images["voice-hands-free"].waitForExistence(timeout: 4)
    if !inputLocked { snapshot("composer-input-hold-failed") }
    XCTAssertTrue(inputLocked)
    guard inputLocked else { return }
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    idleInput.tap()
    idleInput.typeText("SYNTHETIC caption added after input hold locks")
    XCTAssertTrue(app.otherElements["capture-voice-module"].exists,
      "Typing after lock must keep recording instead of prematurely sending")
    XCTAssertFalse(try currentRunEvents().contains { $0["event"] as? String == "chat-voice-stopped" })
    try await assertNoReferenceDispatch(since: idleBefore)
    app.buttons["capture-voice-cancel"].tap()
    XCTAssertFalse(app.otherElements["capture-voice-module"].exists)
    clearComposer(idleInput)
    launch(composerVoice: true, requireFirstFixture: false); conversation()
    let cancelStart = app.textViews["message-draft"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    cancelStart.press(forDuration: 0.4, thenDragTo: cancelStart.withOffset(CGVector(dx: -110, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.2)
    XCTAssertFalse(app.otherElements["capture-voice-module"].exists)
    XCTAssertEqual(try currentRunEvents().filter { $0["event"] as? String == "chat-voice-started" }.count, 1,
      "The input-region cancel gesture actually starts a synthetic original")
    XCTAssertTrue(try currentRunEvents().contains { $0["event"] as? String == "chat-voice-action" && $0["action"] as? String == "cancel" })
    try await assertNoReferenceDispatch(since: idleBefore)

    launch(reduced: true, accessibility: true, composerVoice: true, requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    clearComposer(input)
    let before = try await referenceStatus()
    let mic = app.buttons["chat-voice"]
    let start = mic.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    start.press(forDuration: 0.4, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -100)), withVelocity: .slow, thenHoldForDuration: 0.2)
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 4))
    XCTAssertEqual(app.buttons["capture-voice-finish"].label, "Send recording")
    XCTAssertTrue(app.images["voice-hands-free"].exists)
    XCTAssertTrue(app.buttons["capture-voice-finish"].isHittable)
    XCTAssertTrue(app.buttons["capture-voice-cancel"].isHittable)
    snapshot("composer-large-reduced-handsfree")
    app.buttons["capture-voice-cancel"].tap()
    XCTAssertFalse(app.otherElements["capture-voice-module"].exists)
    let next = mic.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    next.press(forDuration: 0.4, thenDragTo: next.withOffset(CGVector(dx: -110, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.2)
    XCTAssertFalse(app.otherElements["capture-voice-module"].exists, "Explicit left release cancels rather than sends")
    try await assertNoReferenceDispatch(since: before)
  }

  func latestSyntheticVoiceID() throws -> String {
    try XCTUnwrap(currentRunEvents().last(where: { $0["event"] as? String == "chat-voice-started" })?["id"] as? String)
  }
  func assertSyntheticVoicePreserved(_ id: String) throws {
    let state = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "chat-voice-stopped" && $0["id"] as? String == id },
      "The actual capture must stop; hiding its accessibility element behind a sheet is insufficient")
    XCTAssertEqual(state["recording"] as? Bool, false)
    XCTAssertEqual(state["starting"] as? Bool, false)
    XCTAssertEqual(state["attemptAccepted"] as? Bool, false, "The old permission attempt is invalidated")
    XCTAssertEqual(state["phase"] as? String, "ready", "System presentation preserves recoverable original phase")
    XCTAssertEqual(state["bytesRetained"] as? Bool, true, "Original bytes remain after presentation stops the microphone")
  }
  func testChatVoiceRecoveryManualChoiceWhenOnlyNotesHasAudio() async throws {
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, offlineRecorder: true)
    let record = app.buttons["capture-direct-voice"]
    XCTAssertTrue(record.waitForExistence(timeout: 8))
    let finish = app.buttons["capture-voice-finish"]
    tapAndWait(record, for: finish)
    let ready = NSPredicate(format: "exists == true AND enabled == true AND hittable == true")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: ready, object: finish)], timeout: 8)
    let event = try XCTUnwrap(sharedVoiceEvents().last { $0["event"] as? String == "offline-voice-started" })
    let noteID = try XCTUnwrap(event["id"] as? String)
    finish.tap()
    XCTAssertTrue(app.buttons["voice-review-save"].waitForExistence(timeout: 8))
    app.terminate()
    launch(composerVoice: true, requireFirstFixture: false)
    conversation()
    let before = try await referenceStatus()
    openChatAttachments()
    let saved = app.buttons["chat-saved-recording"]
    XCTAssertTrue(saved.waitForExistence(timeout: 6))
    saved.tap()
    let note = app.buttons["recording-choice-" + noteID.uppercased()]
    if !note.waitForExistence(timeout: 3) {
      // A shared simulator run may already contain a recording for this conversation.
      app.buttons["Recordings on this device"].firstMatch.tap()
    }
    XCTAssertTrue(note.waitForExistence(timeout: 5))
    let entry = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "chat-voice-review-entry" })
    XCTAssertNotEqual((entry["id"] as? String)?.lowercased(), noteID.lowercased())
    if entry["hasOriginal"] as? Bool == false { XCTAssertFalse(app.buttons["Attach original recording"].exists) }
    XCTAssertTrue(note.label.contains("Notes recording"))
    note.tap()
    XCTAssertTrue(app.buttons["Attach original recording"].waitForExistence(timeout: 5))
    XCTAssertFalse(try currentRunEvents().contains { $0["event"] as? String == "chat-voice-permission" })
    try await assertNoReferenceDispatch(since: before)
    snapshot("voice-explicit-source-choice")
  }

  func testChatVoiceRecoverySkipsNewerNotesRecording() async throws {
    launch(composerVoice: true, requireFirstFixture: false)
    conversation()
    let before = try await referenceStatus()
    app.buttons["chat-voice"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 5))
    let chatID = try latestSyntheticVoiceID()
    records(requireFirstFixture: false)
    try assertSyntheticVoicePreserved(chatID)
    app.terminate()
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, offlineRecorder: true)
    let record = app.buttons["capture-direct-voice"]
    XCTAssertTrue(record.waitForExistence(timeout: 8))
    let finish = app.buttons["capture-voice-finish"]
    tapAndWait(record, for: finish)
    let ready = NSPredicate(format: "exists == true AND enabled == true AND hittable == true")
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: ready, object: finish)], timeout: 8)
    let event = try XCTUnwrap(sharedVoiceEvents().last { $0["event"] as? String == "offline-voice-started" })
    let noteID = try XCTUnwrap(event["id"] as? String)
    XCTAssertNotEqual(chatID.lowercased(), noteID.lowercased())
    finish.tap()
    XCTAssertTrue(app.buttons["voice-review-save"].waitForExistence(timeout: 8))
    app.terminate()
    launch(composerVoice: true, requireFirstFixture: false)
    conversation()
    openChatAttachments()
    app.buttons["chat-saved-recording"].tap()
    XCTAssertTrue(app.buttons["Attach original recording"].waitForExistence(timeout: 8))
    let entry = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "chat-voice-review-entry" })
    XCTAssertEqual(entry["id"] as? String, chatID)
    XCTAssertEqual(entry["bytesRetained"] as? Bool, true)
    XCTAssertFalse(try currentRunEvents().contains { $0["event"] as? String == "chat-voice-permission" })
    let list = app.buttons["Recordings on this device"].firstMatch
    XCTAssertTrue(list.waitForExistence(timeout: 6))
    list.tap()
    let note = app.buttons["recording-choice-" + noteID.uppercased()]
    let chat = app.buttons["recording-choice-" + chatID.uppercased()]
    XCTAssertTrue(note.waitForExistence(timeout: 6))
    XCTAssertTrue(note.label.contains("Notes recording"))
    XCTAssertTrue(chat.label.contains("This chat"))
    snapshot("separate-recording-sources")
    try await assertNoReferenceDispatch(since: before)
  }

  func test36ComposerPresentationPreservesVoiceAndVisiblePrimaryFinishes() async throws {
    // A long reply may have its midpoint completely outside the visible list.
    let sentinel = "SYNTHETIC clipped reply " + UUID().uuidString
    control("message", ["text": sentinel + String(repeating: " A long reply for the visible menu anchor.", count: 74)])
    let saved = try await syntheticSavedMessages()
    let targetID = try XCTUnwrap(saved.first { ($0["text"] as? String)?.contains(sentinel) == true }?["id"] as? String)
    launch(composerVoice: true, requireFirstFixture: false); conversation()
    let input = app.textViews["message-draft"]
    clearComposer(input)
    let before = try await referenceStatus()
    app.buttons["chat-voice"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 4))
    let editorVoiceID = try latestSyntheticVoiceID()
    let draft = "SYNTHETIC GET-412 retained editor text\nSecond native line"
    input.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8))
    typeDraft(draft, into: input)
    XCTAssertEqual(input.value as? String, draft, "Shift-Return must also insert a newline while recording")
    app.buttons["chat-expand-draft"].tap()
    XCTAssertTrue(app.navigationBars["Message draft"].waitForExistence(timeout: 5))
    try assertSyntheticVoicePreserved(editorVoiceID)
    XCTAssertEqual(app.textViews.firstMatch.value as? String, draft)
    snapshot("composer-editor-preserved-original")
    app.buttons["Done"].tap()
    XCTAssertEqual(input.value as? String, draft)
    try await assertNoReferenceDispatch(since: before)

    let startsBeforeReview = try currentRunEvents().filter { $0["event"] as? String == "chat-voice-started" }.count
    let permissionsBeforeReview = try currentRunEvents().filter { $0["event"] as? String == "chat-voice-permission" }.count
    openChatAttachments()
    app.buttons["chat-saved-recording"].tap()
    XCTAssertTrue(app.buttons["Attach original recording"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["voice-play"].exists, "Recovered original is visible for review without starting another recording")
    XCTAssertTrue(app.buttons["Start recording"].isHittable, "Starting a replacement original requires an explicit action")
    let recovery = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "chat-voice-review-entry" })
    XCTAssertEqual(recovery["id"] as? String, editorVoiceID)
    for key in ["active", "recording", "starting"] { XCTAssertEqual(recovery[key] as? Bool, false) }
    XCTAssertEqual(recovery["phase"] as? String, "ready")
    XCTAssertEqual(recovery["bytesRetained"] as? Bool, true)
    XCTAssertEqual(try currentRunEvents().filter { $0["event"] as? String == "chat-voice-started" }.count, startsBeforeReview)
    XCTAssertEqual(try currentRunEvents().filter { $0["event"] as? String == "chat-voice-permission" }.count, permissionsBeforeReview,
      "Opening recovery must not even begin another microphone-permission attempt")
    try assertSyntheticVoicePreserved(editorVoiceID)
    snapshot("composer-recovered-voice-review")
    try await assertNoReferenceDispatch(since: before)
    app.buttons["Start recording"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 4))
    XCTAssertNotEqual(try latestSyntheticVoiceID(), editorVoiceID)
    app.buttons["capture-voice-cancel"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForNonExistence(timeout: 4))
    app.buttons["Close"].tap()
    XCTAssertEqual(input.value as? String, draft)
    try await assertNoReferenceDispatch(since: before)

    let draftSheet = app.navigationBars["Message draft"]
    tapAndWait(app.buttons["chat-expand-draft"], for: draftSheet)
    let fullDraft = app.textViews.firstMatch
    XCTAssertEqual(fullDraft.value as? String, draft)
    replaceChatDraft(fullDraft, with: "")
    tapAndWait(draftSheet.buttons["Done"], for: draftSheet, toAppear: false)
    XCTAssertEqual(composerDraftValue(input), "")
    app.buttons["chat-voice"].tap()
    XCTAssertTrue(app.otherElements["capture-voice-module"].waitForExistence(timeout: 4))
    let primaryVoiceID = try latestSyntheticVoiceID()
    let newer = "SYNTHETIC GET-412 new words while speaking"
    input.tap(); input.typeText(newer)
    XCTAssertEqual(input.value as? String, newer)
    let startedEvents = try currentRunEvents()
    let primaryStart = try XCTUnwrap(startedEvents.lastIndex {
      $0["event"] as? String == "chat-voice-started" && $0["id"] as? String == primaryVoiceID
    })
    let voicePrimary = app.buttons["chat-voice"]
    XCTAssertEqual(voicePrimary.label, "Send recording")
    XCTAssertTrue(voicePrimary.isEnabled && voicePrimary.isHittable, "The current visible primary must finish the active recording")
    let tapBoundary = try currentRunEvents().count
    voicePrimary.tap()
    let attached = app.staticTexts["chat-voice-notice"]
    XCTAssertTrue(attached.waitForExistence(timeout: 5))
    XCTAssertEqual(attached.label, "Recording attached. Send when you’re ready.")
    let finishedEvents = try currentRunEvents()
    let ownEvents = Array(finishedEvents.dropFirst(primaryStart + 1))
    let finishes = ownEvents.filter {
      $0["event"] as? String == "chat-voice-action" && $0["action"] as? String == "finish"
    }
    XCTAssertEqual(finishes.count, 1, "This recording receives exactly one finish from the real UIKit tracker")
    let nativeFinish = try XCTUnwrap(finishes.first)
    let controlID = try XCTUnwrap(nativeFinish["view"] as? String)
    let tapEvents = Array(finishedEvents.dropFirst(tapBoundary))
    let finishIndex = try XCTUnwrap(tapEvents.firstIndex {
      $0["event"] as? String == "chat-voice-action" && $0["action"] as? String == "finish" && $0["view"] as? String == controlID
    })
    XCTAssertTrue(tapEvents[..<finishIndex].contains {
      $0["event"] as? String == "chat-voice-touch" && $0["phase"] as? String == "begin" && $0["view"] as? String == controlID
    }, "The finish must follow actual tracking on the tapped primary, not a direct controller call")
    XCTAssertTrue(tapEvents.contains {
      $0["event"] as? String == "touch" && $0["phase"] as? Int == 0 && ($0["views"] as? [String] ?? []).contains("VoiceTrackingButton")
    }, "The primary tap must deliver a UIKit touch")
    XCTAssertEqual(ownEvents.filter {
      $0["event"] as? String == "chat-voice-stopped" && $0["id"] as? String == primaryVoiceID
    }.count, 1, "Only the exact new original is stopped once")
    try assertSyntheticVoicePreserved(primaryVoiceID)
    XCTAssertEqual(input.value as? String, newer, "Finishing the visible voice primary cannot independently send newer typed content")
    XCTAssertTrue(app.buttons["message-send"].isEnabled, "Changed context remains available for explicit Send")
    try await assertNoReferenceDispatch(since: before)
    let removeAudio = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH %@", "Remove ", ".m4a")).firstMatch
    XCTAssertTrue(removeAudio.exists); removeAudio.tap()
    clearComposer(input)

    app.buttons["chat-voice"].tap()
    let module = app.otherElements["capture-voice-module"]
    XCTAssertTrue(module.waitForExistence(timeout: 4))
    let actionVoiceID = try latestSyntheticVoiceID()
    let target = app.descendants(matching: .any)["chat-message-" + targetID].firstMatch
    XCTAssertTrue(target.waitForExistence(timeout: 5))
    let frame = target.frame
    let top = max(110, frame.minY), bottom = min(module.frame.minY - 8, frame.maxY)
    XCTAssertGreaterThan(bottom - top, 30, "The long reply must remain inspectable above the recording module")
    XCTAssertFalse((top...max(top, bottom)).contains(frame.midY), "Exercise a reply whose midpoint is outside the readable area")
    let y = (top + bottom) / 2
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: target.frame.midX, dy: y)).press(forDuration: 0.65)
    let more = app.buttons["More actions"]
    XCTAssertTrue(more.waitForExistence(timeout: 4))
    snapshot("clipped-reply-actions")
    let visibleMore = try XCTUnwrap(visibleMenuAction("More actions"), "The menu must stay on screen even for a clipped reply")
    visibleMore.tap()
    let timeActionReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      self.visibleMenuAction("Show time") != nil
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [timeActionReady], timeout: 8), .completed)
    let timeAction = try XCTUnwrap(visibleMenuAction("Show time"))
    try assertSyntheticVoicePreserved(actionVoiceID)
    let timeAlert = app.alerts["Message time"]
    tapAndWait(timeAction, for: timeAlert)
    timeAlert.buttons["Done"].tap()
    try assertSyntheticVoicePreserved(actionVoiceID)
    try await assertNoReferenceDispatch(since: before)

    app.buttons["chat-voice"].tap()
    XCTAssertTrue(module.waitForExistence(timeout: 4))
    let inspectedVoiceID = try latestSyntheticVoiceID()
    XCTAssertTrue(workspaceIdentity.isEnabled, "Opening Agent Space is independent of switching the responder")
    workspaceIdentity.tap()
    XCTAssertTrue(app.navigationBars["Agent Space"].waitForExistence(timeout: 5))
    try assertSyntheticVoicePreserved(inspectedVoiceID)
    snapshot("agent-space-during-composer-work")
    app.navigationBars["Agent Space"].buttons["Close"].tap()
    XCTAssertTrue(input.waitForExistence(timeout: 5))
    try await assertNoReferenceDispatch(since: before)
  }

  func test49AgentSpaceFitsAndRemainsUsable() {
    launch(requireFirstFixture: false)
    conversation()
    let bar = app.navigationBars["Agent Space"]
    tapAndWait(workspaceIdentity, for: bar)
    snapshot("agent-space-layout")
    XCTAssertFalse(app.buttons["agent-space-roster-tormie"].exists, "A single Agent needs only one identity header")
    let soul = app.buttons["agent-soul"]
    XCTAssertTrue(soul.waitForExistence(timeout: 10))
    XCTAssertTrue(soul.isHittable, "Space content is reachable on entry")
    let tasks = app.buttons["agent-automations"]
    XCTAssertTrue(tasks.waitForExistence(timeout: 5))
    XCTAssertTrue(tasks.isHittable)
    XCTAssertLessThan(tasks.frame.minY, app.frame.height * 0.52, "The overview starts in the upper half without a duplicate roster or blank inset")
    XCTAssertTrue(app.buttons["agent-space-continue"].isEnabled, "Loaded Space must leave the opening state")
    soul.tap()
    XCTAssertTrue(app.navigationBars["Soul"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.textViews["agent-workspace-document-editor"].waitForExistence(timeout: 5),
      "The Soul card opens the versioned workspace file")
    app.buttons["Cancel"].tap()
    XCTAssertTrue(app.buttons["agent-soul"].isEnabled, "Returning from an editor keeps the Space active")
    app.navigationBars["Agent Space"].buttons["Close"].tap()
    XCTAssertTrue(app.textViews["message-draft"].waitForExistence(timeout: 5))
  }

  func test50AgentSpaceRosterAtAccessibilitySize() {
    control("space-agent", ["enabled": true])
    launch(accessibility: true, requireFirstFixture: false)
    openAgentSpace()
    let bar = app.navigationBars["Agent Space"]
    XCTAssertTrue(bar.waitForExistence(timeout: 5))
    let roster = app.buttons["agent-space-roster-tormie"]
    XCTAssertTrue(roster.waitForExistence(timeout: 10))
    XCTAssertGreaterThanOrEqual(roster.frame.minY, bar.frame.maxY - 2)
    XCTAssertLessThan(roster.frame.maxY, bar.frame.maxY + 220, "Large text expands the compact roster without a blank inset")
    XCTAssertTrue(roster.isHittable)
    snapshot("agent-space-accessibility-roster")
    let other = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND identifier != %@", "agent-space-roster-", "agent-space-roster-tormie")).firstMatch
    for _ in 0..<3 {
      if other.isHittable {break}
      app.scrollViews["agent-space-roster"].swipeLeft()
    }
    XCTAssertTrue(other.isHittable, "The second owned Agent remains reachable horizontally")
    other.tap()
    let selected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Inspecting"), object: other)
    XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 5), .completed)
    let continueButton = app.buttons["agent-space-continue"]
    XCTAssertTrue(continueButton.label.contains("SYNTHETIC writing companion"), "Inspection opens the selected Agent’s own profile")
    XCTAssertTrue(app.staticTexts["Shared space · v1"].waitForExistence(timeout: 10), "The second Agent’s acknowledged document has loaded")
    app.buttons["Edit agent profile"].tap()
    XCTAssertEqual(app.textFields["Name"].value as? String, "SYNTHETIC writing companion")
    app.buttons["Cancel"].tap()
    app.scrollViews["agent-space-roster"].swipeRight()
    roster.tap()
    let memory = app.buttons["agent-memory"]
    for _ in 0..<8 {
      if memory.exists && memory.isHittable && memory.frame.maxY < continueButton.frame.minY { break }
      let point = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
      point.press(forDuration: 0.05, thenDragTo: point.withOffset(CGVector(dx: 0, dy: -210)), withVelocity: .slow, thenHoldForDuration: 0.3)
    }
    XCTAssertTrue(memory.isHittable, "Large text content scrolls above the persistent Continue action")
    let soul = app.buttons["agent-soul"]
    XCTAssertTrue(soul.exists, "Both cards must be realized before comparing their layout")
    XCTAssertGreaterThan(memory.frame.minY, soul.frame.minY + 30, "Accessibility sizes stack the overview cards vertically")
    snapshot("agent-space-accessibility-overview")
    func continueIsVisible() -> Bool {
      let frame = continueButton.frame
      let visible = continueButton.exists && continueButton.isHittable && frame.width > 0 && frame.height > 0
        && frame.minY >= bar.frame.maxY && frame.maxY <= app.frame.maxY
        && frame.minX >= app.frame.minX && frame.maxX <= app.frame.maxX
      XCTAssertTrue(visible, "The fixed Continue action stays visible and reachable after scrolling or returning")
      return visible
    }
    guard continueIsVisible() else { return }
    let center = memory.frame
    XCTAssertLessThan(center.maxY, continueButton.frame.minY)
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: center.midX, dy: center.midY)).tap()
    XCTAssertTrue(app.navigationBars["Memory"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.textViews["agent-workspace-document-editor"].waitForExistence(timeout: 5),
      "The Memory card opens the versioned context file")
    app.buttons["Cancel"].tap()
    XCTAssertTrue(app.buttons["agent-space-continue"].isEnabled)
    snapshot("agent-space-accessibility-return")
    guard continueIsVisible() else { return }
    continueButton.tap()
    let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: bar)
    XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 5), .completed, "Continue closes Space")
    XCTAssertTrue(app.buttons["workspace-menu"].isHittable)
    XCTAssertEqual(currentPage, "Records", "Continue preserves the page that opened Space")
  }

  func testAgentSpaceDocumentsSaveAndReopen() {
    launch(requireFirstFixture: false)
    openAgentSpace()
    let input = app.textViews["agent-workspace-document-editor"]
    let save = app.buttons["agent-workspace-document-save"]
    for (card, text) in [
      ("agent-soul", "SYNTHETIC_SOUL_EDITOR_ROUND_TRIP"),
      ("agent-memory", "SYNTHETIC_MEMORY_EDITOR_ROUND_TRIP")
    ] {
      let entry = app.buttons[card]
      XCTAssertTrue(entry.waitForExistence(timeout: 8))
      entry.tap()
      XCTAssertTrue(input.waitForExistence(timeout: 6))
      input.tap()
      input.typeText("\n\n" + text)
      save.tap()
      XCTAssertTrue(input.waitForNonExistence(timeout: 8))
      entry.tap()
      XCTAssertTrue(input.waitForExistence(timeout: 6))
      XCTAssertTrue((input.value as? String)?.contains(text) == true)
      app.buttons["Cancel"].tap()
      XCTAssertTrue(input.waitForNonExistence(timeout: 5))
    }
  }

  // Sample the empty leading padding of the mounted card. A cached view can
  // keep the right accessibility frame while a default List cell hides the canvas.
  private func assertNoteCardSurface(_ card: XCUIElement, dark: Bool) throws {
    let frame = card.frame
    let screen = try XCTUnwrap(app.screenshot().image.cgImage)
    let scale = CGFloat(screen.width) / app.frame.width
    let x = Int(((frame.minX - app.frame.minX) * scale).rounded())
    let y = Int(((frame.minY - app.frame.minY + 24) * scale).rounded())
    let radius = Int(6 * scale)
    let strip = try XCTUnwrap(screen.cropping(to: CGRect(x: x - radius, y: y, width: 2 * radius, height: 1)))
    guard strip.width == 2 * radius, radius > 2 else { return XCTFail("Card edge is offscreen") }
    let context = try XCTUnwrap(CGContext(data: nil, width: strip.width, height: 1, bitsPerComponent: 8,
      bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
    context.draw(strip, in: CGRect(x: 0, y: 0, width: strip.width, height: 1))
    let bytes = try withExtendedLifetime(context) {
      let pointer = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
      return UnsafeBufferPointer(start: pointer, count: strip.width).map(Int.init)
    }
    let gutter = bytes[0], fill = bytes[strip.width - 1]
    XCTAssertGreaterThan(fill - gutter, 5, "The page must be visible between the rounded cards")
    // The half-point stroke can cover different pixels at 2x and 3x.
    let edge = bytes[(radius - 1)...(radius + 2)]
    if dark {
      XCTAssertGreaterThan(try XCTUnwrap(edge.max()), fill + 5, "Missing dark-mode outline")
    } else {
      XCTAssertLessThan(try XCTUnwrap(edge.min()), gutter - 1, "Missing light-mode outline")
    }
  }

  func test60MemoReadingAndCaptureBar() throws {
    control("memo-reading", [:])
    let id = "61700000-0000-4000-8000-000000000001"
    let expand = app.buttons["record-expand-" + id]
    let list = app.collectionViews.firstMatch
    let actions = ["capture-shortcut-write", "capture-direct-voice", "capture-shortcut-add"].map { app.buttons[$0] }
    func assertCaptureDock() {
      XCTAssertTrue(list.exists)
      for action in actions {
        XCTAssertTrue(action.isHittable)
        XCTAssertGreaterThanOrEqual(action.frame.width, 44)
        XCTAssertGreaterThanOrEqual(action.frame.height, 44)
        XCTAssertGreaterThan(list.frame.maxY, action.frame.maxY + 4,
          "The feed remains visible through and below the dock")
      }
      XCTAssertEqual(actions[1].frame.midX, list.frame.midX, accuracy: 2)
      XCTAssertLessThan(actions[2].frame.maxX - actions[0].frame.minX, 156)
    }
    launch(requireFirstFixture: false, resetCaptureShortcuts: true)
    XCTAssertTrue(expand.waitForExistence(timeout: 10))
    let search = app.buttons["workspace-search"]
    let card = list.descendants(matching: .any)["record-card-" + id].firstMatch
    let date = card.descendants(matching: .any)["record-timestamp-" + id].firstMatch
    XCTAssertTrue(date.isHittable)
    XCTAssertEqual(card.frame.minX - list.frame.minX, 14, accuracy: 0.5)
    XCTAssertEqual(list.frame.maxX - card.frame.maxX, 14, accuracy: 0.5)
    try assertNoteCardSurface(card, dark: false)
    XCTAssertFalse(app.staticTexts["records-day-heading"].exists)
    let gap = card.frame.minY - search.frame.maxY
    XCTAssertGreaterThanOrEqual(gap, -1)
    XCTAssertLessThan(gap, 24)
    snapshot("memo-collapsed")
    // The hosted simulator can deliver the expansion before XCTest exposes its new label.
    expandRecord(expand, confirmExpansionOf: id)
    snapshot("memo-expanded")
    assertCaptureDock()
    let beforeScroll = expand.frame.minY
    drag(from: CGVector(dx: 0.5, dy: 0.65), to: CGVector(dx: 0.5, dy: 0.46), velocity: 220)
    XCTAssertTrue(expand.isHittable)
    XCTAssertLessThan(expand.frame.minY, beforeScroll - 20, "The reading controls move with the feed")
    XCTAssertLessThanOrEqual(expand.frame.maxY, actions[0].frame.minY + 1)
    assertCaptureDock()
    snapshot("memo-end")
    collapseRecord(expand, in: list)
    app.terminate()

    launch(dark: true, accessibility: true, requireFirstFixture: false, resetCaptureShortcuts: true)
    assertCaptureDock()
    XCTAssertTrue(card.waitForExistence(timeout: 10))
    try assertNoteCardSurface(card, dark: true)
    snapshot("memo-dark-large-text")
    app.terminate()

    launch(dark: true, accessibility: true, composerVoice: true, requireFirstFixture: false, resetCaptureShortcuts: true)
    assertCaptureDock()
    let voice = actions[1]
    let press = voice.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    press.press(forDuration: 0.5, thenDragTo: press.withOffset(CGVector(dx: 0, dy: -116)),
      withVelocity: .slow, thenHoldForDuration: 0.15)
    let cancel = app.buttons["capture-voice-cancel"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 10))
    XCTAssertTrue(cancel.isHittable)
    XCTAssertTrue(app.images["voice-hands-free"].exists)
    XCTAssertFalse(voice.isHittable, "The recorder replaces the dock visually while the pressed control stays mounted")
    snapshot("memo-dark-recording")
    cancel.tap()
    XCTAssertTrue(cancel.waitForNonExistence(timeout: 5))
    assertCaptureDock()

    let hold = actions[0].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    hold.press(forDuration: 0.5, thenDragTo: hold.withOffset(CGVector(dx: 0, dy: -116)),
      withVelocity: .slow, thenHoldForDuration: 0.15)
    XCTAssertTrue(app.images["voice-hands-free"].waitForExistence(timeout: 10),
      "A side shortcut keeps tracking its original hold after the recording panel appears")
    XCTAssertTrue(cancel.isHittable)
    cancel.tap()
  }

  func testNotesHomeLaunchPerformance() {
    let options = XCTMeasureOptions()
    options.iterationCount = 3
    options.invocationOptions = [.manuallyStart, .manuallyStop]
    measure(metrics: [XCTApplicationLaunchMetric(waitUntilResponsive: true), XCTClockMetric()], options: options) {
      if app.state != .notRunning { app.terminate() }
      startMeasuring()
      launch(requireFirstFixture: false)
      stopMeasuring()
    }
  }

  func testNotesHomeScrollPerformance() {
    launch(requireFirstFixture: false)
    let list = app.collectionViews.firstMatch
    XCTAssertTrue(list.exists)
    let search = app.buttons["workspace-search"]
    let firstVisible = list.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-card-")).firstMatch
    guard firstVisible.exists else { return XCTFail("The Notes feed is missing its first card") }
    let anchor = list.descendants(matching: .any)[firstVisible.identifier].firstMatch
    let startY = anchor.frame.minY
    list.swipeUp(velocity: .fast)
    let moved = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      let sample = try? self.currentRunEvents().last { $0["event"] as? String == "records-scroll" }
      return ((sample?["offset"] as? NSNumber)?.doubleValue ?? 0) > 32
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [moved], timeout: 4), .completed,
      "The swipe must move the Notes feed before measuring scrolling and deceleration")
    let options = XCTMeasureOptions()
    options.iterationCount = 3
    options.invocationOptions = [.manuallyStart, .manuallyStop]
    measure(metrics: [XCTOSSignpostMetric.scrollingAndDecelerationMetric], options: options) {
      for _ in 0..<3 where !anchor.exists || abs(anchor.frame.minY - startY) > 2 {
        list.swipeDown(velocity: .fast)
      }
      XCTAssertTrue(search.exists)
      XCTAssertTrue(anchor.exists)
      XCTAssertEqual(anchor.frame.minY, startY, accuracy: 2, "Each measurement starts at the same note")
      startMeasuring()
      list.swipeUp(velocity: .fast)
      stopMeasuring()
    }
  }

  func test61ChineseEnglishAndMixedReading() {
    let samples = [
      (language: "zh", title: "雨后的街道"),
      (language: "en", title: "A Walk After the Rain"),
      (language: "mixed", title: "城市散步 Field Notes"),
    ]
    for (index, sample) in samples.enumerated() {
      let id = "62600000-0000-4000-8000-00000000000" + String(index + 1)
      control("reading-typography", ["language": sample.language, "id": id])
      launch(requireFirstFixture: false)
      let card = app.descendants(matching: .any)["record-card-" + id].firstMatch
      if !card.waitForExistence(timeout: 5) { app.swipeDown(velocity: .slow) }
      XCTAssertTrue(card.waitForExistence(timeout: 15), "The newly seeded \(sample.language) note should be loaded")
      let expand = app.buttons["record-expand-" + id]
      guard expand.waitForExistence(timeout: 10) else {
        XCTFail("The \(sample.language) note should be available to expand")
        return
      }
      expandRecord(expand)
      snapshot("reading-notes-" + sample.language)
      conversation()
      let heading = app.staticTexts[sample.title]
      XCTAssertTrue(heading.waitForExistence(timeout: 10), "The reply keeps its \(sample.language) heading")
      if !heading.isHittable {
        let list = app.descendants(matching: .any)["workspace-conversation"].firstMatch.collectionViews.firstMatch
        let start = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
        let end = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.65))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0)
      }
      XCTAssertTrue(heading.isHittable)
      snapshot("reading-chat-" + sample.language)
      app.terminate()
    }
  }

  func test23CaptureButtonsAndTextDraft() {
    launch(resetCaptureShortcuts: true)
    snapshot("capture-dock-before-assertion")
    try? app.debugDescription.write(toFile: root + "/" + phase + "-capture-dock-hierarchy.txt", atomically: true, encoding: .utf8)
    let write = app.buttons["capture-shortcut-write"]
    XCTAssertTrue(write.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["capture-direct-voice"].exists)
    XCTAssertTrue(app.buttons["capture-shortcut-add"].exists)
    XCTAssertFalse(app.buttons["capture-write"].exists, "Text belongs inside the configured three-button dock")
    snapshot("capture-three-buttons")
    let editor = app.textViews["record-draft"]
    tapAndWait(write, for: editor)
    XCTAssertFalse(app.buttons["record-save"].isEnabled)
    let draft = "## SYNTHETIC writing\n\n**A thought** to keep\n- Original item"
    editor.tap(); editor.typeText(draft)
    XCTAssertTrue(app.buttons["record-save"].isEnabled)
    app.buttons["writing-format"].tap()
    app.buttons["Bold"].tap()
    XCTAssertEqual(editor.value as? String, draft + "****")
    app.buttons["writing-undo"].tap()
    XCTAssertEqual(editor.value as? String, draft, "One undo removes the formatting without changing the original words")
    app.buttons["writing-redo"].tap()
    XCTAssertEqual(editor.value as? String, draft + "****")
    app.buttons["writing-undo"].tap()
    XCTAssertTrue(app.buttons["record-attach"].isHittable)
    XCTAssertTrue(app.buttons["record-insert-image"].isHittable)
    XCTAssertTrue(app.buttons["record-insert-location"].isHittable)
    app.buttons["record-insert-location"].tap()
    let locate = app.buttons["Use current location"]
    XCTAssertTrue(locate.waitForExistence(timeout: 5))
    locate.tap()
    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let deny = system.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Don't Allow", "Don’t Allow")).firstMatch
    if deny.waitForExistence(timeout: 5) { deny.tap() }
    XCTAssertTrue(app.staticTexts["record-location-error"].waitForExistence(timeout: 25), "Denied/unavailable location offers recovery without losing writing")
    XCTAssertEqual(editor.value as? String, draft, "Location permission failure never changes the original")
    XCTAssertFalse(app.buttons["writing-source-mode"].exists, "One row keeps only writing controls, not a source toggle")
    XCTAssertTrue(app.buttons["writing-tag"].isHittable)
    app.buttons["writing-tag"].tap()
    XCTAssertEqual(editor.value as? String, draft + " #", "A tag after a word starts at a whitespace boundary")
    app.buttons["writing-undo"].tap()
    XCTAssertEqual(editor.value as? String, draft)
    snapshot("capture-text-editor")
    app.buttons["Close"].tap()
    app.terminate(); launch(requireFirstFixture: false)
    XCTAssertTrue(write.waitForExistence(timeout: 5))
    tapAndWait(write, for: editor)
    XCTAssertTrue((editor.value as? String ?? "").contains(draft))
    app.buttons["record-save"].tap()
    XCTAssertTrue(write.waitForExistence(timeout: 10))
    openSettingsHome()
    settingsControl("settings-capture").tap()
    XCTAssertTrue(app.navigationBars["Capture & voice"].waitForExistence(timeout: 5))
    let preview = settingsControl("capture-preview-0")
    XCTAssertTrue(app.descendants(matching: .any)["capture-preview-1"].exists)
    XCTAssertTrue(app.descendants(matching: .any)["capture-preview-2"].exists)
    preview.tap(); app.buttons["capture-choice-0-search"].tap()
    snapshot("capture-customized-buttons")
    app.buttons["Done"].tap()
    XCTAssertTrue(app.buttons["capture-shortcut-search"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["capture-write"].exists)
    app.terminate(); launch(requireFirstFixture: false)
    XCTAssertTrue(app.buttons["capture-shortcut-search"].waitForExistence(timeout: 8), "Custom shortcuts must survive relaunch without a fixture reset")
    XCTAssertFalse(write.exists)
    // The New note page exposes writing and recording even with a customized dock.
    app.buttons["workspace-menu"].tap()
    let newNote = app.buttons["workspace-menu-new-note"]
    XCTAssertTrue(newNote.waitForExistence(timeout: 5)); newNote.tap()
    let recording = app.buttons["workspace-menu-voice"]
    XCTAssertTrue(recording.waitForExistence(timeout: 5))
    XCTAssertTrue(recording.isHittable)
    let menuWrite = app.buttons["Write a note"]
    XCTAssertTrue(menuWrite.waitForExistence(timeout: 5)); menuWrite.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    app.buttons["Close"].tap()
    openSettingsHome()
    settingsControl("settings-capture").tap()
    XCTAssertTrue(app.navigationBars["Capture & voice"].waitForExistence(timeout: 5))
    let restore = app.buttons["Restore default shortcuts"]
    for _ in 0..<5 where !restore.isHittable { app.swipeUp() }
    restore.tap(); app.buttons["Done"].tap()
    XCTAssertTrue(write.waitForExistence(timeout: 8))
  }
  func testPRODUCT05CaptureRetriesAreIdempotent() async throws {
    let caption = "SYNTHETIC PRODUCT-05 one note " + UUID().uuidString
    let statusURL = URL(string: try XCTUnwrap(config["origin"] as? String) + "/qa/product05-status")!
    func status() async throws -> [String: Any] {
      let (data, response) = try await URLSession.shared.data(from: statusURL)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
      return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
    func waitForStatus(_ description: String, timeout: TimeInterval,
      where ready: ([String: Any]) -> Bool) async throws -> [String: Any] {
      let deadline = ProcessInfo.processInfo.systemUptime + timeout
      var result: [String: Any]
      repeat {
        result = try await status()
        if ready(result) { return result }
        try await Task.sleep(for: .milliseconds(250))
      } while ProcessInfo.processInfo.systemUptime < deadline
      try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]).write(
        to: URL(fileURLWithPath: root + "/product05-" + phase + "-timeout.json"), options: .atomic)
      throw NSError(domain: "InteractionAudit", code: 1, userInfo: [NSLocalizedDescriptionKey: description])
    }

    launch(requireFirstFixture: false, resetCaptureShortcuts: true, importPhoto: .captureRetry)
    openSettingsHome()
    settingsControl("settings-automations").tap()
    let feedback = app.switches["settings-capture-ai"]
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true AND hittable == true"), object: feedback)], timeout: 10)
    if feedback.value as? String != "1" {
      // The Form row's accessibility frame includes its label. Tap the switch itself.
      feedback.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
      let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "1"), object: feedback)
      if await XCTWaiter.fulfillment(of: [enabled], timeout: 6) != .completed {
        snapshot("product05-feedback-toggle")
        XCTFail("Enable the reply preference using the visible switch.")
      }
    }
    app.buttons["settings-done"].tap()
    control("product05", ["text": caption])
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]); control("product05", ["enabled": false]) }

    app.buttons["capture-shortcut-write"].tap()
    let editor = app.textViews["record-draft"]
    XCTAssertTrue(editor.waitForExistence(timeout: 8))
    XCTAssertTrue(app.descendants(matching: .any)["record-attached-photo-2"].firstMatch.waitForExistence(timeout: 8))
    editor.tap()
    editor.typeText(caption)
    app.buttons["record-save"].tap()
    let pending = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "pending-record-")).firstMatch
    XCTAssertTrue(pending.waitForExistence(timeout: 8))
    let id = String(pending.identifier.dropFirst("pending-record-".count))
    let before = try await status()
    XCTAssertEqual(before["ids"] as? [String], [])
    XCTAssertEqual(before["newAssets"] as? Int, 0)

    control("capture-gate", ["offline": false])
    _ = try await waitForStatus("The service must commit an upload before losing its first acknowledgment.", timeout: 20) { result in
      (result["attempts"] as? [[String: Any]])?.contains { ($0["scope"] as? String)?.hasPrefix("asset:") == true && ($0["dropped"] as? Int) == 1 } == true
    }
    control("capture-gate", ["offline": true])
    app.terminate()
    launch(requireFirstFixture: false)
    control("capture-gate", ["offline": false])
    let result = try await waitForStatus("Both originals, the note, and the analysis request must each replay after a lost acknowledgment.", timeout: 60) { value in
      let attempts = value["attempts"] as? [[String: Any]] ?? []
      let runs = value["runs"] as? [[String: Any]] ?? []
      return attempts.count == 4 && attempts.allSatisfy { ($0["attempts"] as? Int ?? 0) >= 2 }
        && runs.first?["status"] as? String == "complete"
    }
    XCTAssertTrue(app.descendants(matching: .any)["record-card-" + id].firstMatch.waitForExistence(timeout: 10))
    XCTAssertEqual(result["ids"] as? [String], [id])
    XCTAssertEqual(result["newAssets"] as? Int, 2)
    let assets = try XCTUnwrap(result["assets"] as? [String])
    XCTAssertEqual(assets.count, 2)
    XCTAssertEqual(Set(assets).count, 2)
    XCTAssertEqual((result["runs"] as? [[String: Any]])?.count, 1)
    XCTAssertEqual(result["creationReceipts"] as? Int, 1)
    XCTAssertEqual(result["providers"] as? Int, 1)
    let attempts = try XCTUnwrap(result["attempts"] as? [[String: Any]])
    for attempt in attempts {
      let keys = try XCTUnwrap(attempt["keys"] as? [String])
      XCTAssertEqual(keys.count, 1)
      XCTAssertFalse(try XCTUnwrap(keys.first).isEmpty)
      XCTAssertEqual(attempt["dropped"] as? Int, 1)
    }
    try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]).write(
      to: URL(fileURLWithPath: root + "/product05-" + phase + "-receipts.json"), options: .atomic)
  }

  func testPRODUCT07OfflineLocalSharing() async throws {
    launch(requireFirstFixture: false, observeLocalSharing: true)
    try revealExactReferenceCard("product07-original")
    let expected = "SYNTHETIC GET-366 LONG FIRST. " + String(repeating: "A calm place to keep an original thought. ", count: 65)
    let url = URL(string: try XCTUnwrap(config["origin"] as? String) + "/api/v1/config")!
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]) }
    do {
      _ = try await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 5))
      XCTFail("The note service must remain unreachable while sharing.")
    } catch let error as URLError {
      XCTAssertNotEqual(error.code, .cancelled)
    }

    app.buttons["record-more-" + firstID].tap()
    let share = app.buttons["record-focus-share"]
    XCTAssertTrue(share.waitForExistence(timeout: 5))
    share.tap()
    XCTAssertTrue(app.navigationBars["Share"].waitForExistence(timeout: 8))
    let destination = app.buttons["share-card-destination"]
    XCTAssertTrue(destination.waitForExistence(timeout: 8))
    destination.tap()
    let copy = app.buttons["Copy Text"].firstMatch
    XCTAssertTrue(copy.waitForExistence(timeout: 5))
    copy.tap()
    XCTAssertTrue(app.staticTexts["Text copied."].waitForExistence(timeout: 5))
    let events = try String(contentsOfFile: root + "/events-" + runName + ".jsonl", encoding: .utf8)
      .split(separator: "\n").map { try JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
    XCTAssertEqual(events.compactMap { $0 }.last { $0["event"] as? String == "share-pasteboard" }?["text"] as? String, expected)

    let export = app.buttons["share-card-export"]
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true AND hittable == true"), object: export)
    await fulfillment(of: [ready], timeout: 12)
    export.tap()
    let close = systemShareClose
    XCTAssertTrue(close.waitForExistence(timeout: 10))
    let png = try Data(contentsOf: URL(fileURLWithPath: root + "/share-" + runName + ".png"))
    XCTAssertEqual(Array(png.prefix(8)), [137, 80, 78, 71, 13, 10, 26, 10])
    let source = try XCTUnwrap(CGImageSourceCreateWithData(png as CFData, nil))
    let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    XCTAssertEqual(image.width, 1080)
    XCTAssertGreaterThan(image.height, 200)
    close.tap()
    guard close.waitForNonExistence(timeout: 6) else {
      snapshot("offline-system-share-still-present")
      XCTFail("The system share sheet must dismiss after tapping Close")
      return
    }

    destination.tap()
    let unavailable = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Public links unavailable")).firstMatch
    XCTAssertTrue(unavailable.waitForExistence(timeout: 5), "Share must explain why a public link cannot be generated.")
    snapshot("offline-share-options")
    XCTAssertFalse(unavailable.isEnabled, unavailable.debugDescription)
  }

  func testPRODUCT04CrossClientSync() async throws {
    let prefix = root + "/product04-" + phase + "-"
    let files = FileManager.default
    func waitForFile(_ name: String, timeout: TimeInterval) async {
      let present = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in files.fileExists(atPath: prefix + name) }, object: nil)
      await fulfillment(of: [present], timeout: timeout)
    }
    func readOutbox() throws -> [[String: Any]] {
      let bytes = try Data(contentsOf: URL(fileURLWithPath: prefix + "outbox.json"))
      return try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [[String: Any]])
    }
    func waitForCount(_ count: Int) async {
      let saved = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in (try? readOutbox().count) == count }, object: nil)
      await fulfillment(of: [saved], timeout: 10)
    }

    await waitForFile("desktop-ready.json", timeout: 40)
    try Data().write(to: URL(fileURLWithPath: prefix + "native-start.json"), options: .atomic)
    launch(resetCaptureShortcuts: true, offlineRecorder: true, product04: true)
    control("capture-gate", ["offline": true, "iosOnly": true])
    defer { control("capture-gate", ["offline": false]); try? files.removeItem(atPath: prefix + "import") }

    let writer = app.textViews["record-draft"]
    for number in 1...7 {
      if number == 5 { try Data().write(to: URL(fileURLWithPath: prefix + "import"), options: .atomic) }
      app.buttons["capture-shortcut-write"].tap()
      XCTAssertTrue(writer.waitForExistence(timeout: 8))
      if number >= 5 {
        XCTAssertTrue(app.descendants(matching: .any)["record-attached-photo-2"].firstMatch.waitForExistence(timeout: 8))
      }
      writer.tap()
      writer.typeText("SYNTHETIC PRODUCT-04 note \(number) #product04")
      app.buttons["record-save"].tap()
      XCTAssertTrue(writer.waitForNonExistence(timeout: 8))
      await waitForCount(number)
    }

    let finish = app.buttons["capture-voice-finish"]
    let choice = app.descendants(matching: .any)["voice-transcribe-choice"].firstMatch
    let ready = NSPredicate(format: "exists == true AND enabled == true AND hittable == true")
    for number in 8...10 {
      tapAndWait(app.buttons["capture-direct-voice"], for: finish)
      await fulfillment(of: [XCTNSPredicateExpectation(predicate: ready, object: finish)], timeout: 8)
      revealVoiceOptions()
      if choice.exists && choice.value as? String == "On" {
        choice.tap()
        XCTAssertEqual(choice.value as? String, "Off")
      }
      finish.tap()
      let saveDraft = app.buttons["voice-review-save"]
      XCTAssertTrue(saveDraft.waitForExistence(timeout: 8))
      saveDraft.tap()
      await waitForCount(number)
    }

    let captures = try readOutbox()
    XCTAssertEqual(captures.count, 10)
    XCTAssertEqual(Set(captures.compactMap { $0["id"] as? String }).count, 10)
    XCTAssertEqual(captures.compactMap { $0["kind"] as? String }.sorted(),
      ["audio", "audio", "audio", "image", "image", "image", "text", "text", "text", "text"])
    try JSONSerialization.data(withJSONObject: captures).write(to: URL(fileURLWithPath: prefix + "expected.json"), options: .atomic)
    await waitForFile("desktop-offline.json", timeout: 20)
    control("capture-gate", ["offline": false])
    await waitForFile("desktop-result.json", timeout: 80)
    let bytes = try Data(contentsOf: URL(fileURLWithPath: prefix + "desktop-result.json"))
    let result = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
    XCTAssertEqual(result["web"] as? Int, 10)
    XCTAssertEqual(result["mac"] as? Int, 10)
  }

  func testPRODUCT03OfflinePhotoCard() async throws {
    let caption = "SYNTHETIC PRODUCT-03 original " + UUID().uuidString
    let suffix = " edited offline"
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, importPhoto: .standard)
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]) }

    app.buttons["capture-shortcut-write"].tap()
    let writer = app.textViews["record-draft"]
    XCTAssertTrue(writer.waitForExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any)["record-attached-photo-2"].firstMatch.waitForExistence(timeout: 8))
    writer.tap()
    writer.typeText(caption)
    app.buttons["record-save"].tap()

    let prefix = "pending-record-"
    let local = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix)).firstMatch
    XCTAssertTrue(local.waitForExistence(timeout: 8))
    let id = String(local.identifier.dropFirst(prefix.count))
    XCTAssertNotNil(UUID(uuidString: id))
    let group = app.buttons["record-photo-group-" + id]
    XCTAssertTrue(group.waitForExistence(timeout: 8))
    waitLabel(group, "2 photos")
    let preview = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND label == %@",
      "record-image-" + id, "Image preview")).firstMatch
    XCTAssertTrue(preview.waitForExistence(timeout: 8))
    let more = app.buttons["record-more-" + id]
    more.tap()
    let editVisible = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      self.visibleMenuAction("Edit record") != nil
    }, object: nil)
    await fulfillment(of: [editVisible], timeout: 5)
    try XCTUnwrap(visibleMenuAction("Edit record"), "A saved offline photo card must expose Edit record").tap()

    let editor = app.textViews["record-edit-draft"]
    guard editor.waitForExistence(timeout: 5) else {
      snapshot("offline-photo-editor-missing")
      XCTFail("Editing the saved offline photo must open its original record editor")
      return
    }
    let remove = app.buttons["Remove photo 2"]
    XCTAssertTrue(remove.waitForExistence(timeout: 5))
    remove.tap()
    XCTAssertFalse(remove.exists)
    editor.tap()
    editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: caption.count) + caption + suffix)
    app.buttons["record-edit-save"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 6))
    let pending = app.descendants(matching: .any)[prefix + id].firstMatch
    XCTAssertTrue(pending.waitForExistence(timeout: 8))
    XCTAssertFalse(group.exists, "The current offline card must contain only the retained photo")
    XCTAssertTrue(preview.waitForExistence(timeout: 8))

    app.terminate()
    launch(requireFirstFixture: false)
    XCTAssertTrue(pending.waitForExistence(timeout: 8))
    XCTAssertTrue(preview.waitForExistence(timeout: 8))
    XCTAssertFalse(group.exists)
    let edited = caption + suffix
    XCTAssertTrue(pending.staticTexts[edited].exists)
    preview.tap()
    let viewer = app.navigationBars["Photo"]
    XCTAssertTrue(viewer.waitForExistence(timeout: 8), "The retained original opens after an offline restart")
    viewer.buttons["Done"].tap()
    XCTAssertTrue(viewer.waitForNonExistence(timeout: 5))
    let shareAction = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Share")).firstMatch
    tapAndWait(more, for: shareAction)
    let shareVisible = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      self.visibleMenuAction("Share") != nil
    }, object: nil)
    await fulfillment(of: [shareVisible], timeout: 5)
    try XCTUnwrap(visibleMenuAction("Share")).tap()
    let studio = app.navigationBars["Share"]
    XCTAssertTrue(studio.waitForExistence(timeout: 8))
    let shareImage = app.buttons["Share image"]
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true AND hittable == true"), object: shareImage)], timeout: 12)
    shareImage.tap()
    let close = systemShareClose
    XCTAssertTrue(close.waitForExistence(timeout: 10))
    close.tap()
    studio.buttons["Done"].tap()

    control("capture-gate", ["offline": false])
    let synced = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(synced.waitForExistence(timeout: 25))
    XCTAssertFalse(pending.exists)
    XCTAssertTrue(preview.waitForExistence(timeout: 8))

    let auth = try XCTUnwrap(JSONSerialization.jsonObject(with:
      Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))) as? [String: Any])
    let token = try XCTUnwrap(auth["access_token"] as? String)
    let origin = try XCTUnwrap(config["origin"] as? String)
    func read(_ route: String) async throws -> Data {
      var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/v1/" + route)))
      request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
      let (data, response) = try await URLSession.shared.data(for: request)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, route)
      return data
    }
    let records = "records/" + id
    let currentBytes = try await read(records)
    let detail = try XCTUnwrap(JSONSerialization.jsonObject(with: currentBytes) as? [String: Any])
    let record = try XCTUnwrap(detail["record"] as? [String: Any])
    XCTAssertEqual(record["id"] as? String, id)
    XCTAssertEqual(record["text"] as? String, edited)
    XCTAssertEqual(record["version"] as? Int, 2)
    let remaining = try XCTUnwrap(record["assets"] as? [[String: Any]])
    XCTAssertEqual(remaining.count, 1)
    let retainedID = try XCTUnwrap(remaining.first?["id"] as? String)
    let initialBytes = try await read(records + "/versions/1")
    let initial = try XCTUnwrap(JSONSerialization.jsonObject(with: initialBytes) as? [String: Any])
    let original = try XCTUnwrap(initial["record"] as? [String: Any])
    XCTAssertEqual(original["text"] as? String, caption)
    let originalAssets = try XCTUnwrap(original["assets"] as? [[String: Any]])
    XCTAssertEqual(originalAssets.count, 2)
    XCTAssertEqual(originalAssets.first?["id"] as? String, retainedID)
    for (asset, fixture) in zip(originalAssets, ["synthetic-image.png", "synthetic-portrait.png"]) {
      let assetID = try XCTUnwrap(asset["id"] as? String)
      let downloaded = try await read("assets/" + assetID)
      XCTAssertTrue(downloaded == (try Data(contentsOf: URL(fileURLWithPath: root + "/" + fixture))))
    }
    snapshot("offline-photo-card-synced")
  }

  func testRecentPhotoUsesWritingEditor() {
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, importPhoto: .recent)
    let editor = app.textViews["record-draft"]
    let add = app.buttons["capture-shortcut-add"]
    let recent = app.buttons["qa-recent"]
    let save = app.buttons["record-save"]
    let photo = app.descendants(matching: .any)["record-attached-photo"].firstMatch
    let note = "SYNTHETIC draft stays separate"
    app.buttons["capture-shortcut-write"].tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 8))
    editor.tap()
    editor.typeText(note)
    app.buttons["Close"].tap()
    tapAndWait(add, for: recent)
    tapAndWait(recent, for: app.buttons["writing-new"])
    snapshot("draft-choice")
    tapAndWait(app.buttons["writing-new"], for: editor)
    XCTAssertTrue(photo.waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["capture-edit-send"].exists)
    XCTAssertFalse((editor.value as? String ?? "").contains(note))
    XCTAssertTrue(app.buttons["writing-format"].isHittable)
    XCTAssertTrue(app.buttons["writing-tag"].isHittable)
    XCTAssertTrue(app.buttons["record-insert-location"].isHittable)
    XCTAssertTrue(save.isEnabled)
    let loaded = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      photo.frame.height > photo.frame.width
    }, object: photo)
    XCTAssertEqual(XCTWaiter.wait(for: [loaded], timeout: 6), .completed)
    snapshot("recent-portrait")
    editor.tap()
    editor.typeText("SYNTHETIC photo first")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    XCTAssertLessThan(photo.frame.height, 100)
    XCTAssertTrue(app.buttons["record-insert-image"].isHittable)
    snapshot("recent-typing")
    app.buttons["Remove photo 1"].tap()
    XCTAssertTrue(photo.waitForNonExistence(timeout: 5))
    XCTAssertEqual(editor.value as? String, "SYNTHETIC photo first")
    app.buttons["Close"].tap()
    tapAndWait(add, for: recent)
    tapAndWait(recent, for: app.buttons["writing-continue"])
    tapAndWait(app.buttons["writing-continue"], for: editor)
    XCTAssertEqual(editor.value as? String, "SYNTHETIC photo first")
    XCTAssertTrue(photo.waitForExistence(timeout: 5))
    save.tap()
    XCTAssertTrue(add.waitForExistence(timeout: 8))
    app.terminate()
    launch(requireFirstFixture: false)
    app.buttons["workspace-menu"].tap()
    let drafts = app.buttons["Unsent captures"]
    XCTAssertTrue(drafts.waitForExistence(timeout: 6))
    drafts.tap()
    tapAndWait(app.buttons.containing(.staticText, identifier: note).firstMatch, for: editor)
    XCTAssertEqual(editor.value as? String, note)
    XCTAssertFalse(photo.exists)
    snapshot("restored-text-only")
    save.tap()
  }

  func test50WritingWithAnImportedPhoto() async throws {
    let caption = "SYNTHETIC photo caption"
    control("capture-gate", ["hold": true, "texts": [caption, "SYNTHETIC unused capture sentinel"]])
    defer { control("share-photo", [:]) }
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, importPhoto: .standard)
    app.buttons["capture-shortcut-write"].tap()
    let editor = app.textViews["record-draft"]
    let photo = app.descendants(matching: .any)["record-attached-photo"].firstMatch
    let portrait = app.descendants(matching: .any)["record-attached-photo-2"].firstMatch
    let tools = app.buttons["record-insert-image"]
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertTrue(photo.waitForExistence(timeout: 8))
    XCTAssertTrue(portrait.waitForExistence(timeout: 8))
    editor.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    editor.typeText(caption)
    XCTAssertTrue(photo.isHittable)
    XCTAssertTrue(tools.isHittable)
    XCTAssertLessThanOrEqual(photo.frame.maxY, tools.frame.minY, "The attached image stays above the writing toolbar")
    XCTAssertLessThanOrEqual(tools.frame.maxY, app.keyboards.firstMatch.frame.minY + 1)
    XCTAssertEqual(editor.value as? String, "SYNTHETIC photo caption")
    snapshot("writing-with-photo-and-keyboard")
    app.buttons["record-save"].tap()
    XCTAssertTrue(app.buttons["capture-shortcut-write"].waitForExistence(timeout: 8))

    let pending = app.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier BEGINSWITH %@", "pending-record-")).firstMatch
    XCTAssertTrue(pending.waitForExistence(timeout: 8))
    let id = String(pending.identifier.dropFirst("pending-record-".count))
    let preview = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND label == %@",
      "record-image-" + id, "Image preview")).firstMatch
    let group = app.buttons["record-photo-group-" + id]
    XCTAssertTrue(group.waitForExistence(timeout: 5))
    waitLabel(group, "2 photos")
    XCTAssertTrue(preview.waitForExistence(timeout: 5), "The record shows its photo while its write is held")
    snapshot("saved-local-photo")
    let menu = app.buttons["record-more-" + id]
    menu.tap()
    let share = app.buttons["Share"]
    XCTAssertTrue(share.waitForExistence(timeout: 5), "A thumbnail must not steal the record menu's tap")
    share.tap()
    let export = app.buttons["share-card-export"]
    let photoReady = NSPredicate(format: "enabled == true AND label == %@", "Share image")
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: photoReady, object: export)], timeout: 8), .completed,
      "The device photo is exportable before the note exists on the service")
    snapshot("share-local-photo")
    app.terminate()
    launch(requireFirstFixture: false)
    XCTAssertTrue(app.descendants(matching: .any)["pending-record-" + id].firstMatch.waitForExistence(timeout: 8))
    XCTAssertTrue(preview.waitForExistence(timeout: 5), "Relaunch restores the local original")
    XCTAssertTrue(group.waitForExistence(timeout: 5))
    let statusURL = URL(string: (config["origin"] as! String) + "/qa/capture-status")!
    let (beforeBytes, _) = try await URLSession.shared.data(from: statusURL)
    let before = try XCTUnwrap(JSONSerialization.jsonObject(with: beforeBytes) as? [String: Any])
    XCTAssertGreaterThan(before["held"] as? Int ?? 0, 0)
    XCTAssertEqual((before["records"] as? [[String: String]])?.count, 0)
    control("share-photo", ["deviceCapture": true])
    control("capture-gate", ["hold": false])
    let confirmed = app.descendants(matching: .any)["record-card-" + id].firstMatch
    XCTAssertTrue(confirmed.waitForExistence(timeout: 15), "The same card ID appears after acknowledgement")
    XCTAssertFalse(pending.exists)
    XCTAssertTrue(preview.waitForExistence(timeout: 5), "The image stays available with the remote asset endpoint blocked")
    XCTAssertTrue(group.waitForExistence(timeout: 5))
    group.tap()
    waitLabel(group, "Collapse photos")
    let (afterBytes, _) = try await URLSession.shared.data(from: statusURL)
    let after = try XCTUnwrap(JSONSerialization.jsonObject(with: afterBytes) as? [String: Any])
    XCTAssertEqual((after["records"] as? [[String: String]])?.compactMap { $0["id"] }, [id])
    snapshot("synced-local-photo")
    control("share-photo", [:])
    app.terminate()
    verifySystemPhotoAppearsBeforeAcknowledgement()
  }

  private func verifySystemPhotoAppearsBeforeAcknowledgement() {
    let id = UUID().uuidString.lowercased()
    control("capture-gate", ["hold": true])
    launch(requireFirstFixture: false, systemJournal: true, systemShareID: id)
    let pending = app.descendants(matching: .any)["pending-record-" + id].firstMatch
    XCTAssertTrue(pending.waitForExistence(timeout: 8))
    let preview = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND label == %@",
      "record-image-" + id, "Image preview")).firstMatch
    XCTAssertTrue(preview.waitForExistence(timeout: 5), "The main timeline displays the app-group original before the server receipt")
    app.buttons["record-more-" + id].tap()
    app.buttons["Share"].tap()
    let export = app.buttons["share-card-export"]
    let photoReady = NSPredicate(format: "enabled == true AND label == %@", "Share image")
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: photoReady, object: export)], timeout: 8), .completed)
    snapshot("system-local-photo-share")
    app.terminate()
    launch(requireFirstFixture: false, systemJournal: true)
    XCTAssertTrue(pending.waitForExistence(timeout: 8))
    XCTAssertTrue(preview.waitForExistence(timeout: 5))
    control("capture-gate", ["hold": false])
    XCTAssertTrue(app.descendants(matching: .any)["record-card-" + id].firstMatch.waitForExistence(timeout: 15))
    XCTAssertFalse(pending.exists)
    XCTAssertTrue(preview.waitForExistence(timeout: 5))
  }

  func test52ScreenshotOffersShareFromFeedFocusAndOriginal() {
    let id = UUID().uuidString.lowercased()
    let caption = "SYNTHETIC screenshot share card."
    control("share-photo", ["id": id, "caption": caption])
    defer { control("share-photo", [:]) }
    launch(requireFirstFixture: false, screenshotEvent: true)
    let event = app.buttons["qa-screenshot-event"]
    let offer = app.buttons["screenshot-share-suggestion"]
    let shareBar = app.navigationBars["Share"]
    let export = app.buttons["share-card-export"]
    let sharedNote = app.images.matching(NSPredicate(format: "label == %@", caption)).firstMatch
    let menu = app.buttons["record-more-" + id]
    XCTAssertTrue(menu.waitForExistence(timeout: 10))
    tapAndWait(event, for: offer, from: menu)
    XCTAssertFalse(shareBar.exists, "A screenshot must wait for an explicit share action")
    snapshot("screenshot-share-suggestion")
    let choosesRecord = offer.label == "Share a note"
    if !choosesRecord { XCTAssertEqual(offer.label, "Share card") }
    offer.tap()
    if choosesRecord {
      let visibleNote = app.buttons[caption]
      XCTAssertTrue(visibleNote.waitForExistence(timeout: 3))
      visibleNote.tap()
    }
    XCTAssertTrue(export.waitForExistence(timeout: 5))
    XCTAssertTrue(sharedNote.waitForExistence(timeout: 5))
    shareBar.buttons["Done"].tap()
    menu.tap()
    let original = app.buttons["record-focus-original"]
    XCTAssertTrue(original.waitForExistence(timeout: 5))
    tapAndWait(event, for: offer, from: original)
    offer.tap()
    XCTAssertTrue(export.waitForExistence(timeout: 5))
    XCTAssertTrue(sharedNote.waitForExistence(timeout: 5))
    shareBar.buttons["Done"].tap()
    original.tap()
    let originalRecord = app.navigationBars["Original record"]
    XCTAssertTrue(originalRecord.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["record-detail-share"].isEnabled)
    tapAndWait(event, for: offer, from: originalRecord)
    offer.tap()
    XCTAssertTrue(export.waitForExistence(timeout: 5))
    XCTAssertTrue(sharedNote.waitForExistence(timeout: 5))
  }

  func test51ShareBeforePhotoLoadsAndReuseItAfterRelaunch() {
    let id = UUID().uuidString.lowercased()
    control("share-photo", ["id": id])
    defer { control("share-photo", [:]) }
    func openShare() {
      let menu = app.buttons["record-more-" + id]
      XCTAssertTrue(menu.waitForExistence(timeout: 12))
      let share = app.buttons["record-focus-share"]
      tapAndWait(menu, for: share)
      share.tap()
      XCTAssertTrue(app.navigationBars["Share"].waitForExistence(timeout: 5))
    }
    let export = app.buttons["share-card-export"]
    launch(requireFirstFixture: false)
    openShare()
    let textReady = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true AND label == %@", "Share text-only card"), object: export)
    XCTAssertEqual(XCTWaiter.wait(for: [textReady], timeout: 4), .completed, "Text export works without a response from the photo endpoint")
    let unavailable = app.staticTexts["share-card-photos-unavailable"]
    XCTAssertTrue(unavailable.waitForExistence(timeout: 6), "The cold photo wait has a deadline")
    XCTAssertTrue(export.isEnabled, "A failed photo leaves the rendered text card available")
    snapshot("share-photo-unavailable")
    control("share-photo", [:])
    app.buttons["Retry photos"].tap()
    let photoReady = NSPredicate(format: "enabled == true AND label == %@", "Share image")
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: photoReady, object: export)], timeout: 8), .completed)
    snapshot("share-photo-recovered")
    verifySocialShareDestinations()
    app.terminate()
    // Re-block the same endpoint after the app has persisted its preview.
    control("share-photo", ["reopen": id])
    launch(requireFirstFixture: false)
    openShare()
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: photoReady, object: export)], timeout: 12), .completed,
      "A previously loaded preview must render from disk while its endpoint is still held")
    snapshot("share-previously-loaded-photo")
  }


  private func verifySocialShareDestinations() {
    let destination = app.buttons["share-card-destination"]
    let primary = app.buttons["share-card-export"]
    XCTAssertTrue(destination.waitForExistence(timeout: 5))
    for (platform, actionPrefix) in [("小红书", "Save"), ("WeChat", "Share"), ("Threads", "Share"), ("即刻", "Save")] {
      destination.tap()
      let choice = app.buttons[platform]
      XCTAssertTrue(choice.waitForExistence(timeout: 5), platform)
      choice.tap()
      let expected = NSPredicate(format: "label BEGINSWITH %@", actionPrefix)
      XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: expected, object: primary)], timeout: 8), .completed)
      XCTAssertTrue(app.navigationBars["Share"].exists)
      if platform == "WeChat" {
        XCTAssertTrue(primary.wait(for: \.isEnabled, toEqual: true, timeout: 8))
        primary.tap()
        let close = systemShareClose
        XCTAssertTrue(app.staticTexts["Save Image"].waitForExistence(timeout: 15))
        XCTAssertTrue(close.wait(for: \.isHittable, toEqual: true, timeout: 12))
        // iOS may replace the initial placeholder header while loading the thumbnail.
        _ = close.wait(for: \.label, toEqual: "Close", timeout: 15)
        snapshot("wechat-image-sheet")
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 15), "Dismiss the system image sheet")
        XCTAssertTrue(primary.wait(for: \.isHittable, toEqual: true, timeout: 12))
        app.buttons["Copy as Quote"].tap()
        XCTAssertTrue(app.staticTexts["Quote copied. Paste it into your WeChat chat."].waitForExistence(timeout: 5))
        snapshot("wechat-quote")
      }
    }
    destination.tap()
    app.buttons["Any App"].tap()
  }

  private func serviceRecord(_ id: String, version: Int? = nil) async throws -> [String: Any] {
    let auth = try XCTUnwrap(JSONSerialization.jsonObject(with:
      Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))) as? [String: Any])
    let token = try XCTUnwrap(auth["access_token"] as? String)
    let origin = try XCTUnwrap(config["origin"] as? String)
    let suffix = version.map { "/versions/" + String($0) } ?? ""
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/v1/records/" + id + suffix)))
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    let (bytes, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    let result = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
    return try XCTUnwrap(result["record"] as? [String: Any])
  }

  private func historyControl(_ id: String) -> XCUIElement {
    let control = app.buttons[id].firstMatch
    for _ in 0..<8 {
      if control.exists, control.isHittable { return control }
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.76, dy: 0.79))
      let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.76, dy: 0.35))
      start.press(forDuration: 0.05, thenDragTo: end)
    }
    XCTAssertTrue(control.isHittable, "Reach the selected historical version")
    return control
  }

  private func compareWords(_ id: String, layer: String) {
    tapAndWait(app.buttons["record-more-" + id], for: app.buttons["record-focus-original"])
    tapAndWait(app.buttons["record-focus-original"], for: app.buttons["record-detail-share"])
    let compare = app.buttons["record-history-compare-" + layer]
    let version = historyControl("record-history-1")
    snapshot("history-" + layer + "-versions")
    tapAndWait(version, for: compare)
    let confirm = app.buttons["word-restore-confirm"]
    tapAndWait(historyControl("record-history-compare-" + layer), for: confirm)
    let earlier = app.staticTexts["word-restore-earlier"]
    let current = app.staticTexts["word-restore-current"]
    XCTAssertTrue(earlier.waitForExistence(timeout: 6))
    let prefix = layer == "text" ? "SYNTHETIC handwritten " : "SYNTHETIC voice "
    XCTAssertEqual(earlier.label, prefix + "A")
    XCTAssertEqual(current.label, prefix + "B")
    XCTAssertGreaterThanOrEqual(confirm.frame.height, 44)
    snapshot("history-" + layer + "-review")
  }

  func testRestoreSpeechAndWritingSeparatelyFromTheSameRecording() async throws {
    let id = UUID().uuidString.lowercased()
    control("voice-edit-note", ["id":id, "history":true])
    launch(requireFirstFixture: false)
    let original = try await serviceRecord(id)
    let audio = try XCTUnwrap((original["assets"] as? [[String:Any]])?.first?["id"] as? String)
    XCTAssertEqual(original["version"] as? Int, 3)
    for layer in ["transcript", "text"] {
      compareWords(id, layer: layer)
      let version = layer == "transcript" ? 4 : 5
      let confirm = app.buttons["word-restore-confirm"]
      confirm.tap()
      XCTAssertTrue(confirm.waitForNonExistence(timeout: 15))
      let done = app.buttons["Done"].firstMatch
      XCTAssertTrue(done.waitForExistence(timeout: 6))
      let current = try await serviceRecord(id)
      let meta = try XCTUnwrap(current["meta"] as? [String:Any])
      XCTAssertEqual(current["version"] as? Int, version)
      XCTAssertEqual((current["assets"] as? [[String:Any]])?.first?["id"] as? String, audio)
      XCTAssertEqual(current["text"] as? String, layer == "transcript" ? "SYNTHETIC handwritten B" : "SYNTHETIC handwritten A")
      XCTAssertEqual((meta["transcript"] as? [String:Any])?["text"] as? String, "SYNTHETIC voice A")
      let marker = try XCTUnwrap(meta[layer + "_restoration"] as? [String:Any])
      XCTAssertEqual(marker["from_version"] as? Int, 1)
      XCTAssertEqual(marker["to_version"] as? Int, version)
      snapshot("history-" + layer + "-confirmed")
      tapAndWait(done, for: app.buttons["record-more-" + id])
    }
    let retained = try await serviceRecord(id, version: 3)
    XCTAssertEqual(retained["text"] as? String, "SYNTHETIC handwritten B")
    let prior = (retained["meta"] as? [String:Any])?["transcript"] as? [String:Any]
    XCTAssertEqual(prior?["text"] as? String, "SYNTHETIC voice B")
  }

  func testHistoryComparisonCanCloseWithoutChangingWordsAtAccessibilitySize() async throws {
    let id = UUID().uuidString.lowercased()
    control("voice-edit-note", ["id":id, "history":true])
    launch(reduced: true, dark: true, accessibility: true, requireFirstFixture: false)
    compareWords(id, layer: "transcript")
    snapshot("history-reduced-dark-large")
    tapAndWait(app.buttons["Cancel"], for: app.buttons["word-restore-confirm"], toAppear: false)
    let unchanged = try await serviceRecord(id)
    XCTAssertEqual(unchanged["version"] as? Int, 3)
  }

  func testOfflineCityWalkRestoresVoicePhotosAndEditsTogether() async throws {
    try await restoreOfflineWalk(clearingPreviews: false)
  }

  func testClearingPreviewsKeepsAnOfflineRecordingPhotosAndEdits() async throws {
    try await restoreOfflineWalk(clearingPreviews: true)
  }

  private func restoreOfflineWalk(clearingPreviews: Bool) async throws {
    let photoID = UUID().uuidString.lowercased()
    let first = "SYNTHETIC walk", middle = "SYNTHETIC cafe", latest = "SYNTHETIC courtyard"
    control("share-photo", ["id": photoID, "caption": first])
    control("share-photo", [:])
    defer {
      control("shared-voice-gate", ["hold": false])
      control("capture-gate", ["offline": false])
    }
    let (audioID, providerBefore) = try await saveFreshOfflineVoice(alongside: photoID)
    editWhileDisconnected(photoID, from: first, to: middle, addPhoto: true)
    editWhileDisconnected(photoID, from: middle, to: latest)
    if clearingPreviews {
      openSettingsHome()
      settingsControl("settings-devices").tap()
      let clear = settingsControl("settings-clear-previews")
      XCTAssertTrue(clear.waitForExistence(timeout: 6))
      snapshot("preview-storage-offline")
      clear.tap()
      let confirm = app.buttons["settings-confirm-clear-previews"].firstMatch
      if confirm.waitForExistence(timeout: 3) { confirm.tap() }
      else { app.sheets.buttons["Clear photo previews"].firstMatch.tap() }
      let done = app.descendants(matching: .any)["settings-previews-cleared"].firstMatch
      XCTAssertTrue(done.waitForExistence(timeout: 6))
      snapshot("preview-storage-cleared")
      app.buttons["settings-done"].tap()
    }
    app.terminate()
    launch(requireFirstFixture: false, offlineRecorder: true)
    let voice = app.descendants(matching: .any)["pending-record-" + audioID].firstMatch
    let photos = app.descendants(matching: .any)["pending-record-" + photoID].firstMatch
    XCTAssertTrue(voice.waitForExistence(timeout: 10))
    XCTAssertTrue(photos.waitForExistence(timeout: 10))
    XCTAssertTrue(photos.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", latest)).firstMatch.exists)
    XCTAssertTrue(voice.staticTexts["record-timestamp-" + audioID].exists)
    XCTAssertTrue(photos.staticTexts["record-timestamp-" + photoID].exists)
    snapshot("walk-reopened-offline")
    if clearingPreviews {
      assertOfflineVoicePlayback(in: voice)
      voice.buttons["voice-play"].firstMatch.tap()
    }
    let search = app.textFields["record-search-query"]
    tapAndWait(app.buttons["workspace-search"], for: search)
    search.tap()
    search.typeText("courtyard")
    let hits = app.buttons.matching(identifier: "record-search-hit-" + photoID)
    XCTAssertTrue(hits.firstMatch.waitForExistence(timeout: 6))
    XCTAssertEqual(hits.count, 1)
    XCTAssertTrue(hits.firstMatch.label.contains("Not synced yet"))
    snapshot("walk-local-search")
    app.buttons["record-search-done"].tap()
    XCTAssertTrue(voice.waitForExistence(timeout: 6))
    let before = try await sharedVoiceStatus()
    XCTAssertEqual(before["provider"] as? Int, providerBefore)

    // Lift the network failure without foregrounding, refreshing or tapping Retry.
    control("shared-voice-gate", ["hold": false])
    control("capture-gate", ["offline": false])
    let syncedVoice = app.descendants(matching: .any)["record-card-" + audioID].firstMatch
    let syncedPhotos = app.descendants(matching: .any)["record-card-" + photoID].firstMatch
    XCTAssertTrue(syncedVoice.waitForExistence(timeout: 30))
    XCTAssertTrue(syncedPhotos.waitForExistence(timeout: 30))
    XCTAssertTrue(syncedVoice.staticTexts["SYNTHETIC shared recognized words."].waitForExistence(timeout: 30))
    XCTAssertTrue(syncedPhotos.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", latest)).firstMatch.waitForExistence(timeout: 8))
    XCTAssertFalse(voice.exists || photos.exists)
    snapshot("walk-both-synced")

    // Read the actual shared service independently of the app's local store.
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["provider"] as? Int, providerBefore + 1)
    try await assertSyncedVoiceBytes(recordID: audioID, fixtureName: "SYNTHETIC-offline-original-445.m4a", expectTranscription: true)
    let original = try await serviceRecord(photoID, version: 1)
    let current = try await serviceRecord(photoID)
    XCTAssertEqual(original["text"] as? String, first)
    XCTAssertEqual(current["text"] as? String, latest)
    XCTAssertEqual(current["captured_at"] as? String, try XCTUnwrap(original["captured_at"] as? String))
    let oldAssets = try XCTUnwrap(original["assets"] as? [[String: Any]])
    let newAssets = try XCTUnwrap(current["assets"] as? [[String: Any]])
    XCTAssertEqual(oldAssets.count, 1)
    XCTAssertEqual(newAssets.count, 2)
    XCTAssertEqual(newAssets.first?["id"] as? String, try XCTUnwrap(oldAssets.first?["id"] as? String))
    XCTAssertEqual(newAssets.last?["filename"] as? String, "synthetic-portrait.png")
  }

  private func beginEdgeEdit(photos: Int, unavailable: Bool = false) -> String {
    let id = UUID().uuidString.lowercased()
    control("share-photo", ["id": id, "caption": "S", "count": photos, "unavailable": unavailable])
    if !unavailable { control("share-photo", [:]) }
    launch(requireFirstFixture: false, editPhoto: true)
    let menu = app.buttons["record-more-" + id]
    XCTAssertTrue(menu.waitForExistence(timeout: 12))
    let edit = app.buttons["record-focus-edit"]
    tapAndWait(menu, for: edit)
    edit.tap()
    XCTAssertTrue(app.textViews["record-edit-draft"].waitForExistence(timeout: 6))
    return id
  }

  private func waitForEdgeEdit(_ id: String) async throws -> [String: Any] {
    let deadline = Date().addingTimeInterval(30)
    var current = try await serviceRecord(id)
    while current["version"] as? Int == 1, Date() < deadline {
      try await Task.sleep(for: .milliseconds(250))
      current = try await serviceRecord(id)
    }
    XCTAssertEqual(current["version"] as? Int, 2)
    return current
  }

  func testPendingChatIndicatorStaysBesideShortText() async throws {
    launch(requireFirstFixture: false)
    conversation()
    let input = app.textViews["message-draft"]
    let text = "Hi again?"
    let oldIDs = Set(try await syntheticSavedMessages().compactMap { $0["id"] as? String })
    replaceChatDraft(input, with: text)
    control("capture-gate", ["hold": true, "messages": true])
    defer { control("capture-gate", [:]) }
    app.buttons["message-send"].tap()
    let indicator = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'pending-chat-status-'")).firstMatch
    XCTAssertTrue(indicator.waitForExistence(timeout: 8))
    let words = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    XCTAssertTrue(words.waitForExistence(timeout: 5))
    let start = words.frame
    snapshot("chat-waiting")
    XCTAssertLessThanOrEqual(indicator.frame.maxX, words.frame.minX)
    XCTAssertLessThan(abs(indicator.frame.midY - words.frame.midY), 8)
    XCTAssertGreaterThan(indicator.frame.minX, app.frame.midX)
    control("capture-gate", [:])
    XCTAssertTrue(indicator.waitForNonExistence(timeout: 12))
    XCTAssertTrue(words.waitForExistence(timeout: 5))
    // This shared conversation adds a quoted note on receipt. Its wider frame
    // moves the text left, but must not reflow the short message itself.
    XCTAssertEqual(words.frame.width, start.width, accuracy: 1)
    XCTAssertEqual(words.frame.height, start.height, accuracy: 1)
    let originals = try await syntheticSavedMessages().filter {
      !oldIDs.contains($0["id"] as? String ?? "") && $0["role"] as? String == "user"
    }
    XCTAssertEqual(originals.count, 1)
    XCTAssertEqual(originals.first?["text"] as? String, text)
    snapshot("chat-accepted")
  }

  private func checkSwitcherCover(_ expected: Bool) throws {
    let count = try currentRunEvents().filter { $0["event"] as? String == "private-preview" }.count
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 6) || app.state == .runningBackgroundSuspended)
    app.activate()
    let events = try currentRunEvents().filter { $0["event"] as? String == "private-preview" }
    XCTAssertGreaterThan(events.count, count)
    XCTAssertEqual(events.last?["covered"] as? Bool, expected)
  }

  private func changeSwitcherPrivacy(from initial: Bool) {
    let settings = app.buttons["workspace-menu-settings"]
    tapAndWait(app.buttons["workspace-menu"], for: settings)
    let home = app.navigationBars["Settings"]
    tapAndWait(settings, for: home, from: settings)
    let toggle = app.switches["privacy-hide-switcher-preview"].firstMatch
    tapAndWait(settingsControl("settings-privacy"), for: toggle, from: home)
    XCTAssertEqual(toggle.value as? String, initial ? "1" : "0")
    if !initial { snapshot("switcher-default") }
    // A long simulated tap can enter thumb tracking on a busy device.
    // Slide the thumb to its destination within the trailing switch.
    let trailing = toggle.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
    let off = trailing.withOffset(CGVector(dx: -56, dy: 0))
    let on = trailing.withOffset(CGVector(dx: -24, dy: 0))
    (initial ? on : off).press(forDuration: 0.2, thenDragTo: initial ? off : on)
    let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", initial ? "0" : "1"), object: toggle)
    XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: 6), .completed)
    if !initial { snapshot("switcher-enabled") }
    tapAndWait(app.buttons["settings-done"], for: toggle, toAppear: false)
    XCTAssertTrue(app.buttons["workspace-menu"].waitForExistence(timeout: 8))
  }

  func testBackgroundPreviewCoversPresentedEditorAndKeepsTheDraft() throws {
    launch(requireFirstFixture: false, resetSwitcherPreview: true)
    try checkSwitcherCover(false)
    changeSwitcherPrivacy(from: false)
    try checkSwitcherCover(true)
    // beginEdgeEdit launches a new process. Only the saved choice can protect it.
    app.terminate()
    _ = beginEdgeEdit(photos: 1)
    let editor = app.textViews["record-edit-draft"]
    editor.tap()
    editor.typeText("ynthetic local words")
    let original = try XCTUnwrap(editor.value as? String)
    let device = XCUIDevice.shared
    let previous = device.appearance
    defer { device.appearance = previous }
    for dark in [false, true] {
      device.appearance = dark ? .dark : .light
      let count = try currentRunEvents().filter { $0["event"] as? String == "private-preview" }.count
      XCUIDevice.shared.press(.home)
      XCTAssertTrue(app.wait(for: .runningBackground, timeout: 6) || app.state == .runningBackgroundSuspended)
      app.activate()
      XCTAssertTrue(editor.waitForExistence(timeout: 6))
      let events = try currentRunEvents().filter { $0["event"] as? String == "private-preview" }
      XCTAssertGreaterThan(events.count, count)
      let evidence = try XCTUnwrap(events.last)
      for field in ["opaque", "full", "separate", "artwork"] { XCTAssertEqual(evidence[field] as? Bool, true, field) }
      let all = try currentRunEvents()
      let background = try XCTUnwrap(all.lastIndex { $0["event"] as? String == "private-preview" })
      let active = all.dropFirst(background + 1).first { $0["event"] as? String == "private-preview-return" }
      XCTAssertEqual(active?["uncovered"] as? Bool, true, "The privacy layer was removed on activation")
      XCTAssertEqual(editor.value as? String, original)
      XCTAssertTrue(editor.isHittable)
      let style = dark ? "dark" : "light"
      XCTAssertTrue(FileManager.default.fileExists(atPath: root + "/" + phase + "-privacy-" + style + ".png"))
    }
    // Tapping a focused insertion point again opens the system edit menu.
    if !app.keyboards.firstMatch.waitForExistence(timeout: 3) { editor.tap() }
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 6))
    editor.typeText("42")
    let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", "42"), object: editor)
    XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: 6), .completed)
    snapshot("background-private-editor-return")
    app.terminate()
    launch(requireFirstFixture: false)
    changeSwitcherPrivacy(from: true)
    try checkSwitcherCover(false)
  }

  func testSyncReportContainsNoOriginalOrDeviceIdentity() async throws {
    let (id, _) = try await saveFreshOfflineVoice()
    defer { control("capture-gate", ["offline": false]) }
    let waiting = openSyncNote(id)
    XCTAssertTrue(waiting.label.contains("7:25"))
    let contents = app.staticTexts["sync-report-contents"]
    func read() -> String {
      let entry = settingsControl("sync-report-preview")
      tapAndWait(entry, for: contents)
      XCTAssertTrue(app.buttons["sync-report-share"].exists)
      let text = contents.label
      XCTAssertTrue(text.hasPrefix("Tormie Sync 1"))
      XCTAssertTrue(text.contains("delivery."))
      XCTAssertFalse(text.localizedCaseInsensitiveContains(id))
      XCTAssertFalse(text.localizedCaseInsensitiveContains("SYNTHETIC"))
      for row in text.components(separatedBy: "\n") {
        if row.hasPrefix("generated ") || row.hasPrefix("last_sync ") {
          let value = String(row.drop(while: { $0 != " " }).dropFirst())
          XCTAssertNotNil(ISO8601DateFormatter().date(from: value))
          XCTAssertNotNil(value.range(of: #"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$"#, options: .regularExpression))
        } else { XCTAssertFalse(row.contains("7:25")) }
      }
      XCTAssertFalse(text.contains("http"))
      XCTAssertFalse(text.contains("@"))
      return text
    }
    let initial = read()
    snapshot("private-report-preview")
    tapAndWait(app.buttons["sync-report-close"], for: contents, toAppear: false)
    let next = read()
    XCTAssertNotEqual(initial.split(separator: "\n").dropFirst().first, next.split(separator: "\n").dropFirst().first)
    tapAndWait(app.buttons["sync-report-close"], for: contents, toAppear: false)
    XCTAssertTrue(waiting.exists)
  }

  func testPhotoViewerDoesNotEndTheEditorCheckpoint() async throws {
    let id = beginEdgeEdit(photos: 1)
    let photo = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH %@ AND label == %@", "record-edit-photo-", "Image preview")).firstMatch
    XCTAssertTrue(photo.waitForExistence(timeout: 8))
    photo.coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.68)).tap()
    XCTAssertTrue(app.navigationBars["Photo"].waitForExistence(timeout: 6))
    app.buttons["Done"].tap()
    XCTAssertTrue(app.navigationBars["Photo"].waitForNonExistence(timeout: 6))
    let editor = app.textViews["record-edit-draft"]
    editor.tap()
    editor.typeText("ynthetic words after preview")
    let caption = try XCTUnwrap(editor.value as? String)
    XCTAssertTrue(caption.contains("after preview"))
    XCUIDevice.shared.press(.home)
    app.terminate()
    launch(requireFirstFixture: false, editPhoto: true)
    let menu = app.buttons["record-more-" + id]
    XCTAssertTrue(menu.waitForExistence(timeout: 12))
    menu.tap()
    tapAndWait(app.buttons["record-focus-edit"], for: editor)
    XCTAssertTrue(app.descendants(matching: .any)["record-edit-recovered"].firstMatch.waitForExistence(timeout: 6))
    XCTAssertEqual(editor.value as? String, caption)
    XCTAssertTrue(photo.waitForExistence(timeout: 8))
    snapshot("edit-draft-after-photo")
    let original = try await serviceRecord(id)
    XCTAssertEqual(original["version"] as? Int, 1)
    XCTAssertEqual(original["text"] as? String, "S")
  }

  func testEmptyNoteRestoresOriginalTextWithoutDiscarding() async throws {
    let id = beginEdgeEdit(photos: 0)
    let editor = app.textViews["record-edit-draft"]
    editor.tap()
    editor.typeText(XCUIKeyboardKey.delete.rawValue)
    let restore = app.buttons["record-edit-restore-text"]
    XCTAssertTrue(restore.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["record-edit-save"].isEnabled)
    XCTAssertTrue(app.staticTexts["record-edit-guidance"].exists)
    snapshot("edit-empty-text")
    restore.tap()
    XCTAssertEqual(editor.value as? String, "S")
    XCTAssertFalse(restore.exists)
    XCTAssertFalse(app.buttons["record-edit-save"].isEnabled)
    let original = try await serviceRecord(id)
    XCTAssertEqual(original["version"] as? Int, 1)
  }

  func testMissingPhotoCanStayWhileClearingCaptionOffline() async throws {
    defer {
      control("share-photo", [:])
      control("capture-gate", ["offline": false])
    }
    let id = beginEdgeEdit(photos: 1, unavailable: true)
    let hint = app.staticTexts["record-edit-guidance"]
    XCTAssertTrue(hint.waitForExistence(timeout: 10))
    XCTAssertTrue(hint.label.contains("Preview unavailable"))
    snapshot("edit-photo-unavailable")
    control("capture-gate", ["offline": true, "iosOnly": true])
    let editor = app.textViews["record-edit-draft"]
    editor.tap()
    editor.typeText(XCUIKeyboardKey.delete.rawValue)
    let save = app.buttons["record-edit-save"]
    XCTAssertTrue(save.isEnabled)
    app.buttons["Remove photo 1"].tap()
    let undo = app.buttons["record-edit-restore-photo"]
    XCTAssertTrue(undo.waitForExistence(timeout: 5))
    XCTAssertFalse(save.isEnabled)
    snapshot("edit-photo-restore")
    undo.tap()
    XCTAssertTrue(save.isEnabled)
    save.tap()
    XCTAssertTrue(app.navigationBars["Edit record"].waitForNonExistence(timeout: 10))
    let before = try await serviceRecord(id)
    XCTAssertEqual(before["version"] as? Int, 1)
    let original = try XCTUnwrap((before["assets"] as? [[String: Any]])?.first?["id"] as? String)
    control("share-photo", [:])
    control("capture-gate", ["offline": false])
    let after = try await waitForEdgeEdit(id)
    XCTAssertEqual(after["text"] as? String, "")
    XCTAssertEqual((after["assets"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, [original])
  }

  func testFullPhotoRailKeepsWritingDuringReplacement() async throws {
    let id = beginEdgeEdit(photos: 9)
    let picker = app.buttons["record-insert-image"]
    let editor = app.textViews["record-edit-draft"]
    editor.tap()
    editor.typeText("ynthetic revised text")
    XCTAssertFalse(picker.isEnabled)
    XCTAssertTrue(app.buttons["record-attach"].isEnabled)
    XCTAssertEqual(app.staticTexts["record-edit-guidance"].label, "Remove a photo to add another.")
    snapshot("edit-nine-photos")
    app.buttons["Remove photo 1"].tap()
    XCTAssertTrue(picker.isEnabled)
    picker.tap()
    XCTAssertTrue(app.buttons["Remove synthetic-portrait.png"].waitForExistence(timeout: 8))
    XCTAssertEqual(editor.value as? String, "Synthetic revised text")
    XCTAssertFalse(picker.isEnabled)
    app.buttons["record-edit-save"].tap()
    XCTAssertTrue(app.navigationBars["Edit record"].waitForNonExistence(timeout: 10))
    let after = try await waitForEdgeEdit(id)
    let before = try await serviceRecord(id, version: 1)
    let initial = try XCTUnwrap(before["assets"] as? [[String: Any]])
    let final = try XCTUnwrap(after["assets"] as? [[String: Any]])
    XCTAssertEqual(after["text"] as? String, "Synthetic revised text")
    XCTAssertEqual(final.count, 9)
    XCTAssertEqual(final.dropLast().compactMap { $0["id"] as? String }, initial.dropFirst().compactMap { $0["id"] as? String })
    XCTAssertEqual(final.last?["filename"] as? String, "synthetic-portrait.png")
  }

  func test53RecordEditorCanAddPhotosToTheSameVersionedNote() async throws {
    let id = UUID().uuidString.lowercased()
    control("share-photo", ["id": id, "caption": "SYNTHETIC photo edit original."])
    control("share-photo", [:])
    launch(requireFirstFixture: false, editPhoto: true)
    let menu = app.buttons["record-more-" + id]
    XCTAssertTrue(menu.waitForExistence(timeout: 10))
    menu.tap()
    let edit = app.buttons["record-focus-edit"]
    XCTAssertTrue(edit.waitForExistence(timeout: 5))
    edit.tap()
    let insert = app.buttons["record-insert-image"]
    let save = app.buttons["record-edit-save"]
    XCTAssertTrue(insert.waitForExistence(timeout: 5))
    XCTAssertTrue(insert.isEnabled)
    insert.tap()
    let staged = app.buttons["Remove synthetic-portrait.png"]
    XCTAssertTrue(staged.waitForExistence(timeout: 8))
    let editor = app.textViews["record-edit-draft"]
    editor.tap()
    editor.typeText(" Revised.")
    snapshot("edit-record-staged-photo")
    save.tap()
    XCTAssertTrue(app.navigationBars["Edit record"].waitForNonExistence(timeout: 12))

    let latest = try await serviceRecord(id)
    let original = try await serviceRecord(id, version: 1)
    let latestAssets = try XCTUnwrap(latest["assets"] as? [[String: Any]])
    let originalAssets = try XCTUnwrap(original["assets"] as? [[String: Any]])
    XCTAssertEqual(latest["version"] as? Int, 2)
    XCTAssertTrue((latest["text"] as? String)?.contains("Revised.") == true)
    XCTAssertEqual(original["text"] as? String, "SYNTHETIC photo edit original.")
    XCTAssertEqual(latestAssets.count, 2)
    XCTAssertEqual(originalAssets.count, 1)
    XCTAssertEqual(latestAssets.first?["id"] as? String, originalAssets.first?["id"] as? String)
    XCTAssertEqual(latestAssets.last?["filename"] as? String, "synthetic-portrait.png")
  }

  func test54RecordingReviewEditsAndDiscardsTheLocalDraft() async throws {
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, systemJournal: true, recordingDraft: true)
    let voice = app.buttons["capture-direct-voice"]
    XCTAssertTrue(voice.waitForExistence(timeout: 8))
    voice.tap()
    let editor = app.textViews["recording-draft-text"]
    XCTAssertTrue(editor.waitForExistence(timeout: 8))
    XCTAssertTrue((editor.value as? String)?.contains("明天上午去看展") == true)
    XCTAssertFalse(app.buttons["recording-draft-transcribe"].exists)
    XCTAssertFalse(app.buttons["Save to Notes"].exists)
    XCTAssertFalse(app.buttons["writing-format"].exists)
    snapshot("recording-review-preview")
    app.buttons["recording-draft-edit-transcript"].tap()
    let format = app.buttons["writing-format"]
    XCTAssertTrue(format.waitForExistence(timeout: 5))
    for id in ["writing-tag", "writing-undo", "writing-redo"] {
      XCTAssertTrue(app.buttons[id].exists, id)
    }
    XCTAssertFalse(app.buttons["writing-source-mode"].exists)
    editor.typeText("\nFriday - ")
    format.tap()
    app.buttons["Bold"].tap()
    editor.typeText("Design review")
    XCTAssertTrue((editor.value as? String)?.contains("**Design review**") == true)
    snapshot("recording-review-editing")
    app.buttons["recording-draft-hide-keyboard"].tap()
    XCTAssertTrue(format.waitForNonExistence(timeout: 5))
    XCTAssertTrue((editor.value as? String)?.contains("Friday") == true)
    snapshot("recording-review-transcript")

    let event = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "recording-draft-fixture" })
    let path = try XCTUnwrap(event["url"] as? String)
    let id = try XCTUnwrap(event["id"] as? String)
    XCTAssertTrue(FileManager.default.fileExists(atPath: path))
    let manifest = URL(fileURLWithPath: path).deletingPathExtension().appendingPathExtension("json")
    let draft = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
    let payload = try XCTUnwrap(draft["voice"] as? [String: Any])
    XCTAssertTrue((payload["onDeviceText"] as? String)?.contains("**Design review**") == true)
    XCTAssertEqual(payload["reviewed"] as? Bool, true)
    XCTAssertNil(draft["preview"])
    app.buttons["recording-draft-options"].tap()
    app.buttons["system-recording-discard"].tap()
    app.alerts.buttons["Discard recording"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
    XCTAssertFalse(FileManager.default.fileExists(atPath: path))

    let auth = try XCTUnwrap(JSONSerialization.jsonObject(with:
      Data(contentsOf: URL(fileURLWithPath: root + "/synthetic-auth.json"))) as? [String: Any])
    let token = try XCTUnwrap(auth["access_token"] as? String)
    let origin = try XCTUnwrap(config["origin"] as? String)
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/v1/records/" + id)))
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    let (_, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 404)
  }

  func testShareRecoversTheSecondOriginalWithoutReplacingWriting() throws {
    app.launchEnvironment = ["TORMIE_QA_RUN": runName, "TORMIE_QA_SYSTEM_JOURNAL": "1", "TORMIE_QA_SHARE": "1"]
    app.launch()
    let note = app.textViews["share-annotation"]
    let save = app.buttons["share-save"]
    XCTAssertTrue(note.waitForExistence(timeout: 12))
    note.tap()
    note.typeText("Synthetic caption")
    let retry = app.buttons["share-provider-retry"]
    XCTAssertTrue(retry.waitForExistence(timeout: 12))
    XCTAssertFalse(save.isEnabled)
    XCTAssertEqual(note.value as? String, "Synthetic caption")
    XCTAssertTrue(app.buttons["share-provider-replace"].exists)
    snapshot("share-cloud-retry")
    if !retry.isHittable { app.swipeUp() }
    retry.tap()
    let source = app.textViews["share-source"]
    XCTAssertTrue(source.waitForExistence(timeout: 12))
    XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: true, timeout: 6))
    XCTAssertEqual(source.value as? String, "Synthetic source description")
    XCTAssertEqual(note.value as? String, "Synthetic caption")
    snapshot("share-originals-ready")
    save.tap()
    let result = app.staticTexts["qa-share-result"]
    XCTAssertTrue(result.waitForExistence(timeout: 10))
    XCTAssertEqual(result.label, "One share, three ordered originals, caption preserved")
  }

  func testWriterKeepsOneRecordingAndTheLatestWordsWhileOffline() async throws {
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, systemJournal: true, recordingDraft: true)
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]) }
    let editor = app.textViews["record-draft"]
    tapAndWait(app.buttons["capture-shortcut-write"], for: editor)
    let words = "SYNTHETIC morning walk"
    let addition = " by the canal"
    editor.tap()
    editor.typeText(words)
    let attach = app.buttons["record-attach-voice"]
    let review = app.textViews["recording-draft-text"]
    tapAndWait(attach, for: review)
    let event = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "recording-draft-fixture" })
    let url = URL(fileURLWithPath: try XCTUnwrap(event["url"] as? String))
    let manifest = url.deletingPathExtension().appendingPathExtension("json")
    let bytes = try Data(contentsOf: url)
    snapshot("writing-voice-review")
    app.buttons["recording-draft-options"].tap()
    app.buttons["Keep as draft"].tap()
    let resume = app.buttons["writing-voice-review"]
    XCTAssertTrue(resume.waitForExistence(timeout: 6))
    XCTAssertFalse(app.buttons["record-save"].isEnabled)
    XCTAssertEqual(editor.value as? String, words)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    editor.typeText(addition)
    snapshot("writing-voice-minimized")
    tapAndWait(resume, for: review)
    XCTAssertEqual(try currentRunEvents().filter { $0["event"] as? String == "recording-draft-fixture" }.count, 1)
    let remove = app.buttons["writing-voice-remove"]
    tapAndWait(app.buttons["system-recording-save"], for: remove)
    XCTAssertEqual(editor.value as? String, words + addition)
    XCTAssertTrue(remove.isHittable)
    XCTAssertTrue(app.buttons["record-save"].isEnabled)
    XCTAssertFalse(attach.exists)
    let staged = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
    XCTAssertEqual(staged["phase"] as? String, "staged")
    XCTAssertEqual(try Data(contentsOf: url), bytes)
    snapshot("writing-voice-attached")
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(remove.waitForExistence(timeout: 8))
    XCTAssertEqual(editor.value as? String, words + addition)
    XCTAssertFalse(review.exists)
  }

  func testRecordingDraftSurvivesImmediateBackgroundAndOfflineReopen() async throws {
    launch(requireFirstFixture: false, resetCaptureShortcuts: true, systemJournal: true, recordingDraft: true)
    let editor = app.textViews["recording-draft-text"]
    tapAndWait(app.buttons["capture-direct-voice"], for: editor)
    let saved = app.descendants(matching: .any)["recording-draft-checkpoint"].firstMatch
    XCTAssertFalse(saved.exists, "A provisional preview is not a saved edit")
    let event = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "recording-draft-fixture" })
    let id = try XCTUnwrap(event["id"] as? String)
    let audio = URL(fileURLWithPath: try XCTUnwrap(event["url"] as? String))
    let manifest = audio.deletingPathExtension().appendingPathExtension("json")
    let original = try Data(contentsOf: audio)
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]) }
    let baseline = try await sharedVoiceStatus()
    tapAndWait(app.buttons["recording-draft-edit-transcript"], for: app.buttons["writing-format"])
    editor.typeText("\nSynthetic Friday edit")
    XCTAssertTrue(saved.waitForExistence(timeout: 6))
    snapshot("recording-draft-local")
    editor.typeText(" 5917")
    XCUIDevice.shared.press(.home)
    let onDisk = NSPredicate { _, _ in
      guard let bytes = try? Data(contentsOf: manifest),
        let row = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
        let voice = row["voice"] as? [String: Any], let words = voice["onDeviceText"] as? String
      else { return false }
      return words.contains("5917") && voice["reviewed"] as? Bool == true && row["phase"] as? String == "ready"
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: onDisk, object: nil)], timeout: 6)
    app.terminate()
    launch(reduced: true, large: true, dark: true, requireFirstFixture: false, systemJournal: true)
    let recordings = app.buttons["workspace-menu-recordings"]
    tapAndWait(app.buttons["workspace-menu"], for: recordings, atCenter: true)
    let review = app.buttons["review-recording-" + id]
    tapAndWait(recordings, for: review)
    tapAndWait(review, for: editor)
    XCTAssertTrue(saved.waitForExistence(timeout: 6))
    XCTAssertTrue((editor.value as? String)?.contains("Friday edit") == true)
    XCTAssertTrue((editor.value as? String)?.contains("5917") == true)
    XCTAssertFalse(app.buttons["recording-draft-keep-preview"].exists)
    XCTAssertEqual(try Data(contentsOf: audio), original)
    snapshot("recording-draft-restored")
    control("capture-gate", ["offline": false])
    app.terminate()
    launch(requireFirstFixture: false, systemJournal: true)
    tapAndWait(app.buttons["workspace-menu"], for: recordings, atCenter: true)
    tapAndWait(recordings, for: review)
    tapAndWait(review, for: editor)
    let after = try await sharedVoiceStatus()
    XCTAssertEqual(after["provider"] as? Int, baseline["provider"] as? Int)
    XCTAssertEqual(after["offline_uploads"] as? Int, baseline["offline_uploads"] as? Int)
    XCTAssertEqual(try Data(contentsOf: audio), original)
    let row = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
    XCTAssertEqual(row["phase"] as? String, "ready")
    app.buttons["recording-draft-options"].tap()
    app.buttons["system-recording-discard"].tap()
    app.alerts.buttons["Discard recording"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 6))
  }

  func testInterruptedOriginalIsOfferedAfterColdLaunch() async throws {
    try Data().write(to: URL(fileURLWithPath: root + "/seed-interrupted-voice"))
    launch(requireFirstFixture: false, systemJournal: true)
    let written = NSPredicate { _, _ in
      (try? self.currentRunEvents())?.contains { $0["event"] as? String == "interrupted-original" } == true
    }
    await fulfillment(of: [XCTNSPredicateExpectation(predicate: written, object: nil)], timeout: 10)
    let event = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "interrupted-original" })
    let id = try XCTUnwrap(event["id"] as? String)
    let audio = URL(fileURLWithPath: try XCTUnwrap(event["url"] as? String))
    let manifest = audio.deletingPathExtension().appendingPathExtension("json")
    let before = try Data(contentsOf: audio)
    let original = try Data(contentsOf: manifest)
    XCTAssertFalse(before.isEmpty)
    app.terminate()
    let status = try await sharedVoiceStatus()
    control("capture-gate", ["offline": true])
    defer { control("capture-gate", ["offline": false]) }
    launch(requireFirstFixture: false, systemJournal: true)
    let recordings = app.buttons["workspace-menu-recordings"]
    tapAndWait(app.buttons["workspace-menu"], for: recordings, atCenter: true)
    let review = app.buttons["review-recording-" + id]
    tapAndWait(recordings, for: review)
    XCTAssertEqual(try Data(contentsOf: manifest), original)
    snapshot("interrupted-recording-found")
    let save = app.buttons["system-recording-save"]
    tapAndWait(review, for: save)
    assertOfflineVoicePlayback(in: app)
    XCTAssertEqual(try Data(contentsOf: audio), before)
    snapshot("interrupted-recording-recovered")
    let held = try await sharedVoiceStatus()
    XCTAssertEqual(held["offline_uploads"] as? Int, 0)
    XCTAssertEqual(held["provider"] as? Int, status["provider"] as? Int)
    save.tap()
    XCTAssertTrue(save.waitForNonExistence(timeout: 10))
    let receipt = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
    XCTAssertEqual(receipt["phase"] as? String, "staged")
    XCTAssertEqual(try Data(contentsOf: audio), before)
  }

  func testOfflineRecordingStorageFailureKeepsReviewAndOriginal() throws {
    launch(reduced: true, requireFirstFixture: false, resetCaptureShortcuts: true,
      systemJournal: true, recordingDraft: true)
    let editor = app.textViews["recording-draft-text"]
    tapAndWait(app.buttons["capture-direct-voice"], for: editor)
    let words = try XCTUnwrap(editor.value as? String)
    let event = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "recording-draft-fixture" })
    let original = URL(fileURLWithPath: try XCTUnwrap(event["url"] as? String))
    let before = try Data(contentsOf: original)
    let manifest = original.deletingPathExtension().appendingPathExtension("json")
    let block = original.deletingPathExtension().appendingPathExtension("qa-full")
    try Data().write(to: block)
    defer { try? FileManager.default.removeItem(at: block) }
    let done = app.buttons["system-recording-save"]
    let share = app.buttons["voice-review-share-original"]
    tapAndWait(app.buttons["recording-draft-keep-preview"], for: share)
    done.tap()
    XCTAssertTrue(share.isHittable)
    XCTAssertEqual(editor.value as? String, words)
    XCTAssertEqual(try Data(contentsOf: original), before)
    let held = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
    XCTAssertEqual(held["phase"] as? String, "ready")
    XCTAssertNil(held["voice"])
    snapshot("recording-review-no-space")
    try FileManager.default.removeItem(at: block)
    done.tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 8))
    let saved = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
    XCTAssertEqual(saved["phase"] as? String, "staged")
    XCTAssertEqual((saved["voice"] as? [String: Any])?["onDeviceText"] as? String, words)
    XCTAssertEqual(try Data(contentsOf: original), before)
  }

  func test56RecordingPreviewRequiresAnExplicitChoice() throws {
    for accept in [false, true] {
      launch(reduced: accept, requireFirstFixture: false, resetCaptureShortcuts: true,
        systemJournal: true, recordingDraft: true)
      let voice = app.buttons["capture-direct-voice"]
      XCTAssertTrue(voice.waitForExistence(timeout: 8))
      voice.tap()
      let editor = app.textViews["recording-draft-text"]
      XCTAssertTrue(editor.waitForExistence(timeout: 8))
      let keep = app.buttons["recording-draft-keep-preview"]
      XCTAssertTrue(keep.waitForExistence(timeout: 5))
      let text = try XCTUnwrap(editor.value as? String)
      XCTAssertTrue(text.contains("明天上午去看展"))
      let event = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "recording-draft-fixture" })
      let original = URL(fileURLWithPath: try XCTUnwrap(event["url"] as? String))
      let bytes = try Data(contentsOf: original)
      let manifest = original.deletingPathExtension().appendingPathExtension("json")
      if accept {
        keep.tap()
        XCTAssertTrue(keep.waitForNonExistence(timeout: 5))
        XCTAssertEqual(editor.value as? String, text)
        XCTAssertEqual(app.keyboards.count, 0)
        snapshot("recording-review-accepted")
      }
      app.buttons["system-recording-save"].tap()
      XCTAssertTrue(editor.waitForNonExistence(timeout: 8))
      let draft = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
      XCTAssertEqual(draft["phase"] as? String, "staged")
      let voiceData = draft["voice"] as? [String: Any]
      XCTAssertEqual(voiceData?["onDeviceText"] as? String, accept ? text : nil)
      XCTAssertEqual(voiceData?["reviewed"] as? Bool == true, accept)
      XCTAssertNotEqual(voiceData?["transcribe"] as? Bool, true)
      XCTAssertEqual(try Data(contentsOf: original), bytes)
      app.terminate()
    }
  }

  func test55RecordingReviewFinishesWhileEditing() throws {
    launch(large: true, dark: true, requireFirstFixture: false, resetCaptureShortcuts: true,
      systemJournal: true, recordingDraft: true)
    let voice = app.buttons["capture-direct-voice"]
    XCTAssertTrue(voice.waitForExistence(timeout: 8))
    voice.tap()
    let editor = app.textViews["recording-draft-text"]
    XCTAssertTrue(editor.waitForExistence(timeout: 8))
    let event = try XCTUnwrap(currentRunEvents().last { $0["event"] as? String == "recording-draft-fixture" })
    let audio = URL(fileURLWithPath: try XCTUnwrap(event["url"] as? String))
    let original = try Data(contentsOf: audio)
    snapshot("recording-review-dark")
    editor.tap()
    XCTAssertTrue(app.buttons["writing-format"].waitForExistence(timeout: 5))
    editor.typeText("Updated")
    app.buttons["system-recording-save"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 8))
    let manifest = audio.deletingPathExtension().appendingPathExtension("json")
    let draft = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
    let payload = try XCTUnwrap(draft["voice"] as? [String: Any])
    XCTAssertEqual(draft["phase"] as? String, "staged")
    XCTAssertTrue((payload["onDeviceText"] as? String)?.contains("Updated") == true)
    XCTAssertEqual(payload["transcribe"] as? Bool, false)
    XCTAssertEqual(try Data(contentsOf: audio), original)
  }

  func test52SavedPhotoStaysVisibleDuringEditAndPlaceIsOptionalInShare() {
    let id = UUID().uuidString.lowercased()
    control("share-photo", ["id": id, "withPlace": true])
    control("share-photo", [:])
    launch(requireFirstFixture: false)
    let menu = app.buttons["record-more-" + id]
    XCTAssertTrue(menu.waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Synthetic City · North District"].exists)
    menu.tap()
    let edit = app.buttons["record-focus-edit"]
    XCTAssertTrue(edit.waitForExistence(timeout: 5))
    edit.tap()
    XCTAssertTrue(app.navigationBars["Edit record"].waitForExistence(timeout: 5))
    let photo = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH %@ AND label == %@", "record-edit-photo-", "Image preview")).firstMatch
    XCTAssertTrue(photo.waitForExistence(timeout: 8))
    let caption = app.textViews["record-edit-draft"]
    XCTAssertTrue(caption.waitForExistence(timeout: 5))
    let format = app.buttons["writing-format"]
    XCTAssertTrue(format.isHittable)
    XCTAssertGreaterThan(format.frame.minY, caption.frame.midY, "Both writing screens keep formatting tools below the text")
    XCTAssertFalse(app.buttons["writing-source-mode"].exists)
    XCTAssertTrue(app.buttons["writing-tag"].isHittable)
    XCTAssertEqual(format.frame.minY, app.buttons["writing-tag"].frame.minY, accuracy: 1, "Writing tools stay on one row")
    XCTAssertEqual(format.frame.minY, app.buttons["writing-undo"].frame.minY, accuracy: 1)
    let original = caption.value as? String
    XCTAssertFalse(app.buttons["record-edit-save"].isEnabled, "Opening the toolbar does not create a change")
    caption.tap()
    caption.typeText(" Edited.")
    XCTAssertTrue(photo.isHittable)
    snapshot("saved-photo-caption-edit")
    app.buttons["record-edit-save"].tap()
    XCTAssertTrue(app.navigationBars["Edit record"].waitForNonExistence(timeout: 8))
    let saved = app.descendants(matching: .any)["record-card-" + id].firstMatch
    let savedCaption = saved.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Edited.")).firstMatch
    XCTAssertTrue(savedCaption.waitForExistence(timeout: 8))
    menu.tap()
    app.buttons["record-focus-share"].tap()
    let export = app.buttons["share-card-export"]
    XCTAssertTrue(export.waitForExistence(timeout: 5))
    app.buttons["share-card-customize"].tap()
    let place = app.switches["share-card-include-location"]
    let content = app.scrollViews["share-card-content"]
    for _ in 0..<5 where !place.isHittable { content.swipeUp() }
    XCTAssertTrue(place.isHittable)
    XCTAssertEqual(place.value as? String, "0")
    place.tap()
    XCTAssertEqual(place.value as? String, "1")
    let rendered = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "enabled == true AND label == %@", "Share image"), object: export)
    XCTAssertEqual(XCTWaiter.wait(for: [rendered], timeout: 10), .completed)
    snapshot("saved-place-option")
    let preview = app.descendants(matching: .any)["share-card-preview"].firstMatch
    for _ in 0..<5 where !preview.isHittable { content.swipeDown() }
    snapshot("saved-place-share-preview")
  }
}
