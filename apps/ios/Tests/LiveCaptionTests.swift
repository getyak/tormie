import Foundation

@main struct LiveCaptionTests {
  static func main() throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) { checks += 1; if !value { fatalError(label) } }
    check(RecordingCaptionSource.initial(authorized: true, cloudPreference: nil, devicePreference: true) == .doubao,
      "Default authorized tap has one bilingual recognizer, even with installed dictation")
    check(RecordingCaptionSource.initial(authorized: false, cloudPreference: true, devicePreference: nil) == .off,
      "No grant means no streaming or implicit English dictation")
    check(RecordingCaptionSource.initial(authorized: true, cloudPreference: false, devicePreference: true) == .device,
      "Explicit device-only choice survives the next recording")
    check(RecordingCaptionSource.initial(authorized: true, cloudPreference: false, devicePreference: false) == .off,
      "An opt-out stays off")
    check(RecordingCaptionSource.device.deviceOnly(explicitDevicePreference: true),
      "A-06 an explicit on-device take excludes file transcription even when the server returns")
    check(!RecordingCaptionSource.device.deviceOnly(explicitDevicePreference: nil),
      "V-05 a local fallback on a shortcut is not a new transcription preference")
    check(!RecordingCaptionSource.off.deviceOnly(explicitDevicePreference: false),
      "V-01 disabling the live preview alone does not change file transcription")
    var captions = RecordingCaptionText()
    let first = captions.begin()
    captions.receive("明天", from: first)
    captions.receive("明天去图书馆。", from: first)
    captions.end()
    captions.receive("stale", from: first)
    check(captions.words == "明天去图书馆。", "Pause freezes the revised phrase")
    let second = captions.begin()
    captions.receive("Then review", from: second)
    captions.receive("Then review the PR。", from: second)
    captions.receive(" ", from: second)
    captions.receive("stale", from: first)
    check(captions.words == "明天去图书馆。\nThen review the PR。", "Retry keeps the prefix and rejects late, blank or duplicate words")
    let queue = LivePCMQueue()
    queue.append(Data(repeating: 1, count: 3200))
    check(queue.take() == nil, "Short microphone frames are batched instead of flooding the network")
    queue.append(Data(repeating: 2, count: 3200))
    let packet = queue.take()!
    check(packet.count == 6400 && packet.prefix(3200) == Data(repeating: 1, count: 3200) && packet.suffix(3200) == Data(repeating: 2, count: 3200), "PCM order and full 200 ms packets are preserved")
    check(queue.take() == nil, "A consumed packet is never retransmitted")
    queue.append(Data(repeating: 0, count: 96002))
    check(queue.isClosed && queue.overflowed && queue.take() == nil, "Slow networks close preview rather than growing memory")
    let closed = LivePCMQueue(); closed.append(Data(repeating: 0, count: 6400)); closed.close()
    check(closed.take() == nil, "Disabling captions discards unsent microphone preview")
    let held = LivePCMQueue(initialDelaySeconds: 5)
    let audio = Data(repeating: 3, count: LivePCMQueue.packetBytes)
    for _ in 0..<24 { held.append(audio) }
    check(held.take() == nil && !held.catchingUp, "No live audio leaves the queue before five seconds")
    held.append(audio)
    check(held.catchingUp && held.take() == audio, "At five seconds the preview can send the beginning of the original")
    let abandoned = LivePCMQueue(initialDelaySeconds: 5)
    abandoned.append(audio); abandoned.close()
    check(abandoned.take() == nil, "Stopping before five seconds drops every unsent live frame")
    let local = LivePCMQueue(capacitySeconds: 12)
    for _ in 0..<35 { local.append(audio) }
    let tail = Data(repeating: 8, count: 980)
    local.append(tail); local.finishInput(); local.append(audio)
    check(!local.overflowed && !local.isDrained, "Cold model startup can hold a bounded local backlog")
    for _ in 0..<35 { _ = local.take() }
    check(local.take() == tail && local.isDrained, "Finishing seals input and drains the short last phrase exactly once")
    let privateStart = LivePCMQueue(initialDelaySeconds: 5)
    privateStart.append(audio); privateStart.finishInput()
    check(!privateStart.canFinish, "A sealed short recording cannot become a cloud transcript")
    check(privateStart.take() == nil, "Finishing cannot bypass the cloud delay")
    let text = try LiveCaptionMessage.read(Data(#"{"type":"caption","provider":"doubao","text":"明天 review the PR。"}"#.utf8))
    check(text.text == "明天 review the PR。", "Mixed language belongs to one model result without locale selection")
    let longPreview = LiveCaptionWindow.preview(String(repeating: "早先的话。", count: 100) + "最后一句 review 👨‍👩‍👧‍👦")
    check(longPreview.hasPrefix("…") && longPreview.hasSuffix("最后一句 review 👨‍👩‍👧‍👦"), "Long live captions retain the newest words and complete graphemes")
    check(LiveCaptionWindow.preview("原话不变。") == "原话不变。", "Short live captions are not rewritten")
    check(LiveCaptionWindow.continued(prefix: "先前说过的话。", stream: "Then review") == "先前说过的话。\nThen review", "Restarted live text retains earlier speech")
    check(LiveCaptionWindow.continued(prefix: "先前说过的话。", stream: "Then review the design.") == "先前说过的话。\nThen review the design.", "A revised partial replaces its own stream without duplicating earlier words")
    check(LiveCaptionWindow.continued(prefix: "", stream: "中文 English 👨‍👩‍👧‍👦") == "中文 English 👨‍👩‍👧‍👦", "The first stream keeps its exact recognized text")
    check(LiveCaptionWindow.continued(prefix: "原话", stream: "") == "原话", "Empty restart updates cannot erase prior speech")
    var phrases = LiveCaptionWindow.Dictation()
    check(phrases.update("今天下", final: false) == "今天下", "On-device partials appear before finalization")
    check(phrases.update("今天下午。", final: true) == "今天下午。", "Final words replace the current partial")
    check(phrases.update(" A short", final: false) == "今天下午。 A short", "The next phrase retains the recognized separator")
    check(phrases.update(" A small note.", final: true) == "今天下午。 A small note.", "Revisions never duplicate the partial")
    for input in [#"{"type":"caption","provider":"apple","text":"incorrect fallback"}"#, #"{"type":"caption","provider":"doubao"}"#, #"{"type":"unknown","provider":"doubao"}"#] {
      do { _ = try LiveCaptionMessage.read(Data(input.utf8)); check(false, "Invalid captions cannot masquerade as Doubao") }
      catch { check(true, "Invalid captions are rejected") }
    }
    do { _ = try LiveCaptionMessage.read(Data(repeating: 0, count: 65537)); check(false, "Caption response is bounded") }
    catch { check(true, "Oversized captions are rejected") }
    print("\(checks) live caption checks, 0 failures")
  }
}
