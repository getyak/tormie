import ActivityKit
import Observation
import UIKit
import UserNotifications
import WidgetKit

@MainActor @Observable final class AgentUpdates {
  static let shared = AgentUpdates()
  static let category = "TORMIE_AGENT_UPDATE"
  enum Option: String, CaseIterable { case schedules, replies, live, titles }
  private(set) var enabled: Set<Option> = []
  private(set) var pending: AgentDestination?
  private(set) var issue: String?
  private(set) var nextDate: Date?
  @ObservationIgnored private weak var store: WorkspaceStore?
  @ObservationIgnored private var context: SystemCaptureContext?
  @ObservationIgnored private var glance: AgentGlance?
  @ObservationIgnored private var routes: [String: AgentPlanRoute] = [:]
  @ObservationIgnored private var running: [String: String] = [:]
  @ObservationIgnored private var refreshTask: Task<Void, Never>?
  @ObservationIgnored private var refreshAfter = Date.distantPast
  @ObservationIgnored private var lastActivityRun: String?
  @ObservationIgnored private var backgroundTask: Task<Void, Never>?
  @ObservationIgnored private var backgroundID = UIBackgroundTaskIdentifier.invalid
  @ObservationIgnored private let center = UNUserNotificationCenter.current()
  private typealias Live = Activity<AgentActivityAttributes>

  private func current(_ owner: SystemCaptureContext) -> Bool {
    context == owner && store?.identity?.storageKey == owner.account.key &&
      (try? SystemCaptureJournal.live().generationIsActive(owner)) == true
  }
  private func key(_ owner: SystemCaptureContext) -> String { "agent.updates." + owner.account.key }

  func bind(_ workspace: WorkspaceStore, owner: SystemCaptureContext) {
    guard workspace.identity?.storageKey == owner.account.key else { return }
    store = workspace
    if context != owner {
      if let context, context != owner { invalidate() }
      context = owner
      enabled = Set((UserDefaults.standard.stringArray(forKey: key(owner)) ?? []).compactMap(Option.init))
      glance = (try? SystemCaptureJournal.live().readGlance()) ?? AgentGlance(generation: owner.generation)
      if pending?.generation != owner.generation { pending = nil }
      running = workspace.admittedFeedback
    }
    if UIApplication.shared.applicationState != .background { finishBackground() }
    updateReplies()
    refresh(force: true)
  }

  func invalidate() {
    refreshTask?.cancel()
    finishBackground()
    lastActivityRun = nil
    context = nil; pending = nil; glance = nil; nextDate = nil; routes = [:]; running = [:]; enabled = []; issue = nil
    try? SystemCaptureJournal.live().clearGlance()
    WidgetCenter.shared.reloadTimelines(ofKind: AgentGlance.widgetKind)
    for activity in Live.activities { Task { await activity.end(nil, dismissalPolicy: .immediate) } }
  }

  func set(_ option: Option, _ value: Bool) async {
    guard let owner = context else { return }
    issue = nil
    if value && (option == .schedules || option == .replies) {
      let granted = try? await center.requestAuthorization(options: [.alert, .sound])
      await RecordReminders.shared.bind(owner.account)
      guard current(owner) else { return }
      guard granted == true else { issue = String(localized: "Allow notifications in Settings first."); return }
    }
    if value && option == .live && !ActivityAuthorizationInfo().areActivitiesEnabled {
      issue = String(localized: "Allow Live Activities in Settings first."); return
    }
    guard current(owner) else { return }
    if value { enabled.insert(option) } else { enabled.remove(option) }
    UserDefaults.standard.set(enabled.map(\.rawValue), forKey: key(owner))
    if !value && option == .titles {
      let hidden = (glance?.plans ?? []).map { AgentGlance.Plan(destination: $0.destination, date: $0.date, title: nil) }
      glance?.plans = hidden
      publish()
    }
    if !value && option == .live { lastActivityRun = nil }
    if !enabled.contains(.live) && !enabled.contains(.replies) { finishBackground() }
    if !value && option == .replies { await removeReadAlerts(keeping: [], owner: owner) }
    guard current(owner) else { return }
    updateReplies()
    refresh(force: true)
  }

  func open(_ url: URL) {
    guard let owner = try? SystemCaptureJournal.live().currentContext() else { return }
    let link = url.absoluteString == "tormie://plans" ? AgentDestination(.plan, generation: owner.generation, id: "all") : AgentDestination(url: url)
    guard let link, link.generation == owner.generation else { return }
    pending = link
  }
  func consume(_ destination: AgentDestination) -> AgentPlanRoute? {
    pending = nil
    return routes[destination.token]
  }

  private func publish() {
    guard let glance, let journal = try? SystemCaptureJournal.live(), journal.readGlance() != glance else { return }
    do {
      try journal.writeGlance(glance)
      WidgetCenter.shared.reloadTimelines(ofKind: AgentGlance.widgetKind)
    } catch { /* Complete protection can defer widget refresh until unlock. */ }
  }

  func refresh(force: Bool = false) {
    guard let owner = context, let store, let client = store.client,
      force || Date() >= refreshAfter, current(owner) else { return }
    refreshAfter = Date().addingTimeInterval(300)
    refreshTask?.cancel()
    refreshTask = Task {
      if !enabled.contains(.schedules) { await reconcilePlans(owner) }
      let widgets = try? await WidgetCenter.shared.currentConfigurations()
      guard !Task.isCancelled, current(owner) else { return }
      let needsPlans = enabled.contains(.schedules) || widgets?.contains { $0.kind == AgentGlance.widgetKind } == true
      var plans: [AgentGlance.Plan] = []
      var mapping: [String: AgentPlanRoute] = [:]
      let offline = String(localized: "Couldn’t refresh plans. Showing the last sync.")
      if issue == offline { issue = nil }
      if needsPlans && store.onboarding.progress?.proactive?.enabled != false {
        do {
          for agent in try await client.agents() where !agent.isMac {
            guard !Task.isCancelled, current(owner) else { return }
            let response = try await client.agentTaskList(agentID: agent.id)
            guard response.paused != true else { continue }
            for task in response.all {
              guard let date = (task.nextRunAt ?? task.scheduledAt).flatMap(RecordTimestamp.date),
                AgentGlance.Plan.eligible(enabled: task.enabled, ended: task.ended, pendingReview: task.pendingReview,
                  trigger: task.trigger, next: date, now: .now) else { continue }
              let link = AgentDestination(.plan, generation: owner.generation, id: agent.id + "/" + task.id)
              guard mapping[link.token] == nil else { continue }
              mapping[link.token] = AgentPlanRoute(agentID: agent.id, taskID: task.id)
              let title = enabled.contains(.titles) ? String(task.title.prefix(80)) : nil
              plans.append(.init(destination: link, date: date, title: title))
            }
          }
        } catch {
          guard !Task.isCancelled, current(owner) else { return }
          // Keep the last verified schedule through a connectivity gap.
          plans = glance?.upcoming(at: .now) ?? []
          mapping = routes
          refreshAfter = Date().addingTimeInterval(60)
          issue = offline
        }
      }
      guard !Task.isCancelled, current(owner) else { return }
      routes = mapping
      glance?.plans = plans.sorted { ($0.date, $0.eventID) < ($1.date, $1.eventID) }
      nextDate = glance?.plans.first?.date
      publish()
      if enabled.contains(.schedules) { await reconcilePlans(owner) }
      if let nextDate, nextDate < refreshAfter { refreshAfter = nextDate }
    }
  }

  private func reconcilePlans(_ owner: SystemCaptureContext) async {
    // Leave room for the 50 explicit reminders, which have priority.
    let due = enabled.contains(.schedules) ? glance?.upcoming(at: .now) : nil
    let island = enabled.contains(.live) && ActivityAuthorizationInfo().areActivitiesEnabled ? due?.first : nil
    var covered: String?
    for activity in Live.activities where activity.attributes.destination.kind == .plan {
      if activity.attributes.eventID == island?.eventID {
        covered = activity.attributes.eventID
      } else { await activity.end(nil, dismissalPolicy: .immediate) }
    }
    guard !Task.isCancelled, current(owner) else { return }
    if let plan = island, covered == nil {
      let attributes = AgentActivityAttributes(destination: plan.destination, eventID: plan.eventID)
      let content = ActivityContent<AgentActivityAttributes.ContentState>(state: .init(phase: .scheduled, date: plan.date), staleDate: plan.date)
      let start = plan.date.addingTimeInterval(-300)
      do {
        if start > Date() {
          _ = try Live.request(attributes: attributes, content: content, pushType: nil, style: .standard,
            alertConfiguration: .init(title: "Upcoming plan", body: "Starts in five minutes.", sound: .default), start: start)
          covered = plan.eventID
        }
      } catch { /* The ordinary timed notification remains available. */ }
    }
    let existing = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("plan.") }
    guard !Task.isCancelled, current(owner) else { return }
    let wanted = enabled.contains(.schedules) ? glance?.notificationPlans(at: .now, coveredByActivity: covered) ?? [] : []
    let wantedIDs = Set(wanted.map(\.eventID))
    center.removePendingNotificationRequests(withIdentifiers: existing.filter { !wantedIDs.contains($0) })
    if !enabled.contains(.schedules) {
      let delivered = await center.deliveredNotifications()
      guard current(owner), !Task.isCancelled else { return }
      center.removeDeliveredNotifications(withIdentifiers: delivered.map(\.request.identifier).filter { $0.hasPrefix("plan.") })
    }
    for plan in wanted where !existing.contains(plan.eventID) {
      guard !Task.isCancelled, current(owner), plan.date > Date() else { return }
      let content = notification(plan.destination)
      content.title = String(localized: "Scheduled plan")
      content.body = String(localized: "Open the plan to check its progress.")
      content.interruptionLevel = .active
      var calendar = Calendar(identifier: .gregorian)
      calendar.timeZone = TimeZone(secondsFromGMT: 0)!
      var components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: plan.date)
      components.calendar = calendar; components.timeZone = calendar.timeZone
      let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
      await submit(.init(identifier: plan.eventID, content: content, trigger: trigger), owner: owner)
    }
  }

  private func notification(_ link: AgentDestination) -> UNMutableNotificationContent {
    let content = UNMutableNotificationContent()
    content.categoryIdentifier = Self.category
    content.threadIdentifier = "tormie." + link.kind.rawValue
    content.userInfo = ["destination": link.url.absoluteString]
    return content
  }
  private func submit(_ request: UNNotificationRequest, owner: SystemCaptureContext) async {
    do {
      try await center.add(request)
      if !current(owner) || Task.isCancelled {
        center.removePendingNotificationRequests(withIdentifiers: [request.identifier])
        center.removeDeliveredNotifications(withIdentifiers: [request.identifier])
      }
    } catch { if current(owner) { issue = String(localized: "Couldn’t schedule an alert.") } }
  }

  func updateReplies() {
    guard let store, let owner = context, current(owner) else { return }
    let before = running
    running = store.admittedFeedback
    let records = Set(store.records.map(\.id))
    let unread = store.recordReplyIndex.values.filter {
      records.contains($0.recordID) && $0.hasUnread(lastReadMessageID: store.recordReplyReadIDs[$0.recordID])
    }
    let latest = unread.max { ($0.latestCreatedAt ?? "", $0.recordID) < ($1.latestCreatedAt ?? "", $1.recordID) }
    let previous = glance
    glance?.unread = unread.count
    glance?.latestReply = latest.map { AgentDestination(.reply, generation: owner.generation, id: $0.recordID) }
    glance?.replyDate = latest?.latestCreatedAt.flatMap(RecordTimestamp.date)
    if previous != glance {
      publish()
      let tokens = Set(unread.map { AgentDestination(.reply, generation: owner.generation, id: $0.recordID).token })
      Task { await removeReadAlerts(keeping: tokens, owner: owner) }
    }
    for (id, run) in before where running[id] != run {
      guard store.completedFeedback(id, run: run), enabled.contains(.replies),
        UIApplication.shared.applicationState == .background else { continue }
      let link = AgentDestination(.reply, generation: owner.generation, id: id)
      let content = notification(link)
      content.title = String(localized: "Reply ready")
      content.body = String(localized: "Open the discussion on your record.")
      content.interruptionLevel = .passive
      Task {
        guard current(owner), enabled.contains(.replies), store.completedFeedback(id, run: run),
          UIApplication.shared.applicationState == .background else { return }
        await submit(.init(identifier: "reply." + link.token, content: content, trigger: nil), owner: owner)
      }
    }
    reconcileReplies(owner, previous: before, store: store)
  }

  private func removeReadAlerts(keeping tokens: Set<String>, owner: SystemCaptureContext) async {
    let delivered = await center.deliveredNotifications()
    guard current(owner) else { return }
    center.removeDeliveredNotifications(withIdentifiers: delivered.map(\.request.identifier).filter {
      $0.hasPrefix("reply.") && !tokens.contains(String($0.dropFirst(6)))
    })
  }

  private func reconcileReplies(_ owner: SystemCaptureContext, previous: [String: String], store: WorkspaceStore) {
    let live = enabled.contains(.live)
    // Keep the same reply on the island while other captures are admitted.
    let target = live ? (running.first { $0.value == lastActivityRun }?.key ?? running.keys.sorted().first) : nil
    let run = target.flatMap { running[$0] }
    func token(_ run: String) -> String {
      AgentDestination(.reply, generation: owner.generation, id: run).token
    }
    for activity in Live.activities where activity.attributes.destination.kind == .reply {
      if let run, activity.attributes.eventID == token(run) { lastActivityRun = run; continue }
      let ready = live && previous.contains { id, completedRun in
        token(completedRun) == activity.attributes.eventID && store.completedFeedback(id, run: completedRun)
      }
      Task {
        let content = ActivityContent<AgentActivityAttributes.ContentState>(state: .init(phase: .ready, date: .now), staleDate: nil)
        await activity.end(ready ? content : nil, dismissalPolicy: ready ? .after(Date().addingTimeInterval(12)) : .immediate)
      }
    }
    guard let target, let run else { lastActivityRun = nil; return }
    // A swipe dismisses this run. Subsequent syncs must not reopen it.
    guard run != lastActivityRun, UIApplication.shared.applicationState == .active else { return }
    let link = AgentDestination(.reply, generation: owner.generation, id: target)
    if (try? Live.request(attributes: .init(destination: link, eventID: token(run)),
      content: .init(state: .init(phase: .working, date: .now), staleDate: Date().addingTimeInterval(90)), pushType: nil)) != nil {
      lastActivityRun = run
    }
  }

  private func awaitingReply(_ store: WorkspaceStore) -> Bool {
    // Saving starts an undo window. Keep the existing delivery task alive,
    // never bypass its deadline or submit another capture from this observer.
    store.awaitingFeedback || store.pending.contains { $0.requestsCaptureFeedback && $0.syncBlocked != true }
  }
  func background() {
    guard let owner = context, let store, current(owner), backgroundID == .invalid,
      enabled.contains(.live) || enabled.contains(.replies), awaitingReply(store) else { return }
    backgroundID = UIApplication.shared.beginBackgroundTask(withName: "Finish record feedback") { [weak self] in
      Task { @MainActor in self?.finishBackground() }
    }
    guard backgroundID != .invalid else { return }
    backgroundTask = Task {
      defer { if !Task.isCancelled { finishBackground() } }
      while !Task.isCancelled && current(owner) && awaitingReply(store) {
        do { try await Task.sleep(for: .seconds(2)) } catch { break }
        guard !Task.isCancelled, current(owner) else { break }
        await store.checkBackgroundFeedback()
      }
    }
  }
  private func finishBackground() {
    backgroundTask?.cancel(); backgroundTask = nil
    if backgroundID != .invalid { UIApplication.shared.endBackgroundTask(backgroundID); backgroundID = .invalid }
  }
}
