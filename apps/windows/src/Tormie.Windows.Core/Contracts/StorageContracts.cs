// Local durability seams: OS-protected credentials, per-account filesystem and
// the transactional local store (drafts, cached originals, operation journal).
using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.Core.Contracts;

/// <summary>Normalized service origin plus verified account UUID.</summary>
public sealed record WorkspaceKey(string Origin, string UserId)
{
    public string DirectoryName => Sanitize(Origin) + "__" + Sanitize(UserId);

    private static string Sanitize(string value)
    {
        var chars = value.ToCharArray();
        for (var i = 0; i < chars.Length; i++)
        {
            var c = chars[i];
            if (!(char.IsLetterOrDigit(c) || c is '-' or '.' or '_')) chars[i] = '_';
        }
        return new string(chars);
    }
}

/// <summary>Per-user OS-protected credential custody (DPAPI CurrentUser in the app).</summary>
public interface ICredentialVault
{
    Task<string?> ReadSecretAsync(string name, CancellationToken ct = default);
    Task WriteSecretAsync(string name, string secret, CancellationToken ct = default);
    Task DeleteSecretAsync(string name, CancellationToken ct = default);
}

/// <summary>Persisted verified session metadata; the secret itself lives in the vault.</summary>
public sealed record StoredSession(
    string Origin,
    string UserId,
    string Email,
    DateTimeOffset ExpiresAt,
    string VaultSecretName,
    long? SyncSeq);

public interface ISessionStore
{
    Task<StoredSession?> LoadAsync(CancellationToken ct = default);
    Task SaveAsync(StoredSession session, CancellationToken ct = default);
    Task ClearAsync(CancellationToken ct = default);
}

/// <summary>Private per-user filesystem layout partitioned by origin and verified UUID.</summary>
public interface IWorkspaceFileSystem
{
    string Root { get; }
    string DirectoryFor(WorkspaceKey key, string purpose);
    string StagingDirectoryFor(WorkspaceKey key);
    string OriginalsDirectoryFor(WorkspaceKey key);
    void EnsurePrivateDirectory(string path);
}

// Present only for a recording made in this draft. File attachments never opt into ASR.
public sealed record VoiceDraft(string? FinalText, bool TranscribeOnSave);

public sealed record StagedAsset(
    string LocalId,
    string FileName,
    string MimeType,
    long SizeBytes,
    string Sha256,
    string LocalPath,
    string? UploadedAssetId = null,
    VoiceDraft? Voice = null);

public enum DraftKind { Note, Chat }

public sealed record Draft(
    string ContextKey,
    DraftKind Kind,
    string Text,
    IReadOnlyList<StagedAsset> Assets,
    string? BaseRecordId,
    int? BaseVersion,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<MessageSource> References);

public enum OutboxKind
{
    AssetUpload,
    NoteCreate,
    NoteUpdate,
    NoteDelete,
    NoteRestore,
    NoteTextRestoration,
    MessageSend,
    MessageOnlySend,
    ConversationCreate,
    PanelItemCreate,
    PanelItemStatus,
    VoiceTranscription
}

public enum OutboxState { Pending, InFlight, Completed, FailedRetryable, FailedTerminal }

public sealed record OutboxOperation(
    string Id,
    OutboxKind Kind,
    string StableKey,
    string PayloadJson,
    string? RecordId,
    int? ExpectedVersion,
    OutboxState State,
    int Attempts,
    string? LastError,
    string? ReceiptJson,
    IReadOnlyList<string> DependsOn,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record LocalNoteRow(
    string Id,
    string Text,
    string Kind,
    DateTimeOffset CapturedAt,
    DateTimeOffset UpdatedAt,
    int Version,
    string TagsJson,
    string AssetsJson,
    string MetaJson,
    string LocalState,
    string? PendingOperationId,
    long? SyncSeq);

/// <summary>Transactional local metadata store for one workspace.</summary>
public interface ILocalStore : IAsyncDisposable
{
    WorkspaceKey Key { get; }

    Task InitializeAsync(CancellationToken ct = default);

    // Drafts
    Task<Draft?> GetDraftAsync(string contextKey, CancellationToken ct = default);
    Task<IReadOnlyList<Draft>> ListDraftsAsync(DraftKind kind, CancellationToken ct = default);
    Task SaveDraftAsync(Draft draft, CancellationToken ct = default);
    Task DeleteDraftAsync(string contextKey, CancellationToken ct = default);

    // Recently opened chat pages, scoped to this account database.
    Task<T[]> ReadChatPageAsync<T>(string key, CancellationToken ct = default);
    Task WriteChatPageAsync<T>(string key, IReadOnlyList<T> rows, CancellationToken ct = default);

    // Cached originals
    /// <summary>
    /// Caches server originals. With <paramref name="respectPendingOperations"/> the
    /// local text of a note that still has an undelivered operation is preserved, so a
    /// read-back never destroys the author's unsent original.
    /// </summary>
    Task UpsertNotesAsync(IEnumerable<NoteRecord> records, CancellationToken ct = default);
    Task ForceUpsertNotesAsync(IEnumerable<NoteRecord> records, CancellationToken ct = default);
    Task<NoteRecord?> GetNoteAsync(string id, CancellationToken ct = default);
    Task<IReadOnlyList<NoteRecord>> QueryNotesAsync(string? query, int limit, CancellationToken ct = default);
    Task MarkNoteDeletedAsync(string id, DateTimeOffset deletedAt, CancellationToken ct = default);
    Task<long> CountNotesAsync(CancellationToken ct = default);

    // Operation journal
    Task<OutboxOperation> EnqueueAsync(OutboxOperation operation, CancellationToken ct = default);
    Task<IReadOnlyList<OutboxOperation>> ListOperationsAsync(OutboxState? state = null, CancellationToken ct = default);
    Task<OutboxOperation?> GetOperationAsync(string id, CancellationToken ct = default);
    Task<OutboxOperation?> FindByStableKeyAsync(string stableKey, CancellationToken ct = default);
    Task UpdateOperationAsync(OutboxOperation operation, CancellationToken ct = default);
    Task<int> PendingCountAsync(CancellationToken ct = default);

    // Sync cursor
    Task<string> GetSyncCursorAsync(CancellationToken ct = default);
    Task SetSyncCursorAsync(string cursor, CancellationToken ct = default);

    /// <summary>
    /// Applies one sync page and advances the cursor in a single transaction.
    /// Per-record sequence barriers keep a newer confirmed local action from
    /// being undone by an older or equal event.
    /// </summary>
    Task<int> ApplySyncBatchAsync(IReadOnlyList<SyncChange> changes, string cursor, CancellationToken ct = default);

    // Asset staging
    Task<StagedAsset> StageAssetAsync(string sourcePath, string fileName, string mimeType, CancellationToken ct = default);
    Task<string?> GetStagedPathAsync(string localId, CancellationToken ct = default);
    Task<string?> GetUploadedAssetIdAsync(string localId, CancellationToken ct = default);
    Task SetUploadedAssetIdAsync(string localId, string assetId, CancellationToken ct = default);
    Task<IReadOnlyList<StagedAsset>> ListStagedAssetsAsync(CancellationToken ct = default);

    // Local notes created offline that have no server identity yet
    Task<LocalNoteRow> SaveLocalNoteAsync(LocalNoteRow row, CancellationToken ct = default);
    Task<LocalNoteRow?> GetLocalNoteAsync(string id, CancellationToken ct = default);
    Task<IReadOnlyList<LocalNoteRow>> ListLocalNotesAsync(CancellationToken ct = default);
    Task DeleteLocalNoteAsync(string id, CancellationToken ct = default);

    // Transactions
    Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken ct = default);
}

public interface ILocalStoreFactory
{
    Task<ILocalStore> OpenAsync(WorkspaceKey key, CancellationToken ct = default);
}

public interface IClock
{
    DateTimeOffset UtcNow { get; }
}

public interface ILogSink
{
    void Info(string message);
    void Warn(string message);
    void Error(string message, Exception? error = null);
}
