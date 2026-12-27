import Foundation

@main struct NativeCaptureTests {
  @MainActor static func main() {
    var checks = 0
    func check(_ value: Bool, _ label: String) {
      checks += 1
      guard value else { print("FAIL \(label)"); exit(1) }
    }
    check(CaptureShortcuts.decode("") == [.write, .voice, .add], "New installs retain voice-first defaults")
    check(CaptureShortcuts.decode("video,voice,search") == [.video, .voice, .search], "Three chosen shortcuts restore in order")
    check(CaptureShortcuts.decode("voice,voice,add") == CaptureShortcuts.defaults, "Duplicate shortcuts recover usable defaults")
    check(CaptureShortcuts.decode("write,unknown,add") == CaptureShortcuts.defaults, "Unknown values cannot remove an entrance")
    check(CaptureShortcuts.decode("write,voice") == CaptureShortcuts.defaults, "Incomplete preferences recover defaults")
    check(CaptureShortcuts.encode([.video, .voice, .add]) == "video,voice,add", "Custom shortcuts persist without account content")
    check(CaptureShortcuts.replacing(0, with: .voice, in: CaptureShortcuts.defaults) == [.voice, .write, .add], "Choosing an occupied action swaps shortcuts without duplicates")
    check(CaptureShortcuts.replacing(2, with: .video, in: CaptureShortcuts.defaults) == [.write, .voice, .video], "An unused action replaces one shortcut")
    let focus = VoicePlaybackFocus()
    let firstTrack = UUID(), secondTrack = UUID()
    var stopped: [UUID] = []
    func choose(_ id: UUID) {
      focus.claim(id) { stopped.append(id); focus.release(id) }
    }
    for reverse in [false, true] {
      stopped.removeAll()
      choose(firstTrack)
      choose(secondTrack)
      let callbacks = reverse ? [secondTrack, firstTrack] : [firstTrack, secondTrack]
      check(callbacks.filter { focus.owns($0) } == [secondTrack] && stopped == [firstTrack],
        "P-03 only the last selected recording can start after either order of seek completions")
      focus.release(secondTrack)
    }
    for _ in 0..<5 { choose(firstTrack); choose(secondTrack) }
    focus.release(firstTrack)
    check(focus.owns(secondTrack), "P-03 stale pause cannot release the latest recording")
    focus.release(secondTrack)
    check(!focus.owns(firstTrack) && !focus.owns(secondTrack), "P-03 explicit stop leaves neither recording audible")
    var importSession = CaptureImportSession()
    let first = importSession.begin()
    check(importSession.accepts(first), "The active media selection may finish")
    importSession.cancel()
    check(!importSession.accepts(first), "Closing capture rejects a late iCloud download")
    let second = importSession.begin()
    check(!importSession.accepts(first) && importSession.accepts(second), "Reopening capture cannot authorize an older selection")
    var press = VoicePressIntent()
    check(press.begin(active: false, at: 10) == .start, "Microphone touch starts without waiting")
    check(press.end(at: 10.1) == .lock, "A microphone tap keeps hands-free recording")
    check(press.begin(active: true, at: 11) == .finish, "A second tap finishes for review")
    check(press.end(at: 11.1) == .none, "Finishing cannot restart recording on release")
    _ = press.begin(active: false, at: 12)
    check(press.end(at: 12.5) == .finish, "Release a hold to review the original")
    _ = press.begin(active: false, at: 13)
    check(press.move(x: 0, y: -80) == .lock, "Slide up locks hands-free recording")
    check(press.move(x: -150, y: 0) == .none && !press.cancelArmed, "Lock remains stable after the finger moves away")
    check(press.end(at: 14) == .none, "Releasing a locked hold keeps recording")
    _ = press.begin(active: false, at: 15)
    _ = press.move(x: -90, y: 0)
    check(press.cancelArmed, "Slide left arms cancellation")
    _ = press.move(x: -80, y: 0)
    check(press.cancelArmed, "Cancel return band absorbs finger tremor")
    _ = press.move(x: -63, y: 0)
    check(!press.cancelArmed && press.end(at: 16) == .finish, "Returning disarms cancellation before release")
    _ = press.begin(active: false, at: 17)
    _ = press.move(x: -110, y: -80)
    check(press.cancelArmed && press.end(at: 18) == .cancel, "A dominant left drag cancels even diagonally")
    _ = press.begin(active: false, at: 19)
    check(press.interrupt() == .cancel && press.end(at: 20) == .none, "An interrupted unlocked hold cancels")
    check(press.begin(active: false, at: .nan) == .none, "Invalid timing cannot start recording")
    _ = press.begin(active: false, at: 21)
    check(!press.isHeld(at: 21.1) && press.isHeld(at: 21.3), "Hold feedback follows elapsed touch time")
    _ = press.move(x: .nan, y: 0)
    check(press.end(at: 22) == .cancel, "Invalid movement cannot finish an original")
    check(!press.isHeld(at: 23), "Release clears hold feedback")
    check(press.begin(active: false, at: 24, activation: .hold) == .none, "A non-microphone shortcut waits before starting audio")
    check(press.recognizeHold(at: 24.1) == .none, "A short shortcut touch never starts audio")
    check(press.end(at: 24.15) == .shortcut, "A short shortcut tap remains available to its own action")
    _ = press.begin(active: false, at: 25, activation: .hold)
    check(press.recognizeHold(at: 25.3) == .start, "Every toolbar shortcut can start voice with a hold")
    check(press.recognizeHold(at: 25.4) == .none, "One hold cannot start twice")
    check(press.end(at: 26) == .finish, "The same shortcut hold releases into review")
    _ = press.begin(active: false, at: 27, activation: .hold)
    _ = press.move(x: 20, y: 0)
    check(press.recognizeHold(at: 27.4) == .none, "Dragging before a hold cannot accidentally record")
    check(press.end(at: 28) == .none, "An abandoned shortcut gesture stays inert")
    _ = press.begin(active: false, at: 29)
    _ = press.move(x: 0, y: -80)
    check(press.interrupt() == .none, "System touch release after lock preserves hands-free capture")
    _ = press.begin(active: false, at: 30)
    _ = press.move(x: 120, y: 0)
    check(!press.cancelArmed && press.end(at: 31) == .finish, "Only the advertised left direction arms cancel")
    _ = press.begin(active: false, at: 32, activation: .hold)
    check(press.end(at: 32.4) == .shortcut, "A delayed hold timer cannot swallow the original shortcut tap")
    let landscape = MediaDisplaySize.fit(pixelWidth: 1600, pixelHeight: 900, availableWidth: 320, maximumHeight: 360)
    check(landscape.width == 320 && landscape.height == 180, "Landscape photos preserve aspect ratio")
    let portrait = MediaDisplaySize.fit(pixelWidth: 900, pixelHeight: 1600, availableWidth: 320, maximumHeight: 360)
    check(portrait.width == 202.5 && portrait.height == 360, "Portrait photos remain bounded without cropping")
    let panorama = MediaDisplaySize.fit(pixelWidth: 8000, pixelHeight: 1000, availableWidth: 320, maximumHeight: 360)
    check(panorama.width == 320 && panorama.height == 40, "Panoramas do not stretch into a tall box")
    let wideScreen = MediaDisplaySize.fit(pixelWidth: 900, pixelHeight: 1600, availableWidth: 750, maximumHeight: 240)
    check(wideScreen.width == 135 && wideScreen.height == 240, "A short landscape viewport bounds portrait height")
    for bad in [Double.nan, .infinity, -1, 0] {
      let size = MediaDisplaySize.fit(pixelWidth: bad, pixelHeight: 900, availableWidth: 320, maximumHeight: 360)
      check(size.width.isFinite && size.height.isFinite && size.width > 0 && size.height > 0, "Invalid source sizes have a finite placeholder")
    }
    print("\(checks) native capture policy checks, 0 failures")
  }
}
