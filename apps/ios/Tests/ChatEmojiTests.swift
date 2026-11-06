import Foundation

@main @MainActor struct ChatEmojiTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ label: String) {
      checks += 1
      if !value { print("FAIL \(label)"); exit(1) }
    }
    func exact(_ value: String?, _ expected: String) -> Bool {
      value.map { Array($0.utf8) == Array(expected.utf8) } == true
    }
    let choices = ["👍🏽", "❤️", "👨‍👩‍👧‍👦", "🇨🇳", "1️⃣"]
    for emoji in choices {
      let body = "中 cafe\u{301} English"
      for (range, prefix, suffix) in [(NSRange(location: 0, length: 0), "", body),
        (NSRange(location: 2, length: 0), "中 ", "cafe\u{301} English"),
        (NSRange(location: body.utf16.count, length: 0), body, ""),
        (NSRange(location: 2, length: 5), "中 ", " English")] {
        let anchor = ChatEmojiAnchor(draft: body, selection: range, marked: false)!
        let edit = anchor.replacing(with: emoji, in: body)
        check(exact(edit?.draft, prefix + emoji + suffix), "Caret/replacement preserves exact adjacent bytes for \(emoji)")
        check(edit?.caret == prefix.utf16.count + emoji.utf16.count, "Caret follows the complete sequence")
        var deleted = edit!.draft
        let insertion = deleted.index(deleted.startIndex, offsetBy: prefix.count)
        deleted.remove(at: insertion)
        check(exact(deleted, prefix + suffix), "One native-character deletion removes the complete sequence")
      }
    }
    let prefix = "> [You](tormie://message/ABCDEFAB-1234-4ABC-8DEF-ABCDEFABCDEF)\n> cafe\u{301} ❤️\n\n"
    let quoted = prefix + "中 end"
    let quotedAnchor = ChatEmojiAnchor(draft: quoted, selection: NSRange(location: 2, length: 0), marked: false)!
    check(exact(quotedAnchor.replacing(with: "👍🏽", in: quoted)?.draft, prefix + "中 👍🏽end"), "Quoted prefix retains mixed-case identity and original Unicode bytes")
    check(exact(ChatReplyText.split(quoted)?.replacingBody("中 new 👍🏽"), prefix + "中 new 👍🏽"),
      "The shared native typing/full-editor body setter preserves the literal quote prefix")
    check(ChatEmojiAnchor(draft: "word", selection: NSRange(location: 0, length: 4), marked: true) == nil, "Marked composition never grants replacement authority")
    check(ChatEmojiAnchor(draft: "word", selection: nil, marked: false) == nil, "A missing native selection never silently appends")
    check(ChatEmojiAnchor(draft: "👨‍👩‍👧‍👦", selection: NSRange(location: 1, length: 0), marked: false) == nil, "A surrogate midpoint is not a caret")
    check(ChatEmojiAnchor(draft: "👨‍👩‍👧‍👦", selection: NSRange(location: 2, length: 0), marked: false) == nil, "A scalar boundary inside a grapheme is not a caret")
    check(ChatEmojiAnchor(draft: "x", selection: NSRange(location: Int.max, length: 1), marked: false) == nil, "Untrusted range cannot overflow or escape the body")
    let decomposed = "cafe\u{301}", composed = "caf\u{e9}"
    check(decomposed == composed && Array(decomposed.utf8) != Array(composed.utf8), "The fixture exercises canonical equivalence with different original bytes")
    let stale = ChatEmojiAnchor(draft: decomposed, selection: NSRange(location: 0, length: 0), marked: false)!
    check(stale.replacing(with: "❤️", in: composed) == nil, "Canonical equivalence cannot authorize editing a changed original")

    let origin = URL(string: "https://synthetic.example.invalid")!
    let user = ServiceUser(id: UUID(), email: "synthetic@example.invalid")
    let owner = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("chat-emoji-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let media = ChatMediaStore(root: directory.appendingPathComponent("media"))
    let store = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: directory.appendingPathComponent("cache"))), chatFiles: media)
    store.serverAddress = origin.absoluteString
    store.session = ServiceSession(user: user, accessToken: "synthetic-only")
    store.state = CachedWorkspace(identity: owner)
    store.setChatVoiceActive(true); store.pause(); store.syncing = true
    let file = directory.appendingPathComponent("original.txt")
    let originalBytes = Data("Synthetic exact original cafe\u{301}".utf8)
    try originalBytes.write(to: file)
    _ = await store.stageChatMedia(file, mime: "text/plain")
    let attached = store.chatMedia
    let reference = SourceReference(recordID: UUID().uuidString, version: 2, quote: "Synthetic cafe\u{301}")
    store.reference = reference; store.analyzeChatImages = true; store.messageDraft = quoted
    let first = store.insertChatEmoji("👍🏽", anchor: quotedAnchor, context: store.chatEmojiContext!)!
    let secondAnchor = ChatEmojiAnchor(draft: first.draft, selection: NSRange(location: first.caret, length: 0), marked: false)!
    check(store.insertChatEmoji("❤️", anchor: secondAnchor, context: store.chatEmojiContext!) != nil, "Repeated intentional palette choices get a current anchor")
    check(exact(store.messageDraft, prefix + "中 👍🏽❤️end"), "Repeated insertion retains quote and neighboring body")
    check(store.reference == reference && store.chatMedia == attached && store.analyzeChatImages, "Emoji input preserves source, media and viewing choice")
    check(try await media.bytes(store.chatMedia[0], owner: owner) == originalBytes, "Attached original bytes are unchanged")
    check(store.pendingMessages.isEmpty && store.activeRuns.isEmpty, "Insertion cannot dispatch a message or model run")

    store.messageDraft = decomposed
    let beforePause = store.chatEmojiContext!
    store.pause()
    check(store.chatEmojiContext == beforePause, "Pausing sync retains current local Emoji editing authority")
    check(store.insertChatEmoji("❤️", anchor: stale, context: beforePause) != nil
      && exact(store.messageDraft, "❤️cafe\u{301}") && store.pendingMessages.isEmpty,
      "Paused/offline Emoji editing preserves original bytes without dispatch")

    for mutation in 0..<12 {
      store.messageDraft = decomposed; store.reference = reference; store.chatMedia = attached; store.analyzeChatImages = true
      store.serverAddress = origin.absoluteString; store.session = ServiceSession(user: user, accessToken: "synthetic-only")
      store.state = CachedWorkspace(identity: owner); store.setChatVoiceActive(true)
      store.selectingMessages = false
      let context = store.chatEmojiContext!
      switch mutation {
      case 0: store.messageDraft = composed
      case 1: store.referenceSelectionRevision &+= 1
      case 2: store.replySelectionRevision &+= 1
      case 3: store.reference = SourceReference(recordID: reference.recordID, version: 2, quote: "Synthetic caf\u{e9}")
      case 4: store.chatMedia = []
      case 5: store.analyzeChatImages = false
      case 6: store.session = ServiceSession(user: user, accessToken: "synthetic-renewed")
      case 7: store.serverAddress = "https://other.example.invalid"
      case 8: store.setChatVoiceActive(false); store.setChatVoiceActive(true)
      case 9:
        let sameSession = store.session!
        try await store.activate(sameSession) // Local cache activation; no HTTP refresh.
        store.state = CachedWorkspace(identity: owner)
        store.messageDraft = decomposed; store.reference = reference
        store.chatMedia = attached; store.analyzeChatImages = true
        store.referenceSelectionRevision = context.referenceRevision
        store.replySelectionRevision = context.replyRevision
        store.setChatVoiceActive(true); store.pause(); store.syncing = true
        check(store.chatEmojiContext!.generation != context.generation,
          "Real same-session activation changes workspace generation before stale rejection")
      case 10:
        let other = ServiceUser(id: UUID(), email: "other-synthetic@example.invalid")
        store.session = ServiceSession(user: other, accessToken: "other-synthetic-only")
        store.state = CachedWorkspace(identity: try WorkspaceIdentity(baseURL: origin, userID: other.id))
      default: store.selectingMessages = true
      }
      let before = Data(store.messageDraft.utf8)
      check(store.insertChatEmoji("❤️", anchor: stale, context: context) == nil, "Stale draft/source/session/service/page/generation cannot edit")
      check(Data(store.messageDraft.utf8) == before && store.pendingMessages.isEmpty, "Rejected callback preserves current input without dispatch")
    }
    store.messageDraft = choices.joined(); store.reference = nil; store.chatMedia = []; store.analyzeChatImages = false
    store.serverAddress = origin.absoluteString; store.session = ServiceSession(user: user, accessToken: "synthetic-only")
    store.state = CachedWorkspace(identity: owner); store.setChatVoiceActive(true)
    store.selectingMessages = false
    let snapshot = ChatDraftSnapshot(owner: owner, text: store.messageDraft)
    try await media.save(snapshot, revision: 100_000)
    let restored = try await media.load(owner: owner)
    check(exact(restored?.text, "👍🏽❤️👨‍👩‍👧‍👦🇨🇳1️⃣"), "Relaunch draft storage retains complete sequences")
    store.pause(); store.syncing = true
    await store.sendMessage()
    check(store.pendingMessages.count == 1 && exact(store.pendingMessages[0].text, "👍🏽❤️👨‍👩‍👧‍👦🇨🇳1️⃣"), "Emoji-only Send enters the real durable local outbox")
    let queued = store.pendingMessages[0]
    let client = try ServiceClient(baseURL: origin, token: "synthetic-only", expectedUserID: user.id)
    let wire = try client.messageBody(text: queued.text, sources: [], requestAI: queued.requestAI, id: queued.id)
    let decoded = try JSONSerialization.jsonObject(with: wire) as! [String: Any]
    check(exact(decoded["text"] as? String, "👍🏽❤️👨‍👩‍👧‍👦🇨🇳1️⃣"), "Wire JSON retains exact original Emoji sequences")
    for (text, allowed) in [(" \n", false), (String(repeating: "x", count: 256_001), false), ("👍🏽", true)] {
      store.messageDraft = text
      check(store.canSendChat == allowed, "Whitespace/oversize validation remains separate from content primary mode")
    }
    print("\(checks) chat emoji byte, selection and local outbox checks, 0 failures")
  }
}
