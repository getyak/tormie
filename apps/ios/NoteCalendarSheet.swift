import SwiftUI

/// The sheet owns the vertical gesture. Layout follows its visible height,
/// while the measured menu below stays independent of the calendar.
struct NoteMenuCalendar: View {
  let store: WorkspaceStore
  let epoch: UUID
  @Binding var expanded: Bool
  let available: CGFloat
  let singleHeight: Bool
  let choose: (DateInterval) -> Void
  static let previewHeight: CGFloat = 57
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var month: NoteMonth
  @State private var counts: [Int]?
  @State private var adjacent: [Int: Int] = [:]
  @State private var failed = false
  @State private var retry = 0
  @State private var fitsMonth = false
  @State private var dayCache = NoteCalendarDayCache()

  init(store: WorkspaceStore, epoch: UUID, expanded: Binding<Bool>, available: CGFloat,
       singleHeight: Bool, choose: @escaping (DateInterval) -> Void) {
    self.store = store
    self.epoch = epoch
    self._expanded = expanded
    self.available = available
    self.singleHeight = singleHeight
    self.choose = choose
    _month = State(initialValue: NoteMonth(containing: store.recordTagScope.selectedDay?.start ?? .now))
  }

  private var locale: Locale { Locale(identifier: language.rawValue) }
  private var current: Bool { store.connectionOwnerEpoch == epoch }
  private var selected: DateInterval? { store.recordTagScope.selectedDay }
  private var week: Range<Int> {
    let anchor = selected?.start ?? .now
    return month.week(containing: month.calendar.isDate(anchor, equalTo: month.start, toGranularity: .month)
      ? anchor : month.day(14).start)
  }

  var body: some View {
    // Short displays scroll once fully expanded. Do not shrink touch targets
    // or let overflow from recovery actions change the resting detent.
    let fullHeight = 80 + CGFloat(month.weekCount) * 46 + 50
    let travel = fullHeight - Self.previewHeight
    // When the month fits, follow the same geometry on the way back down.
    // A shorter sheet needs the large detent to unlock vertical scrolling.
    let snapped = reduceMotion || singleHeight || (expanded && !fitsMonth)
    let progress = snapped ? (expanded ? CGFloat(1) : 0) : min(1, available / travel)
    let height = Self.previewHeight + max(available, travel * progress)
    let open = progress >= 0.995
    let detail = max(0, (progress - 0.6) / 0.4)
    // Grid dates, day numbers and localized labels only change with the month
    // or language. Recomputing 42 date formats inside every animation frame
    // was the main cost of the calendar morph.
    let now = Date.now
    let todayStart = month.calendar.startOfDay(for: now)
    let todayText = language.text(.calendarToday)
    let cache = dayCache
    cache.prepare(month: month, language: language.rawValue)
    return GeometryReader { geometry in
      let width = geometry.size.width
      let inset = min(78, max(54, width - 7 * 44)) * (1 - progress)
      let column = (width - inset) / 7
      let pitch = (height - 130) / CGFloat(month.weekCount)
      let focusRow = (week.lowerBound + month.offset) / 7
      let firstCenter = CGFloat(31 - focusRow * 18) * (1 - progress) + (80 + max(46, pitch) / 2) * progress
      let spacing = 18 + (max(46, pitch) - 18) * progress
      let weekdayFade = min(1, max(0, (firstCenter - 94) / 9))
      let weekdayLabels = cache.weekdays(for: month, language: language.rawValue, locale: locale)
      ZStack(alignment: .topLeading) {
        HStack(spacing: 0) {
          ForEach(0..<7, id: \.self) { column in
            Text(weekdayLabels[column])
              .font(.caption).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.65)
              .frame(maxWidth: .infinity)
          }
        }.frame(height: 24).offset(y: 52).opacity(weekdayFade).accessibilityHidden(true)
        ForEach(0..<month.weekCount, id: \.self) { row in
          let focused = row == focusRow
          let peek = row == focusRow - 1
          let center = firstCenter + CGFloat(row) * spacing
          let clearOfTitle = min(1, max(0, (center - 55) / 22))
          let glimpse = peek ? max(0, 0.48 - progress * 1.4) : 0
          // Every week stays mounted so the first detent animation does not
          // pay for creating hidden rows; the cache keeps per-frame cost low.
          HStack(spacing: 0) {
            ForEach(0..<7, id: \.self) { col in
              let cell = cache.cell(row * 7 + col - month.offset, month: month,
                language: language.rawValue, locale: locale)
              dayButton(cell, column: column, progress: progress,
                todayText: todayText, todayStart: todayStart, now: now)
                .opacity(cell.outside ? 1 - progress : 1)
                .disabled(cell.outside && open)
                .accessibilityHidden(cell.outside && open)
            }
          }
          .modifier(NoteCalendarPeekMask(progress: peek && glimpse > 0 ? progress : nil))
          .position(x: (width + inset) / 2, y: center)
          .opacity(focused ? 1 : max(glimpse, progress * clearOfTitle))
          .allowsHitTesting(open || focused)
          .accessibilityHidden(!open && !focused)
        }
        controls(width: width, open: open, progress: progress, detail: detail)
        HStack(spacing: 8) {
          summary
          Spacer(minLength: 2)
          if store.onboarding.progress?.proactive != nil {
            NavigationLink { TormieAgenda(store: store) } label: {
              Label(language.text(.agendaTitle), systemImage: "calendar.badge.clock")
                .labelStyle(.iconOnly).frame(width: 44, height: 44)
            }.accessibilityIdentifier("calendar-agenda")
          }
        }.frame(minHeight: 44).padding(.horizontal, 8)
          .offset(y: height - 48).opacity(detail)
          .allowsHitTesting(open).accessibilityHidden(!open)
      }
      .frame(width: width, height: height, alignment: .topLeading)
      .clipped()
    }
    .frame(height: height)
    .padding(.horizontal, 14)
    .tint(liveGreen)
    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    .onChange(of: available, initial: true) { _, extra in
      if extra >= travel { fitsMonth = true }
      else if !expanded { fitsMonth = false }
    }
    .onChange(of: travel) { _, required in fitsMonth = available >= required }
    .task(id: LoadKey(start: month.start, retry: retry)) { await load() }
  }

  private func controls(width: CGFloat, open: Bool, progress: CGFloat, detail: CGFloat) -> some View {
    HStack(spacing: 0) {
      Button {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3, extraBounce: 0)) { expanded.toggle() }
      } label: {
        let style = Date.FormatStyle.dateTime.locale(locale)
        Text(month.start, format: open ? (width < 340 ? style.month(.abbreviated).year() : style.month(.wide).year())
          : style.month(.abbreviated))
          .font(open ? .title3.weight(.semibold) : .headline)
          .lineLimit(1).minimumScaleFactor(0.65)
          .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle())
      }
      .frame(maxWidth: open ? nil : max(44, width - 7 * 44 - 8), alignment: .leading)
      .accessibilityLabel(language.text(.navCalendar))
      .accessibilityValue(month.start.formatted(.dateTime.month(.wide).year().locale(locale)))
      .accessibilityIdentifier("workspace-calendar")
      Spacer(minLength: 0)
      HStack(spacing: 0) {
        monthButton(-1)
        Button(language.text(.calendarToday)) {
          let now = Date.now
          let today = NoteMonth(containing: now)
          select(today.day(today.calendar.component(.day, from: now) - 1))
        }.font(.subheadline.weight(.medium)).frame(minWidth: 44, minHeight: 44)
          .accessibilityIdentifier("calendar-today")
        monthButton(1)
      }.foregroundStyle(liveGreen).opacity(detail)
        .allowsHitTesting(open).accessibilityHidden(!open)
    }.buttonStyle(.plain).padding(.leading, 8).offset(y: 9 - 5 * progress)
  }

  private func monthButton(_ direction: Int) -> some View {
    Button {
      guard let date = month.calendar.date(byAdding: .month, value: direction, to: month.start) else { return }
      counts = nil
      adjacent = [:]
      failed = false
      month = NoteMonth(containing: date)
    } label: {
      Image(systemName: direction < 0 ? "chevron.left" : "chevron.right")
        .font(.body.weight(.medium)).frame(width: 44, height: 44).contentShape(Rectangle())
    }.accessibilityLabel(language.text(direction < 0 ? .calendarPrevious : .calendarNext))
      .accessibilityIdentifier(direction < 0 ? "calendar-previous" : "calendar-next")
  }

  private func dayButton(_ cell: NoteCalendarCell, column: CGFloat, progress: CGFloat,
    todayText: String, todayStart: Date, now: Date) -> some View {
    let day = cell.day
    let active = selected == day
    let today = day.start == todayStart
    let number = cell.outside ? adjacent[cell.index] : counts?[cell.index]
    let future = day.start > now && (number ?? 0) == 0
    let size = 12 + (min(38, column - 7) - 12) * progress
    let shape = RoundedRectangle(cornerRadius: 5 + 6 * progress, style: .continuous)
    let strength: Double = switch number ?? 0 {
    case 0: 0
    case 1: 0.22
    case 2: 0.44
    case 3...5: 0.82
    default: 1
    }
    let high = strength > 0.7 || active
    return Button { select(day) } label: {
      ZStack {
        shape.fill(active ? liveGreen : strength > 0 ? liveGreen.opacity(strength)
          : number == nil || future ? Color.clear : liveInk.opacity(0.07))
          .overlay {
            if active {
              shape.strokeBorder(livePaper, lineWidth: 1.5)
              shape.inset(by: -2).strokeBorder(liveGreen, lineWidth: 2)
            } else if today {
              shape.inset(by: -2).strokeBorder(liveGreen, lineWidth: 1)
            } else if number == nil || future {
              shape.strokeBorder(liveInk.opacity(0.22 * (future ? 1 - progress : 1)), lineWidth: 1)
            }
          }
          .frame(width: size, height: size)
        Text(cell.dayNumber)
          .font(.body.monospacedDigit().weight(active || today ? .semibold : .regular))
          .foregroundStyle(high ? livePaper : liveInk.opacity(future ? 0.45 : 1))
          .lineLimit(1).minimumScaleFactor(0.65)
          .opacity(max(0, (progress - 0.35) / 0.65))
      }.frame(width: column, height: 44).contentShape(Rectangle())
    }
    .buttonStyle(CalendarDayPress())
    .accessibilityLabel((today ? todayText + ", " : "") + cell.dateLabel)
    .accessibilityValue(number.map(noteCount) ?? "")
    .accessibilityAddTraits(active ? .isSelected : [])
    .accessibilityIdentifier(cell.identifier)
  }

  private func select(_ day: DateInterval) {
    guard current else { return }
    UISelectionFeedbackGenerator().selectionChanged()
    choose(day)
  }

  private func noteCount(_ n: Int) -> String {
    language.text(n == 1 ? .calendarOneNote : .calendarNotes).replacingOccurrences(of: "{n}", with: String(n))
  }

  @ViewBuilder private var summary: some View {
    if let counts {
      let days = counts.filter { $0 > 0 }.count
      let label = language.text(days == 1 ? .calendarOneDay : .calendarDays)
        .replacingOccurrences(of: "{n}", with: String(days))
      Text(noteCount(counts.reduce(0, +)) + " · " + label)
        .font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("calendar-summary")
    } else if failed {
      Button(language.text(.calendarUnavailable), systemImage: "arrow.clockwise") { retry += 1 }
        .font(.footnote).frame(minHeight: 44).accessibilityIdentifier("calendar-retry")
    } else {
      ProgressView().controlSize(.small)
    }
  }

  private struct LoadKey: Equatable { let start: Date; let retry: Int }

  private func load() async {
    let requested = month
    failed = false
    do {
      guard current, let owner = store.identity, let client = store.client else { throw WorkspaceError.notAuthenticated }
      let result = try await client.monthCounts(boundaries: requested.boundaries, owner: owner)
      guard current, !Task.isCancelled, requested == month else { return }
      counts = result
      // Only a week straddling a month edge needs one additional request.
      let outside = week.filter { $0 < 0 || $0 >= requested.dayCount }
      if let first = outside.first {
        let other = NoteMonth(containing: requested.gridDay(first).start)
        guard let values = try? await client.monthCounts(boundaries: other.boundaries, owner: owner),
          current, !Task.isCancelled, requested == month else { return }
        for index in outside {
          let date = requested.gridDay(index).start
          adjacent[index] = values[other.calendar.component(.day, from: date) - 1]
        }
      }
    } catch {
      guard current, !Task.isCancelled, requested == month else { return }
      failed = true
    }
  }
}

private struct NoteCalendarCell {
  let index: Int
  let day: DateInterval
  let dayNumber: String
  let dateLabel: String
  let outside: Bool
  let identifier: String
}

/// Reuses date math and localized strings across animation frames; only the
/// month or interface language invalidates them. Rows stay mounted, so the
/// cache is filled when the menu appears and reused by every detent frame.
private final class NoteCalendarDayCache {
  private var key = ""
  private var cells: [Int: NoteCalendarCell] = [:]
  private var weekdayLabels: [String] = []

  private func key(for month: NoteMonth, language: String) -> String {
    "\(Int(month.start.timeIntervalSince1970))|\(language)"
  }

  func prepare(month: NoteMonth, language: String) {
    let next = key(for: month, language: language)
    if next != key {
      key = next
      cells = [:]
      weekdayLabels = []
    }
  }

  func cell(_ index: Int, month: NoteMonth, language: String, locale: Locale) -> NoteCalendarCell {
    prepare(month: month, language: language)
    if let existing = cells[index] { return existing }
    let day = month.gridDay(index)
    let outside = index < 0 || index >= month.dayCount
    let cell = NoteCalendarCell(index: index, day: day,
      dayNumber: String(month.calendar.component(.day, from: day.start)),
      dateLabel: day.start.formatted(.dateTime.year().month().day().weekday().locale(locale)),
      outside: outside,
      identifier: outside ? "calendar-adjacent-\(index)" : "calendar-day-\(index + 1)")
    cells[index] = cell
    return cell
  }

  func weekdays(for month: NoteMonth, language: String, locale: Locale) -> [String] {
    prepare(month: month, language: language)
    if !weekdayLabels.isEmpty { return weekdayLabels }
    weekdayLabels = (0..<7).map { column in
      month.boundaries[(column + 7 - month.offset) % 7]
        .formatted(.dateTime.weekday(.abbreviated).locale(locale))
    }
    return weekdayLabels
  }
}

/// Only the fading peek row needs a gradient mask. Masking every week row
/// added an offscreen pass per row on every frame of the detent animation.
private struct NoteCalendarPeekMask: ViewModifier {
  let progress: CGFloat?
  @ViewBuilder func body(content: Content) -> some View {
    if let progress {
      content.mask {
        LinearGradient(colors: [.clear, .white], startPoint: UnitPoint(x: 0, y: 0.46 - progress),
          endPoint: UnitPoint(x: 0, y: 0.63 - progress))
      }
    } else { content }
  }
}

private struct CalendarDayPress: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.92 : 1)
      .opacity(configuration.isPressed ? 0.68 : 1)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
  }
}
