import Combine
import SwiftUI
import UIKit

@MainActor enum ReadingProbe {
  static let page = PassthroughSubject<Int, Never>()
  static let expand = PassthroughSubject<String, Never>()
  static var rowBodies = 0
  static var expanded: [String: Bool] = [:]
  static var frames: [String: CGRect] = [:]
  static var visible: Set<String> = []
  static func list(in view: UIView) -> UICollectionView? {
    if let list = view as? UICollectionView, !list.isPagingEnabled,
      list.contentSize.height > list.bounds.height * 2 { return list }
    for child in view.subviews { if let list = list(in: child) { return list } }
    return nil
  }
  static var list: UICollectionView? {
    for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
      for window in scene.windows { if let list = list(in: window) { return list } }
    }
    return nil
  }
}
@main struct ReadingPerformanceApp: App {
  var body: some Scene { WindowGroup { ReadingPerformanceHost() } }
}
struct ReadingPerformanceHost: View {
  @State private var store = WorkspaceStore()
  @State private var ready = false
  @State private var size = 0
  @State private var samples: [[String: Int]] = []
  @State private var checks: [[String: Any]] = []
  @State private var observations: [[String: Any]] = []
  var body: some View {
    Group {
      if ready { AccountWorkspace(store: store).id(size) }
      else { Text("Synthetic reading performance check") }
    }.task { await run() }
  }
  private func check(_ name: String, _ pass: Bool) { checks.append(["name": name, "pass": pass, "records": size]) }
  @MainActor private func settle(_ milliseconds: Int = 350) async {
    try? await Task.sleep(for: .milliseconds(milliseconds))
  }
  @MainActor private func run() async {
    store.serverAddress = "http://127.0.0.1:9"
    let owner = try! WorkspaceIdentity(baseURL: URL(string: store.serverAddress)!, userID: UUID())
    for count in [60, 5000, 15000] {
      ready = false; size = count
      ReadingProbe.frames = [:]; ReadingProbe.expanded = [:]; ReadingProbe.visible = []
      let records = (0..<count).map { i in
        ServiceRecord(id: "synthetic-\(i)", text: "Synthetic \(i). " + String(repeating:
          "Reading should remain quiet. 合成文本 🌿 ", count: i % 7 == 0 ? 100 : 3), kind: "text",
          capturedAt: Date(timeIntervalSince1970: 1_800_000_000 - Double(i) * 3600).formatted(.iso8601), version: 1)
      }
      store.state = CachedWorkspace(identity: owner, records: records)
      store.totalRecords = count; store.nextRecordCursor = nil; store.hasLoadedWorkspace = true
      store.recordDraft = "Synthetic unsaved record"; store.messageDraft = "Synthetic unsent conversation"
      try! await store.applyRecords([])
      ready = true
      await settle(1500)
      for iteration in 0..<6 {
        ReadingProbe.rowBodies = 0
        ReadingProbe.page.send(iteration % 2 == 0 ? 1 : 0)
        await settle(900)
        samples.append(["records": count, "iteration": iteration, "rowBodies": ReadingProbe.rowBodies])
      }
      check("Record and conversation drafts survive page round trips",
        store.recordDraft == "Synthetic unsaved record" && store.messageDraft == "Synthetic unsent conversation")
      ReadingProbe.expand.send("synthetic-0")
      await settle()
      check("Long original can expand", ReadingProbe.expanded["synthetic-0"] == true)
      ReadingProbe.page.send(1); await settle()
      ReadingProbe.page.send(0); await settle()
      check("Expanded original survives a page round trip", ReadingProbe.expanded["synthetic-0"] == true)
      ReadingProbe.expand.send("synthetic-0"); await settle()
      if let list = ReadingProbe.list {
        list.setContentOffset(CGPoint(x: 0, y: 1500), animated: false)
        await settle()
        let height = list.bounds.height
        let anchor = ReadingProbe.frames.filter { ReadingProbe.visible.contains($0.key) && $0.value.maxY > 80 && $0.value.minY < height }
          .min { $0.value.minY < $1.value.minY }
        if let (id, frame) = anchor {
          let oldOffset = list.contentOffset.y
          ReadingProbe.page.send(1); await settle()
          ReadingProbe.page.send(0); await settle()
          observations.append(["records": count, "phase": "roundtrip", "anchor": id,
            "beforeY": frame.minY, "afterY": ReadingProbe.frames[id]?.minY ?? -99999,
            "beforeOffset": oldOffset, "afterOffset": ReadingProbe.list?.contentOffset.y ?? -99999,
            "isVisible": ReadingProbe.visible.contains(id)])
          check("Reading anchor survives a page round trip", ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)
          let fresh = ServiceRecord(id: "synthetic-inserted", text: "Synthetic new original above the reader.",
            kind: "text", capturedAt: "2030-01-01T00:00:00Z", version: 1)
          let beforeInsertion = ReadingProbe.frames[id]?.minY ?? -99999
          try! await store.applyRecords([fresh]); await settle(600)
          observations.append(["records": count, "phase": "insertion", "anchor": id,
            "beforeY": beforeInsertion, "afterY": ReadingProbe.frames[id]?.minY ?? -99999,
            "afterOffset": ReadingProbe.list?.contentOffset.y ?? -99999,
            "isVisible": ReadingProbe.visible.contains(id)])
          check("Background insertion preserves the visible reading anchor", ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)
          store.state?.pending.enqueue(QueuedCapture(text: "Synthetic queued offline original", createdAt: "2030-01-01T00:00:00Z"))
          await settle(600)
          check("Pending capture section preserves the reading anchor", ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)
          let acknowledged = ServiceRecord(id: "synthetic-acknowledged", text: "Synthetic acknowledged original.",
            kind: "text", capturedAt: "2031-01-01T00:00:00Z", version: 1)
          try! await store.applyRecords([acknowledged])
          store.state?.pending.items.removeAll(); await settle(600)
          check("Pending acknowledgement preserves the reading anchor", ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)
          store.error = "Synthetic connection is unavailable."; await settle(600)
          check("Connection status appearance preserves the reading anchor", ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)
          store.error = nil; await settle(600)
          check("Connection status removal preserves the reading anchor", ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)
          store.totalRecords = store.records.count + 30; store.nextRecordCursor = "synthetic-remaining"; await settle()
          let hadFooter = store.hasEarlierRecords
          store.totalRecords = store.records.count; await settle(600)
          check("Final-page footer removal preserves the reading anchor", hadFooter && !store.hasEarlierRecords && ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)
          let bulk = (0..<31).map { i in
            ServiceRecord(id: "synthetic-bulk-\(i)", text: "Synthetic bulk insertion \(i). " + String(repeating: "Quiet reading. ", count: 10),
              kind: "text", capturedAt: "2035-01-01T00:00:00Z", version: 1)
          }
          try! await store.applyRecords(bulk); await settle(900)
          check("Large prepend preserves a recycled reading anchor", ReadingProbe.frames[id].map { abs($0.minY - frame.minY) < 2 } == true)



        } else { check("A visible reading anchor exists", false) }
      } else { check("A native scrollable record list exists", false) }
    }
    let result: [String: Any] = ["samples": samples, "checks": checks, "observations": observations,
      "limits": "Optimized Simulator programmatic page selection. Counters are not frames, touch latency, or physical-device acceptance. Synthetic records only; no service or model calls."]
    let path = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("reading-results.json")
    try! JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]).write(to: path)
  }
}
