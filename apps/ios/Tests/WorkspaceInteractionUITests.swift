import XCTest

/// Opt-in simulator UI acceptance against a separate synthetic service. Never
/// configure this runner with an imported archive or an owner's private account.
final class WorkspaceInteractionUITests: XCTestCase {
  override func setUp() {
    super.setUp()
    continueAfterFailure = false
    addUIInterruptionMonitor(withDescription: "Known synthetic fixture prompts") { alert in
      if alert.staticTexts["Save Password?"].exists, alert.buttons["Not Now"].exists {
        alert.buttons["Not Now"].tap(); return true
      }
      // Some simulator runtimes re-prompt despite the Photos pregrant. This
      // navigation-only flow explicitly exercises denial; image picking has
      // its own device acceptance gate. Never rely on XCTest's default handler.
      if alert.label == "“Tormie” would like full access to your Photo Library.",
        alert.buttons["Don’t Allow"].exists {
        alert.buttons["Don’t Allow"].tap(); return true
      }
      XCTFail("Unexpected system alert in the synthetic fixture: \(alert.label)")
      return false
    }
  }
  private func workspace() -> XCUIApplication {
    let app = XCUIApplication(bundleIdentifier: "com.tormie.prototype")
    app.launchEnvironment["TORMIE_SERVICE_URL"] = "http://127.0.0.1:4197"
    app.launch()
    // Cold simulator launches and session restoration can take longer than a
    // fixed short check before either the sign-in form or a restored workspace
    // exists. Wait for whichever appears first instead of skipping sign-in.
    let email = app.textFields["auth-email"]
    let entrance = app.buttons["Continue with email"]
    let records = pageButton(app, "Records")
    let ready = NSPredicate { _, _ in email.exists || entrance.exists || records.exists }
    let appeared = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: nil)], timeout: 20)
    if appeared != .completed {
      retainFailure(app)
      XCTFail("Sign-in form or restored workspace did not appear within 20 seconds")
      return app
    }
    // A restored session proves offline first and can be rejected by the
    // refresh that follows moments later. A workspace that disappears is not
    // a restored workspace; fall through to the sign-in entrance instead.
    if records.exists {
      let expired = NSPredicate { _, _ in !records.exists }
      let left = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: expired, object: nil)], timeout: 2)
      if left != .completed { return app }
    }
    let form = NSPredicate { _, _ in email.exists || entrance.exists }
    let signIn = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: form, object: nil)], timeout: 15)
    if signIn != .completed {
      retainFailure(app)
      XCTFail("Sign-in form did not appear after the restored session ended")
      return app
    }
    if entrance.exists && entrance.isHittable {
      entrance.tap()
    }
    // Email-only fixtures show the form directly; provider-enabled services
    // offer the email entrance first. Both paths use the real sign-in form.
    if email.waitForExistence(timeout: 15) {
      // A restored fixture can lose first responder as its stale session
      // finishes expiring. Reacquire the field if the keyboard never opened.
      XCTAssertTrue(email.wait(for: \.isHittable, toEqual: true, timeout: 10))
      email.tap()
      if !app.keyboards.firstMatch.waitForExistence(timeout: 3) { email.tap() }
      // Use the form's Next and Go actions. The password suggestion bar
      // can cover the next field in portrait, especially on a stale session.
      email.typeText("fluid-simulator@example.invalid\n")
      let password = app.secureTextFields["auth-password"]
      password.typeText("synthetic-fluid-preview\n")
      // iOS can present this after the workspace has already appeared. Handle
      // only the synthetic credential offer; unexpected system alerts fail.
      // Password AutoFill owns a separate SafariViewService window, rather
      // than a SpringBoard alert. It can cover a successful first navigation.
      let credentials = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
      let later = credentials.buttons["Not Now"]
      if later.waitForExistence(timeout: 5), credentials.staticTexts["Save Password?"].exists {
        later.tap()
      } else {
        // iOS 26 can expose this offer inside the app after sign-in.
        // Only dismiss the paired actions immediately following fixture login.
        let decline = app.buttons["Not Now"]
        if decline.waitForExistence(timeout: 3), app.buttons["Save"].exists {
          decline.tap()
        }
      }
    }
    XCTAssertTrue(pageButton(app, "Records").waitForExistence(timeout: 15))
    return app
  }
  private func pageButton(_ app: XCUIApplication, _ page: String) -> XCUIElement {
    app.buttons[page == "Records" ? "workspace-page-notes" : "workspace-page-chat"]
  }
  private func openAgentSpace(_ app: XCUIApplication) {
    XCTAssertTrue(app.buttons["workspace-menu"].wait(for: \.isHittable, toEqual: true, timeout: 10))
    app.buttons["workspace-menu"].tap()
    app.buttons["workspace-menu-agent"].tap()
  }
  private func drag(_ app: XCUIApplication, _ start: CGVector, _ end: CGVector) {
    app.coordinate(withNormalizedOffset: start).press(forDuration: 0.05,
      thenDragTo: app.coordinate(withNormalizedOffset: end))
  }
  private func expectPage(_ app: XCUIApplication, _ value: String) {
    let selected = NSPredicate { object, _ in (object as? XCUIElement)?.isSelected == true }
    let settled = XCTNSPredicateExpectation(predicate: selected, object: pageButton(app, value))
    let result = XCTWaiter.wait(for: [settled], timeout: 4)
    if result != .completed { retainFailure(app) }
    XCTAssertEqual(result, .completed, "Expected page: \(value)")
  }
  private func retainFailure(_ app: XCUIApplication) {
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.lifetime = .keepAlways; add(screenshot)
    let hierarchy = XCTAttachment(string: app.debugDescription)
    hierarchy.lifetime = .keepAlways; add(hierarchy)
  }
  private func focusComposer(_ field: XCUIElement, app: XCUIApplication) {
    field.tap()
    let ready = app.keyboards.firstMatch.waitForExistence(timeout: 3)
    if !ready { retainFailure(app) }
    XCTAssertTrue(ready, "The software keyboard must appear before the next input or paging action")
  }
  private func expectDraft(_ expected: String, field: XCUIElement, app: XCUIApplication) {
    let actual = field.value as? String
    if actual != expected {
      retainFailure(app)
    }
    XCTAssertEqual(actual, expected)
  }
  func testReadingAndInteractivePaging() {
    let app = workspace()
    expectPage(app, "Records")
    // Native touch gestures exercise the scroll phase callback as well as offset.
    drag(app, CGVector(dx: 0.5, dy: 0.8), CGVector(dx: 0.5, dy: 0.3))
    // ReadingChromeState collapses the header while moving into older Notes.
    let switcher = pageButton(app, "Conversation")
    XCTAssertTrue(switcher.wait(for: \.isHittable, toEqual: false, timeout: 4), "Reading older notes hides the switch")
    drag(app, CGVector(dx: 0.5, dy: 0.3), CGVector(dx: 0.5, dy: 0.7))
    XCTAssertTrue(pageButton(app, "Records").waitForExistence(timeout: 4))
    XCTAssertTrue(switcher.wait(for: \.isHittable, toEqual: true, timeout: 4),
      "Reversing the scroll restores the interactive switch")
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
    XCTAssertTrue(pageButton(app, "Records").waitForExistence(timeout: 4))
  }
  func testLibraryMemory() {
    let app = workspace()
    let menu = app.buttons["workspace-menu"]
    XCTAssertTrue(menu.waitForExistence(timeout: 15))
    // A late system prompt can cover the menu after the feed is visible.
    // Resolve only the fixture's password offer. A tap also drives the
    // existing XCTest interruption monitor for a newly arriving alert.
    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    if !menu.isHittable {
      for host in [system, XCUIApplication(bundleIdentifier: "com.apple.SafariViewService"), app] {
        if host.staticTexts["Save Password?"].exists, host.buttons["Not Now"].exists {
          host.buttons["Not Now"].tap()
          break
        }
      }
    }
    menu.tap()
    let library = app.buttons["workspace-library"]
    XCTAssertTrue(library.waitForExistence(timeout: 10))
    library.tap()
    let destination = app.buttons["library-personal-memory"]
    XCTAssertTrue(destination.waitForExistence(timeout: 15))
    destination.tap()
    let add = app.buttons["Add memory"]
    XCTAssertTrue(add.waitForExistence(timeout: 10))
    add.tap()
    // SwiftUI exposes a multiline TextField as a text view on some runtimes.
    let field = app.descendants(matching: .any).matching(
      NSPredicate(format: "elementType IN %@", [XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue])
    ).firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap()
    field.typeText("Start travel stories with a map.")
    app.buttons["Save"].tap()
    let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Start travel stories with a map.")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts["Now"].exists)
    XCTAssertTrue(app.buttons["Share"].exists)
    let proof = XCTAttachment(screenshot: app.screenshot())
    proof.name = "Library Memory"
    proof.lifetime = .keepAlways
    self.add(proof)
    row.tap()
    let forget = app.buttons["Forget"].firstMatch
    XCTAssertTrue(forget.waitForExistence(timeout: 10))
    forget.tap()
    let confirm = app.sheets.buttons["Forget"].firstMatch
    XCTAssertTrue(confirm.waitForExistence(timeout: 5))
    confirm.tap()
    XCTAssertTrue(app.staticTexts["What would you like Tormie to remember next time?"].waitForExistence(timeout: 10))
  }

  func testWorkspaceMenuDestinations() {
    let app = workspace()
    let menu = app.buttons["workspace-menu"]
    let settings = app.buttons["workspace-menu-settings"]
    let chat = app.buttons["workspace-menu-chat"]
    let notes = app.buttons["workspace-menu-notes"]
    func openMenu() {
      XCTAssertTrue(menu.wait(for: \.isHittable, toEqual: true, timeout: 5))
      menu.tap()
      XCTAssertTrue(settings.wait(for: \.isHittable, toEqual: true, timeout: 5))
      XCTAssertEqual(settings.label, "Settings")
      XCTAssertFalse(app.buttons["Refresh"].exists)
      XCTAssertFalse(app.buttons["workspace-menu-sync"].exists)
    }
    openMenu()
    XCTAssertEqual(chat.label, "Chat")
    XCTAssertFalse(notes.exists)
    XCTAssertFalse(app.buttons["workspace-menu-search"].exists)
    for id in ["workspace-menu-chat", "workspace-library", "workspace-places", "workspace-menu-new-note",
               "workspace-trash", "workspace-menu-agent", "workspace-menu-settings"] {
      let button = app.buttons[id]
      XCTAssertTrue(button.isHittable, id)
      XCTAssertGreaterThanOrEqual(button.frame.height, 44, id)
    }
    for (id, title) in [("workspace-library", "Library"), ("workspace-places", "Places"), ("workspace-trash", "Trash")] {
      app.buttons[id].tap()
      let bar = app.navigationBars[title]
      XCTAssertTrue(bar.waitForExistence(timeout: 5))
      let close = bar.buttons["Close"]
      XCTAssertTrue(close.isHittable)
      XCTAssertLessThan(close.frame.midX, bar.frame.midX)
      if title == "Library" {
        XCTAssertTrue(app.textFields["library-search"].exists)
        bar.buttons["library-settings"].tap()
        let settings = app.navigationBars["Organization settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        settings.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(close.wait(for: \.isHittable, toEqual: true, timeout: 5))
      }
      close.tap()
      expectPage(app, "Records")
      openMenu()
    }
    app.buttons["workspace-menu-new-note"].tap()
    let newNote = app.navigationBars["New note"]
    XCTAssertTrue(newNote.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["workspace-menu-voice"].isHittable)
    XCTAssertTrue(app.buttons["Write a note"].isHittable)
    newNote.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(chat.wait(for: \.isHittable, toEqual: true, timeout: 5))
    chat.tap()
    expectPage(app, "Conversation")
    let composer = app.descendants(matching: .any)["message-draft"].firstMatch
    XCTAssertTrue(composer.waitForExistence(timeout: 5))
    focusComposer(composer, app: app)
    openMenu()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    XCTAssertEqual(notes.label, "Notes")
    XCTAssertFalse(chat.exists)
    XCTAssertTrue(app.buttons["workspace-menu-search"].isHittable)
    XCTAssertFalse(app.buttons["conversation-setup"].exists, "The synthetic service has AI disabled")
    settings.tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    app.buttons["settings-done"].tap()
    expectPage(app, "Conversation")
    openMenu()
    notes.tap()
    expectPage(app, "Records")
  }
  func testSearchControlTargetsAndFilterRemoval() {
    let app = workspace()
    app.buttons["workspace-search"].tap()
    let field = app.textFields["record-search-query"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText("Garden")
    let close = app.buttons["record-search-done"]
    let filters = app.buttons["record-search-filters"]
    for button in [close, filters] {
      XCTAssertTrue(button.isHittable)
      XCTAssertGreaterThanOrEqual(button.frame.height, 44)
      XCTAssertGreaterThanOrEqual(button.frame.width, 44)
      XCTAssertFalse(button.frame.intersects(field.frame))
    }
    filters.tap()
    let tag = app.textFields["record-search-filter-tag"]
    XCTAssertTrue(tag.waitForExistence(timeout: 5))
    tag.tap()
    tag.typeText("Travel")
    app.buttons["record-search-apply-filters"].tap()
    let clear = app.buttons["record-search-clear-tag"]
    XCTAssertTrue(clear.wait(for: \.isHittable, toEqual: true, timeout: 5))
    clear.tap()
    XCTAssertTrue(clear.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Garden")
    close.tap()
    expectPage(app, "Records")
  }

  func testAgentSpaceAndAccountSettingsRemainDistinct() {
    let app = workspace()
    openAgentSpace(app)
    let space = app.navigationBars["Agent Space"]
    guard space.waitForExistence(timeout: 5) else {
      XCTFail("The Tormie title must present its Agent space before testing its controls")
      return
    }
    XCTAssertTrue(app.buttons["agent-soul"].exists)
    XCTAssertTrue(app.descendants(matching: .any).matching(
      NSPredicate(format: "label BEGINSWITH %@", "Skills")).firstMatch.exists)
    XCTAssertTrue(app.buttons["Tools"].exists)
    XCTAssertTrue(app.buttons["Activity"].exists)

    app.buttons["Tools"].tap()
    let capabilities = app.buttons["agent-capabilities"]
    if capabilities.waitForExistence(timeout: 3) {
      // Unified setup moves Skill creation and permissions to Agent access.
      if !capabilities.isHittable { app.swipeUp() }
      capabilities.tap()
      let access = app.navigationBars["Agent access"]
      XCTAssertTrue(access.waitForExistence(timeout: 6))
      access.buttons.element(boundBy: 0).tap()
      XCTAssertTrue(space.waitForExistence(timeout: 5))
      if !app.buttons["Activity"].isHittable { app.swipeDown() }
      app.buttons["Activity"].tap()
      XCTAssertTrue(app.buttons["agent-add-task"].waitForExistence(timeout: 5))
      space.buttons["Close"].tap()
      XCTAssertTrue(app.buttons["workspace-menu"].wait(for: \.isHittable, toEqual: true, timeout: 5))
      app.buttons["workspace-menu"].tap()
      app.buttons["workspace-menu-settings"].tap()
      XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
      XCTAssertTrue(app.descendants(matching: .any)["settings-interface-language"].exists)
      app.descendants(matching: .any)["settings-devices"].firstMatch.tap()
      let sync = app.navigationBars["Devices & sync"]
      XCTAssertTrue(sync.waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["settings-sync"].exists)
      sync.buttons["settings-done"].tap()
      expectPage(app, "Records")
      return
    }
    app.buttons["Overview"].tap()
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

    if !app.buttons["Tools"].isHittable { app.swipeDown() }
    app.buttons["Tools"].tap()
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

    app.navigationBars["Agent Space"].buttons["Close"].tap()
    openAgentSpace(app)
    XCTAssertTrue(space.waitForExistence(timeout: 5))
    app.buttons["agent-soul"].tap()
    XCTAssertTrue(soulEditor.waitForExistence(timeout: 4))
    XCTAssertEqual(soulEditor.value as? String, soul)
    app.navigationBars["Soul"].buttons["Cancel"].tap()
    app.navigationBars["Agent Space"].buttons["Close"].tap()
    app.buttons["workspace-menu"].tap()
    app.buttons["workspace-menu-settings"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    app.navigationBars["Settings"].buttons["settings-done"].tap()
    expectPage(app, "Records")
  }
  func testInterfaceLanguageSwitchAndUndo() {
    let app = workspace()
    app.buttons["workspace-menu"].tap()
    app.buttons["workspace-menu-settings"].tap()
    let picker = app.descendants(matching: .any)["settings-interface-language"]
    XCTAssertTrue(picker.waitForExistence(timeout: 5))
    picker.tap()
    let japanese = app.buttons["interface-language-ja"]
    XCTAssertTrue(japanese.waitForExistence(timeout: 5))
    japanese.tap()
    XCTAssertTrue(app.navigationBars["表示言語"].waitForExistence(timeout: 5))
    app.buttons["Switch back to English"].tap()
    XCTAssertTrue(app.navigationBars["Interface language"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["interface-language-system"].isSelected)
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
  func testPagingAndComposerDuringSync() {
    let app = workspace()
    expectPage(app, "Records")
    var draft = "Synthetic typing while 5000 notes synchronize."
    for iteration in 0..<3 {
      drag(app, CGVector(dx: 0.85, dy: 0.55), CGVector(dx: 0.15, dy: 0.55))
      expectPage(app, "Conversation")
      let field = app.descendants(matching: .any).matching(identifier: "message-draft").firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 3))
      focusComposer(field, app: app)
      if iteration == 0 {
        field.typeText(draft)
        expectDraft(draft, field: field, app: app)
        app.buttons["chat-emoji"].tap()
        XCTAssertTrue(app.buttons["chat-emoji-choice-2"].waitForExistence(timeout: 3))
        app.buttons["chat-emoji-choice-2"].tap()
        app.buttons["chat-emoji-done"].tap()
        draft += "😂"
      }
      expectDraft(draft, field: field, app: app)
      let attach = app.buttons["chat-attach"]
      attach.tap()
      let panel = app.navigationBars["Add to message"]
      XCTAssertTrue(panel.waitForExistence(timeout: 3))
      panel.buttons["Done"].tap()
      // Keep the draft through a page round trip, including keyboard dismissal.
      drag(app, CGVector(dx: 0.15, dy: 0.40), CGVector(dx: 0.85, dy: 0.40))
      expectPage(app, "Records")
      drag(app, CGVector(dx: 0.85, dy: 0.55), CGVector(dx: 0.15, dy: 0.55))
      expectPage(app, "Conversation")
      expectDraft(draft, field: field, app: app)
      // Preserve the same original draft across every round trip. A tap after
      // re-entry chooses a caret position; it is not a command to move to end.
      // Repeated backspaces there would not reliably clear a native field.
      focusComposer(field, app: app)
      drag(app, CGVector(dx: 0.15, dy: 0.40), CGVector(dx: 0.85, dy: 0.40))
      expectPage(app, "Records")
    }
  }
}
