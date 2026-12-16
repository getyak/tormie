import SwiftUI
import UIKit

/// Undo has its own exact, owner-bound receipt. New notifications replace the
/// presentation, never the identity held by an in-flight action or expiry task.
struct RecordTrashFeedback: View {
  @Bindable var store: WorkspaceStore
  var onOpenTrash: () -> Void
  var body: some View {
    VStack(spacing: 8) {
      if let error = store.recordTrashError {
        HStack(alignment: .top, spacing: 8) {
          Text(error).font(.subheadline).fixedSize(horizontal: false, vertical: true)
          Spacer(minLength: 0)
          Button(action: onOpenTrash) { Text("Trash").frame(minHeight: 44).contentShape(Rectangle()) }
          Button { store.dismissRecordTrashError() } label: {
            Image(systemName: "xmark").frame(width: 44, height: 44)
          }.accessibilityLabel("Dismiss Trash error")
        }.padding(12).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
          .accessibilityIdentifier("record-trash-error")
      }
      if let notice = store.recordTrashNotice, notice.owner == store.state?.identity {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 12) { notificationText; undo(notice) }
          // The one-line form needs 382pt and the banner is 361pt wide, so the words wrap
          // and Undo keeps the trailing edge instead of hanging under them on its own line.
          HStack(spacing: 12) { notificationText; Spacer(minLength: 0); undo(notice) }
        }.padding(.horizontal, 16).padding(.vertical, 10)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
          .accessibilityElement(children: .contain)
          .accessibilityIdentifier("record-deleted-notification")
      }
    }.frame(maxWidth: 540).tint(liveGreen)
      .onChange(of: store.recordTrashNotice?.id) { _, next in
        if next != nil {
          UIAccessibility.post(notification: .announcement,
            argument: "Deleted. Recover from Trash within 7 days. Undo available.")
        }
      }
      .task(id: store.recordTrashNotice?.id) {
        guard let notice = store.recordTrashNotice else { return }
        let remaining = max(0, 6 - Date().timeIntervalSince(notice.shownAt))
        do { try await Task.sleep(for: .seconds(remaining)) } catch { return }
        store.expireRecordTrashNotice(notice.id)
      }
  }
  private var notificationText: some View {
    Text("Deleted. Recover from Trash within 7 days.")
      .font(.subheadline).fixedSize(horizontal: false, vertical: true)
  }
  private func undo(_ notice: RecordTrashNotice) -> some View {
    Button { Task { await store.restoreRecord(notice.receipt, owner: notice.owner) } } label: {
      Text("Undo").font(.subheadline.weight(.semibold)).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
      .disabled(store.recordTrashBusy.contains(notice.receipt.recordID))
      .accessibilityIdentifier("record-delete-undo")
  }
}

struct RecordTrashSheet: View {
  @Bindable var store: WorkspaceStore
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var owner: WorkspaceIdentity?
  var body: some View {
    NavigationStack {
      List {
        if !store.supportsRecordTrash {
          Text("Trash is unavailable on this service.").foregroundStyle(.secondary)
        } else {
          if let error = store.recordTrashError {
            VStack(alignment: .leading, spacing: 8) {
              Text(error).font(.subheadline)
              Button("Retry loading Trash") { Task { await store.loadRecordTrash() } }
                .frame(minHeight: 44)
            }.accessibilityIdentifier("trash-loading-error")
          }
          if store.loadingRecordTrash && store.trashRecords.isEmpty {
            ProgressView("Loading Trash…").frame(maxWidth: .infinity, minHeight: 88)
          } else if store.hasLoadedRecordTrash && store.trashRecords.isEmpty && store.recordTrashError == nil {
            ContentUnavailableView(language.text(.iosTrashEmpty), systemImage: "trash",
              description: Text(language.text(.iosTrashHint)))
              .padding(.vertical, 40).listRowBackground(Color.clear)
              .accessibilityIdentifier("trash-empty")
          }
          ForEach(store.trashRecords) { item in
            Section {
              VStack(alignment: .leading, spacing: 10) {
                Text(item.record.text.isEmpty ? originalLabel(item.record) : item.record.text)
                  .font(.body).lineLimit(typeSize.isAccessibilitySize ? nil : 4).textSelection(.enabled)
                let layout = typeSize.isAccessibilitySize
                  ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                  : AnyLayout(HStackLayout(spacing: 12))
                layout {
                  Group {
                    if let date = RecordTimestamp.date(item.expiresAt) {
                      Text(language.text(.iosTrashUntil).replacingOccurrences(of: "{date}",
                        with: date.formatted(date: .abbreviated, time: .shortened)))
                    } else { Text("Expiry unavailable") }
                  }.font(.footnote).foregroundStyle(liveReadingAnnotation)
                    .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                  Button {
                    guard let owner else { return }
                    Task { await store.restoreRecord(item.receipt, owner: owner) }
                  } label: {
                    HStack(spacing: 6) {
                      if store.recordTrashBusy.contains(item.id) { ProgressView().controlSize(.small) }
                      Text(language.text(.iosTrashRestore)).font(.subheadline.weight(.semibold))
                    }.padding(.horizontal, 14).padding(.vertical, 8)
                      .foregroundStyle(liveGreen).background(liveGreen.opacity(0.10), in: Capsule())
                      .frame(minHeight: 44).contentShape(Rectangle())
                  }.buttonStyle(.plain).fixedSize()
                    .disabled(owner != store.state?.identity || store.recordTrashBusy.contains(item.id))
                    .accessibilityLabel(language.text(.iosTrashRestoreNote))
                    .accessibilityIdentifier("trash-restore-" + item.id)
                }
              }.padding(.top, 6).accessibilityElement(children: .contain)
            }
          }
          if store.nextTrashCursor != nil {
            Button("Load more deleted notes") { Task { await store.loadRecordTrash(more: true) } }
              .disabled(store.loadingRecordTrash).frame(minHeight: 44)
          }
        }
      }.workspaceList().navigationTitle(language.text(.navTrash)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarLeading) { WorkspaceCloseButton { dismiss() } } }
        .refreshable { await store.loadRecordTrash() }
        .task { owner = store.state?.identity; await store.loadRecordTrash() }
        .onChange(of: store.state?.identity) { _, next in if next != owner { dismiss() } }
        .tint(liveGreen).accessibilityIdentifier("record-trash")
    }
  }
  private func originalLabel(_ record: ServiceRecord) -> String {
    record.assets?.first?.filename ?? (record.kind == "audio" ? "Original audio" : "Original attachment")
  }
}
