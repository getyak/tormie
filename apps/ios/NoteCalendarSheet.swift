import SwiftUI

struct NoteCalendarSheet: View {
  let store: WorkspaceStore
  let epoch: UUID
  let choose: (DateInterval?) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var month: NoteMonth
  @State private var counts: [Int]?
  @State private var failed = false
  @State private var retry = 0

  init(store: WorkspaceStore, epoch: UUID, choose: @escaping (DateInterval?) -> Void) {
    self.store = store
    self.epoch = epoch
    self.choose = choose
    _month = State(initialValue: NoteMonth(containing: store.recordTagScope.selectedDay?.start ?? .now))
  }

  private var locale: Locale { Locale(identifier: language.rawValue) }
  private var current: Bool { store.connectionOwnerEpoch == epoch }
  private var selected: DateInterval? { store.recordTagScope.selectedDay }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 12) {
          controls
          Grid(horizontalSpacing: 0, verticalSpacing: 2) {
            GridRow {
              ForEach(0..<7, id: \.self) { index in
                let date = month.boundaries[(index + 7 - month.offset) % 7]
                Text(date, format: .dateTime.weekday(.narrow).locale(locale))
                  .font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
              }
            }
            ForEach(0..<month.weekCount, id: \.self) { row in
              GridRow {
                ForEach(0..<7, id: \.self) { column in
                  let index = row * 7 + column - month.offset
                  if index >= 0 && index < month.dayCount {
                    dayButton(index)
                  } else {
                    Color.clear.gridCellUnsizedAxes([.horizontal, .vertical]).accessibilityHidden(true)
                  }
                }
              }
            }
          }.dynamicTypeSize(...DynamicTypeSize.xxxLarge)
          summary
          if store.onboarding.progress?.proactive != nil {
            NavigationLink { TormieAgenda(store: store) } label: {
              Label(language.text(.agendaTitle), systemImage: "calendar.badge.clock")
                .frame(maxWidth: .infinity, minHeight: 44)
            }.accessibilityIdentifier("calendar-agenda")
          }
        }.padding(.horizontal, 12).padding(.bottom, 12)
      }
      .scrollBounceBehavior(.basedOnSize)
      .navigationTitle(language.text(.calendarTitle))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(role: .close) { dismiss() } }
        ToolbarItem(placement: .primaryAction) {
          Button(language.text(.calendarToday)) {
            let now = Date.now
            let today = NoteMonth(containing: now)
            select(today.day(today.calendar.component(.day, from: now) - 1))
          }.accessibilityIdentifier("calendar-today")
        }
      }
    }
    .tint(liveGreen)
    .background(livePaper)
    .presentationBackground(livePaper)
    .presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.height(240 + CGFloat(month.weekCount) * 46), .large])
    .presentationDragIndicator(.visible)
    .onChange(of: current, initial: true) { _, valid in if !valid { dismiss() } }
    .task(id: LoadKey(start: month.start, retry: retry)) { await load() }
  }

  private var controls: some View {
    HStack(spacing: 0) {
      Text(month.start, format: .dateTime.month(.wide).year().locale(locale))
        .font(.headline).accessibilityAddTraits(.isHeader).padding(.leading, 12)
      Spacer()
      ForEach([-1, 1], id: \.self) { direction in
        Button {
          guard let date = month.calendar.date(byAdding: .month, value: direction, to: month.start) else { return }
          counts = nil
          failed = false
          month = NoteMonth(containing: date)
        } label: {
          Image(systemName: direction < 0 ? "chevron.left" : "chevron.right")
            .font(.body.weight(.medium)).frame(width: 44, height: 44).contentShape(Rectangle())
        }.accessibilityLabel(language.text(direction < 0 ? .calendarPrevious : .calendarNext))
          .accessibilityIdentifier(direction < 0 ? "calendar-previous" : "calendar-next")
      }
    }.buttonStyle(.plain)
  }

  private func dayButton(_ index: Int) -> some View {
    let day = month.day(index)
    let active = selected == day
    let today = month.calendar.isDateInToday(day.start)
    let number = counts?[index]
    let date = day.start.formatted(.dateTime.year().month().day().weekday().locale(locale))
    return Button { select(active ? nil : day) } label: {
      Text(String(index + 1))
        .font(.body.monospacedDigit().weight(active || today ? .semibold : .regular))
        .lineLimit(1).minimumScaleFactor(0.8)
        .foregroundStyle(active ? livePaper : liveInk)
        .frame(width: 38, height: 38)
        .background(active ? liveGreen : today ? liveInk.opacity(0.07) : .clear, in: Circle())
        .overlay(alignment: .bottom) {
          if let number, number > 0 {
            let intensity = number >= 6 ? 1.0 : number >= 3 ? 0.8 : number == 2 ? 0.65 : 0.5
            Circle().fill(active ? livePaper : liveGreen.opacity(intensity))
              .frame(width: 4, height: 4).padding(.bottom, 3)
          }
        }
        .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain)
      .accessibilityLabel((today ? language.text(.calendarToday) + ", " : "") + date)
      .accessibilityValue(number.map(noteCount) ?? "")
      .accessibilityAddTraits(active ? .isSelected : [])
      .accessibilityIdentifier("calendar-day-\(index + 1)")
  }

  private func select(_ day: DateInterval?) {
    guard current else { return }
    choose(day)
    dismiss()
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
    } catch {
      guard current, !Task.isCancelled, requested == month else { return }
      failed = true
    }
  }
}
