import Foundation

@main struct RecordSearchTests {
  static func main() throws {
    let words = String(repeating: "Opening words. ", count: 40) + "\n设计检查 before release"
    let date = "2026-11-21T01:00:00Z"
    let early = "2026-10-12T01:00:00Z"
    let note = ServiceRecord(id: "note", text: words, kind: "text", capturedAt: date, version: 1, tags: ["#work/design"])
    let old = ServiceRecord(id: "old", text: "设计检查", kind: "text", capturedAt: early, version: 1)
    let pending = QueuedCapture(text: "设计检查 #work/design", createdAt: date).localRecord
    let voice = ServiceRecord(id: "voice", text: "Voice note", kind: "audio", capturedAt: date, version: 1,
      meta: try JSONDecoder().decode(RecordMetadata.self,
        from: Data(#"{"transcript":{"provider":"synthetic","text":"Synthetic meeting transcript","derived":true}}"#.utf8)))

    let hit = RecordSearchHit(note, query: "设计检查")
    // The server and the on-device cache can both return the pre-edit note.
    // Its match must not leak through a newer local non-match.
    let uuid = UUID()
    let base = ServiceRecord(id: uuid.uuidString.lowercased(), text: "城市甲 #north", kind: "text",
      capturedAt: date, version: 7, tags: ["#north", "#private"])
    var edit = QueuedCapture(id: uuid, text: base.text, createdAt: date)
    edit.acknowledgedOriginal = base
    edit.textRevisions = [.init(id: UUID(), text: "城市乙 #south")]
    let revision = edit.localRecord
    precondition(revision.tags == ["#private", "#south"])
    func results(_ query: String, _ page: [ServiceRecord], _ cached: [ServiceRecord],
      _ waiting: [ServiceRecord], _ filter: RecordSearchFilter = .init(),
      deleted: Set<String> = [], source: Bool = false) -> [ServiceRecord] {
      RecordSearchResults.resolve(matches: page, cached: cached, pending: waiting,
        initialVersions: [base.id: 7, old.id: 1, voice.id: 1], seenPending: [base.id],
        query: query, filter: filter, cutoff: nil, deleted: deleted, choosingSource: source)
    }
    precondition(results("城市甲", [base], [base], [revision]).isEmpty)
    precondition(results("城市乙", [], [base], [revision]) == [revision])
    precondition(results("城市", [base], [base], [revision]) == [revision])
    precondition(results("城市", [base], [base], [revision], source: true).isEmpty)
    precondition(results("", [base], [base], [revision], .init(tag: "#north")).isEmpty)
    precondition(results("", [], [base], [revision], .init(tag: "#south")) == [revision])
    precondition(results("城市", [base], [base], [revision], deleted: [base.id]).isEmpty)
    precondition(results("设计检查", [], [], [pending]) == [pending])
    var received = revision
    received.version = 8
    precondition(results("城市甲", [base], [received], []).isEmpty)
    precondition(results("城市乙", [], [received], []) == [received])
    precondition(results("城市乙", [received], [base], []) == [received])
    precondition(results("城市乙", [received], [received], []) == [received])
    precondition(results("", [old, base], [base], [revision], .init(oldestFirst: true)) == [old, revision])
    var transcribed = voice
    transcribed.version = 2
    precondition(results("meeting", [], [transcribed], []) == [transcribed])
    precondition(results("meeting", [], [voice], []).isEmpty, "Respect a completed remote search for unchanged notes")
    precondition(RecordSearchResults.effective(cached: [base, old], pending: [revision]) == [revision, old])
    edit.textRevisions?.append(.init(id: UUID(), text: "城市丙 #east"))
    let editedFromSearch = edit.localRecord
    precondition(results("城市乙", [revision], [base], [editedFromSearch]).isEmpty)
    precondition(results("城市甲", [base], [base], [editedFromSearch]).isEmpty)
    precondition(results("城市丙", [base], [base], [editedFromSearch]) == [editedFromSearch])
    precondition(results("城市", [base], [base], [editedFromSearch], source: true).isEmpty)
    var latest = editedFromSearch
    latest.version = 9
    precondition(results("城市丙", [received], [latest], []) == [latest])
    precondition(hit.excerpt?.contains("设计检查 before release") == true && hit.excerpt?.hasPrefix("…") == true)
    let transcript = RecordSearchHit(voice, query: "MEETING")
    precondition(transcript.context == "Transcript" && transcript.excerpt?.contains("meeting") == true)
    var twoLayers = voice
    twoLayers.text = "Synthetic meeting title"
    let sharedHit = RecordSearchHit(twoLayers, query: "meeting")
    precondition(sharedHit.inBothLayers && sharedHit.excerpt?.contains("meeting transcript") == true)
    precondition(RecordSearchHit.local([twoLayers], query: "meeting", filter: .init(), cutoff: nil, excluding: []).count == 1)
    precondition(RecordSearchHit(note, query: "design").excerpt == "#work/design")
    let multi = ServiceRecord(id: "multi", text: "预算清单和房租明细", kind: "text", capturedAt: date, version: 1, tags: ["#travel"])
    precondition(RecordSearchHit.local([multi], query: "预算 房租", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["multi"])
    precondition(RecordSearchHit.local([multi], query: "预算 不存在", filter: .init(), cutoff: nil, excluding: []).isEmpty)
    precondition(RecordSearchHit(multi, query: "预算 房租").excerpt?.contains("预算") == true)
    let attached = ServiceRecord(id: "attached", text: "附件归档", kind: "file", capturedAt: date, version: 1,
      assets: [ServiceAsset(id: "asset", filename: "老码头发票.pdf", mimeType: "application/pdf")])
    precondition(RecordSearchHit.local([attached], query: "老码头 发票", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["attached"])
    precondition(RecordSearchHit.local([attached], query: "发票", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["attached"])
    let metadataDecoder = JSONDecoder()
    metadataDecoder.keyDecodingStrategy = .convertFromSnakeCase
    let placeNote = ServiceRecord(id: "place", text: "随手记录见闻。", kind: "text", capturedAt: date, version: 1,
      meta: try metadataDecoder.decode(RecordMetadata.self, from: Data(#"{"capture_context":{"place_text":"老码头","selected_place":{"id":"osm:node/1","label":"云栖公园","detail":"湖畔步道","precision":"place","aliases":["云栖绿地"],"category":"park"}}}"#.utf8)))
    precondition(RecordSearchHit.local([placeNote], query: "老码头 见闻", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place"])
    precondition(RecordSearchHit.local([placeNote], query: "湖畔步道", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place"])
    precondition(RecordSearchHit.local([placeNote], query: "park", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place"])
    precondition(RecordSearchHit.local([placeNote], query: "老码头 不存在", filter: .init(), cutoff: nil, excluding: []).isEmpty)
    precondition(RecordSearchHit(placeNote, query: "老码头").excerpt?.contains("老码头") == true)
    var photo = placeNote
    photo.id = "place-photo"
    photo.kind = "image"
    photo.text = "随手拍摄。"
    var audio = placeNote
    audio.id = "place-audio"
    audio.kind = "audio"
    audio.text = "周会记录。"
    precondition(RecordSearchHit.local([placeNote, photo, audio], query: "老码头 照片", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place-photo"])
    precondition(RecordSearchHit.local([placeNote, photo, audio], query: "老码头 语音", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place-audio"])
    precondition(RecordSearchHit.local([placeNote, photo, audio], query: "照片", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place-photo"])
    precondition(RecordSearchHit.local([placeNote, photo, audio], query: "老码头 照片 咖啡", filter: .init(), cutoff: nil, excluding: []).isEmpty)
    precondition(RecordSearchHit.local([placeNote, photo, audio], query: "语音 照片", filter: .init(), cutoff: nil, excluding: []).isEmpty)
    let traditional = ServiceRecord(id: "trad", text: "年度清单\n整理記憶卡備份。", kind: "text", capturedAt: date, version: 1)
    precondition(RecordSearchHit.local([traditional], query: "记忆卡", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["trad"])
    precondition(RecordSearchHit.local([traditional], query: "記憶卡", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["trad"])
    precondition(RecordSearchHit(traditional, query: "记忆卡").excerpt?.contains("記憶卡") == true)
    precondition(RecordSearchHit.local([placeNote], query: "老碼頭 見聞", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place"])
    precondition(RecordSearchHit.local([placeNote, photo, audio], query: "老碼頭 語音", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["place-audio"])
    var localCalendar = Calendar(identifier: .gregorian)
    localCalendar.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!
    let localNow = RecordTimestamp.date("2026-12-31T04:00:00Z")!
    let todayRecord = ServiceRecord(id: "today", text: "预算记录", kind: "text", capturedAt: "2026-12-31T02:00:00Z", version: 1)
    let yesterdayRecord = ServiceRecord(id: "yesterday", text: "预算记录", kind: "text", capturedAt: "2026-12-30T02:00:00Z", version: 1)
    let oldRecord = ServiceRecord(id: "old-time", text: "预算记录", kind: "text", capturedAt: "2026-12-23T02:00:00Z", version: 1)
    let timed = [todayRecord, yesterdayRecord, oldRecord]
    precondition(RecordSearchHit.local(timed, query: "昨天 预算", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id) == ["yesterday"])
    precondition(RecordSearchHit.local(timed, query: "今天 预算", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id) == ["today"])
    precondition(RecordSearchHit.local(timed, query: "最近7天 预算", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id).sorted() == ["today", "yesterday"])
    precondition(RecordSearchHit.local(timed, query: "上周 预算", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id) == ["old-time"])
    precondition(RecordSearchHit.local(timed, query: "今天 咖啡", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).isEmpty)
    precondition(RecordSearchHit.local(timed, query: "yesterday budgeting", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).isEmpty)
    let explicitToday = ServiceRecord(id: "explicit-today", text: "预算记录", kind: "text", capturedAt: "2026-12-25T02:00:00Z", version: 1)
    let explicitPlanned = ServiceRecord(id: "explicit-planned", text: "计划在 2026-12-25 露营。", kind: "text", capturedAt: "2026-12-31T02:00:00Z", version: 1)
    let explicitOther = ServiceRecord(id: "explicit-other", text: "计划在 2026-12-25 聚餐。", kind: "text", capturedAt: "2026-12-31T02:00:00Z", version: 1)
    precondition(RecordSearchHit.local([explicitToday], query: "2026-12-25", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id) == ["explicit-today"])
    precondition(RecordSearchHit.local([explicitToday, explicitPlanned], query: "2026-12-25 预算", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id) == ["explicit-today"])
    precondition(RecordSearchHit.local([explicitPlanned, explicitOther], query: "2026-12-25 露营", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id) == ["explicit-planned"])
    precondition(RecordSearchHit.local([explicitPlanned], query: "2026-12-25 滑雪", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).isEmpty)
    precondition(RecordSearchHit.local([explicitToday], query: "2026年12月 预算", filter: .init(), cutoff: nil, excluding: [], calendar: localCalendar, now: localNow).map(\.id) == ["explicit-today"])
    let wide = ServiceRecord(id: "wide", text: "年度清单\nＡＢＣ 合成记录", kind: "text", capturedAt: date, version: 1)
    precondition(RecordSearchHit.local([wide], query: "abc", filter: .init(), cutoff: nil, excluding: []).map(\.id) == ["wide"])
    precondition(RecordSearchHit(wide, query: "abc").excerpt?.contains("ＡＢＣ") == true)
    precondition(RecordSearchHit.query("  two words  \n") == "two words")
    precondition(RecordSearchHit.query(String(repeating: "💬", count: 400)).utf16.count == 500)

    let research = NoteResearchScope(q: "柬埔寨", tag: "#travel", capturedFrom: early, kind: "image")
    precondition(research.question == "我的笔记里有哪些内容和「柬埔寨」相关？")
    for query in ["東京", "カフェ", "京都へ行くのはいつ", "臺北"] {
      let scope = NoteResearchScope(q: query, tag: nil, capturedFrom: nil, kind: nil)
      precondition(scope.researchText(verbatim: true) == query)
      precondition(scope.researchText(verbatim: false) == scope.question)
    }
    precondition(research.request == ["q": "柬埔寨", "tag": "#travel", "captured_from": early,
      "kind": "image", "sort": "newest", "match": "literal"])

    var filter = RecordSearchFilter(kind: .text, age: .week, tag: "#work")
    precondition(filter.conditions == [.tag, .age, .kind])
    for condition in filter.conditions {
      var copy = filter
      copy.clear(condition)
      precondition(copy.conditions == filter.conditions.filter { $0 != condition })
      precondition(copy.tag == (condition == .tag ? nil : filter.tag))
      precondition(copy.age == (condition == .age ? .all : filter.age))
      precondition(copy.kind == (condition == .kind ? .all : filter.kind))
      for remaining in copy.conditions { copy.clear(remaining) }
      precondition(!copy.isActive && copy.conditions.isEmpty)
    }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!
    let cutoff = filter.cutoff(in: calendar, now: RecordTimestamp.date(date)!)!
    precondition(cutoff == RecordTimestamp.date("2026-11-14T16:00:00Z")!)
    let local = RecordSearchHit.local([note, voice, old, pending], query: "设计检查", filter: filter,
      cutoff: cutoff, excluding: [note.id])
    precondition(local.map(\.id) == [pending.id], "Keep pending originals searchable and respect tombstones")
    filter.kind = .audio
    precondition(RecordSearchHit.local([note, voice], query: "meeting", filter: filter,
      cutoff: nil, excluding: []).isEmpty, "A transcript hit must still respect the selected tag")
    filter.tag = nil
    precondition(RecordSearchHit.local([note, voice], query: "meeting", filter: filter,
      cutoff: nil, excluding: []).map(\.id) == [voice.id])

    var pages = RecordSearchPages()
    filter = RecordSearchFilter()
    try pages.append(.init(records: [note], nextCursor: "next", total: 2), filter: filter, cutoff: nil)
    try pages.append(.init(records: [note, old], nextCursor: "later", total: 2), filter: filter, cutoff: nil)
    precondition(pages.records.map(\.id) == ["note", "old"] && pages.cursor == "later")
    do {
      try pages.append(.init(records: [], nextCursor: "next", total: 2), filter: filter, cutoff: nil)
      preconditionFailure("Repeating a cursor must fail")
    } catch WorkspaceError.invalidSyncCursor {}
    var dated = RecordSearchPages()
    try dated.append(.init(records: [note, old], nextCursor: "next", total: 2), filter: filter, cutoff: cutoff)
    precondition(dated.records.map(\.id) == ["note"] && dated.cursor == nil)
    filter.tag = "#work"
    do {
      try dated.append(.init(records: [note], nextCursor: nil, total: 1), filter: filter, cutoff: nil)
      preconditionFailure("A service that ignores tag scope must not be treated as complete")
    } catch WorkspaceError.invalidResponse {}

    var scoped = RecordSearchFilter(kind: .text, day: DateInterval(start: RecordTimestamp.date(date)!, duration: 86400),
      oldestFirst: true, tag: "#work")
    precondition(scoped.conditions == [.tag, .day, .kind])
    var boundary = note
    boundary.capturedAt = "2026-11-22T01:00:00Z"
    precondition(!scoped.contains(boundary, cutoff: nil) && scoped.contains(note, cutoff: nil))
    precondition(RecordSearchHit.local([note, voice, old], query: "设计", filter: scoped,
      cutoff: nil, excluding: []).map(\.id) == ["note"])
    scoped.clear(.day)
    precondition(scoped.day == nil && scoped.kind == .text && scoped.oldestFirst && scoped.tag == "#work")
    var ascending = RecordSearchPages()
    try ascending.append(.init(records: [old], nextCursor: "continue", total: 2, tagScope: "#work"),
      filter: scoped, cutoff: cutoff)
    precondition(ascending.records.isEmpty && ascending.cursor == "continue")
    var limited = research
    limited.capturedBefore = date
    precondition(limited.request["captured_before"] == date)

    var history = RecordSearchHistory()
    for number in 0..<8 { history.remember(query: "Search \(number)", openedID: String(number)) }
    history.remember(query: "search 7", openedID: "4")
    precondition(history.queries.count == 6 && history.queries.first == "search 7")
    precondition(history.openedIDs.count == 6 && history.openedIDs.first == "4")
    print("PASS note search excerpts, CJK and transcripts, filter scope, cursor safety and bounded history")
  }
}
