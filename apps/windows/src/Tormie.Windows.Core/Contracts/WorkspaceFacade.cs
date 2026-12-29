// The facade the WinUI presentation layer talks to. It owns session authority,
// local durability, the operation journal and sync; views only dispatch intents.
using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.Core.Contracts;

public enum ConnectionState { Unknown, Online, Offline, Degraded }

public enum SaveStage { Editing, SavedLocally, PendingSync, Acknowledged, Failed }

public sealed record WorkspaceState(
    bool SignedIn,
    SessionUser? User,
    string? Origin,
    ServiceConfig? Config,
    ConnectionState Connection,
    int PendingOperations,
    DateTimeOffset? LastSyncAt,
    string? LastError,
    bool RestoredFromCache)
{
    public static WorkspaceState Empty { get; } = new(false, null, null, null, ConnectionState.Unknown, 0, null, null, false);
    public Capabilities Capabilities => Config?.Capabilities ?? Capabilities.Empty;
}

public sealed record NoteListView(
    IReadOnlyList<NoteRecord> Notes,
    string? NextCursor,
    int Total,
    bool FromCache,
    string? NotesRevision,
    string? ScopeDescription);

public sealed record NoteDetailView(
    NoteRecord Note,
    IReadOnlyList<int> Versions,
    SaveStage Stage,
    string? PendingOperationId,
    string? LocalId,
    bool HasVersionConflict = false,
    IReadOnlyList<StagedAsset>? StagedAssets = null);

public sealed record CommitResult(
    string LocalId,
    string? RecordId,
    SaveStage Stage,
    OutboxOperation? Operation);

public sealed record OutboxView(IReadOnlyList<OutboxOperation> Operations, int Pending, int FailedRetryable, int FailedTerminal);

public sealed record SyncOutcome(
    bool Applied,
    int ChangesApplied,
    string Cursor,
    int PendingAfter,
    string? Error);

public sealed record SendOutcome(ChatMessage Message, RunInfo? Run, OutboxOperation? Operation, bool Queued);

/// <summary>The result of asking for a new conversation. A queued create has no service identity yet.</summary>
public sealed record ConversationCreateOutcome(Conversation? Conversation, OutboxOperation Operation, bool Queued);

public sealed record MessagesView(IReadOnlyList<ChatMessage> Messages, IReadOnlyList<RunInfo> Runs, string? NextCursor, bool FromCache, bool CallEligible = false);

/// <summary>UI-facing controller. Every method is safe to call from the UI thread.</summary>
public interface IWorkspaceController : IAsyncDisposable
{
    WorkspaceState State { get; }
    event EventHandler<WorkspaceState>? StateChanged;

    /// <summary>Restores a previously verified session and opens the local workspace.</summary>
    Task StartAsync(CancellationToken ct = default);

    Task<AuthOutcome> SignInAsync(string origin, string email, string password, CancellationToken ct = default);
    Task<AuthOutcome> RegisterAsync(string origin, string email, string password, CancellationToken ct = default);
    Task SignOutAsync(CancellationToken ct = default);
    Task<ServiceConfig> RefreshConfigAsync(CancellationToken ct = default);

    // Notes
    Task<NoteListView> LoadNotesAsync(NoteListQuery query, CancellationToken ct = default);
    Task<NoteDetailView> OpenNoteAsync(string recordId, CancellationToken ct = default, bool preferLocal = false);
    Task<Draft> GetDraftAsync(string contextKey, DraftKind kind, CancellationToken ct = default);
    Task SaveDraftAsync(Draft draft, CancellationToken ct = default);
    Task<CommitResult> CommitNoteAsync(Draft draft, CancellationToken ct = default);
    Task<CommitResult> UpdateNoteAsync(string recordId, string text, int expectedVersion, IReadOnlyList<StagedAsset>? newAssets, IReadOnlyList<string>? removeImageAssetIds, CancellationToken ct = default);
    /// <summary>
    /// Publishes the author's text on top of the version the service holds now, after an update was
    /// rejected as a version conflict. Nothing is merged on its own: the author asked for this.
    /// </summary>
    Task<CommitResult> RebaseNoteAsync(string recordId, string text, CancellationToken ct = default, IReadOnlyList<StagedAsset>? newAssets = null);
    Task<DeleteReceipt> DeleteNoteAsync(string recordId, int expectedVersion, CancellationToken ct = default);
    Task<RestoreReceipt> RestoreNoteAsync(string recordId, DateTimeOffset expectedDeletedAt, CancellationToken ct = default);
    Task<NoteVersionsPage> LoadVersionsAsync(string recordId, int? beforeVersion = null, CancellationToken ct = default);
    Task<NoteVersionSnapshot> OpenVersionAsync(string recordId, int version, CancellationToken ct = default);
    Task<NoteRecord?> RestoreVersionTextAsync(string recordId, int fromVersion, int expectedVersion, DateTimeOffset expectedUpdatedAt, CancellationToken ct = default);
    Task<IReadOnlyList<RelatedNote>> LoadRelatedAsync(string recordId, int version, string coordinate, CancellationToken ct = default);
    Task<StagedAsset> StageAssetAsync(string sourcePath, string fileName, string mimeType, CancellationToken ct = default);
    Task<string> ExportNoteAsync(string recordId, string destinationPath, CancellationToken ct = default);
    Task<Stream> DownloadOriginalAsync(string assetId, CancellationToken ct = default);
    Task<PlacesSnapshot> LoadPlacesAsync(string? recordId = null, CancellationToken ct = default);
    Task<PlaceSearchResult> SearchPlacesAsync(string query, string? recordId = null, bool discover = false, bool savedOnly = false, CancellationToken ct = default);
    Task<PlacesSnapshot> SetNotePlaceAsync(string recordId, string role, string? selectionToken, CancellationToken ct = default);

    // References and Chat
    IReadOnlyList<MessageSource> StagedReferences { get; }
    void StageReference(MessageSource source);
    void ClearStagedReferences();
    Task<Conversation[]> CachedConversationsAsync(CancellationToken ct = default) => Task.FromResult(Array.Empty<Conversation>());
    Task<ChatMessage[]> CachedMessagesAsync(string conversationId, CancellationToken ct = default) => Task.FromResult(Array.Empty<ChatMessage>());
    Task<IReadOnlyList<Conversation>> LoadConversationsAsync(CancellationToken ct = default);
    Task<ConversationCreateOutcome> CreateConversationAsync(string? title, CancellationToken ct = default);
    Task<MessagesView> LoadMessagesAsync(string conversationId, CancellationToken ct = default);
    Task<SendOutcome> SendChatAsync(string conversationId, string text, IReadOnlyList<MessageSource> sources, bool messageOnly, CancellationToken ct = default);
    Task<RunInfo?> RefreshRunAsync(string runId, CancellationToken ct = default);
    Task<RunInfo> CancelRunAsync(string runId, CancellationToken ct = default);

    // Delivery and sync
    Task<SyncOutcome> SyncNowAsync(CancellationToken ct = default);
    Task<OutboxView> LoadOutboxAsync(CancellationToken ct = default);
    Task RetryOperationAsync(string operationId, CancellationToken ct = default);
    Task DiscardOperationAsync(string operationId, CancellationToken ct = default);

    // Account surfaces
    Task<DevicesSnapshot> LoadDevicesAsync(CancellationToken ct = default);
    Task RevokeDeviceAsync(string deviceId, CancellationToken ct = default);
    Task<int> SignOutOtherDevicesAsync(CancellationToken ct = default);
    Task<PanelsSnapshot> LoadPanelsAsync(CancellationToken ct = default);
    Task<PanelDetail> LoadPanelAsync(string panelId, CancellationToken ct = default);
    Task<PanelDetail> CreatePanelItemAsync(string panelId, string title, string text, CancellationToken ct = default);
    Task<PanelDetail> UpdatePanelItemStatusAsync(string panelId, string itemId, string status, long expectedRevision, CancellationToken ct = default);
}

public sealed record AuthOutcome(bool Success, string? ErrorCode, string? Message, WorkspaceState State);
