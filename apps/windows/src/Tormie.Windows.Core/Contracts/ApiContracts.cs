// Tormie Windows client core — shared contracts.
// These types are the seam between the WinUI presentation layer and the core.
// They mirror the active Tormie API v1 shapes (docs/api-v1.md) without adding
// product behavior that the service does not advertise.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Tormie.Windows.Core.Contracts;

/// <summary>Bootstrap configuration from GET /api/v1/config.</summary>
public sealed record ServiceConfig(
    string Product,
    AuthInfo Auth,
    Capabilities Capabilities,
    Limits Limits,
    string ApiVersion,
    string Origin);

public sealed record AuthInfo(
    string Mode,
    IReadOnlyDictionary<string, bool> Providers,
    bool IdentityLinking,
    string? IdentityPolicy);

/// <summary>Advertised capability flags. Unknown flags stay absent.</summary>
public sealed record Capabilities(IReadOnlyDictionary<string, bool> Flags)
{
    public static readonly Capabilities Empty = new(new Dictionary<string, bool>(StringComparer.Ordinal));
    public bool Has(string name) => Flags.TryGetValue(name, out var value) && value;
    public bool Has(string name, bool fallback) => Flags.TryGetValue(name, out var value) ? value : fallback;
}

public sealed record Limits(int RecordPage, int MessagePage, int? TrashRetentionDays);

public sealed record SessionUser(string Id, string Email, IReadOnlyList<string> Providers);

public sealed record SessionInfo(
    SessionUser? User,
    DateTimeOffset? ExpiresAt,
    string? Realm,
    string? AccessToken,
    long? SyncSeq)
{
    public bool IsSignedIn => User is not null;
}

public sealed record RecordAsset(
    string Id,
    string Sha256,
    string Filename,
    string MimeType,
    long SizeBytes,
    string Url);

public sealed record RecordMeta(
    int SchemaVersion,
    string? Source,
    string? SourceId,
    string? SourceHash,
    string? Timezone,
    string? OriginalHtml,
    string? CaptureContextJson);

public sealed record NoteRecord(
    string Id,
    string UserId,
    string Text,
    string Kind,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    DateTimeOffset CapturedAt,
    int Version,
    IReadOnlyList<string> Tags,
    IReadOnlyList<RecordAsset> Assets,
    RecordMeta Meta,
    DateTimeOffset? DeletedAt,
    long? SyncSeq)
{
    public bool IsDeleted => DeletedAt is not null;
}

public sealed record NotePage(
    IReadOnlyList<NoteRecord> Records,
    string? NextCursor,
    int Total,
    DateTimeOffset ServerTime,
    string? SortScope,
    string? NotesRevision,
    bool Unchanged,
    string? TagScope);

public sealed record NoteListQuery(
    int Limit,
    string? Cursor,
    string? Query,
    string Sort = "newest",
    string? Tag = null,
    string? CapturedFrom = null,
    string? CapturedBefore = null,
    string? IfRevision = null,
    bool MatchKeywords = false);

public sealed record NoteCreateInput(
    string? Id,
    string Text,
    string Kind,
    DateTimeOffset? CapturedAt,
    IReadOnlyList<string> Tags,
    IReadOnlyList<string> AssetIds,
    string Source,
    string? Timezone,
    string? CaptureContextJson,
    string? TranscriptAssetId = null,
    bool TranscriptEdited = false);

public sealed record NoteUpdateInput(
    string Text,
    int ExpectedVersion,
    IReadOnlyList<string>? Tags,
    IReadOnlyList<string>? MetadataTags,
    IReadOnlyList<string>? AppendAssetIds,
    IReadOnlyList<string>? RemoveImageAssetIds);

/// <param name="CanRestore">
/// False when the deletion retired an original the service never held, so there is nothing in
/// Trash to restore. The surface must not offer an undo it cannot honour.
/// </param>
public sealed record DeleteReceipt(string RecordId, int Version, DateTimeOffset DeletedAt, DateTimeOffset ExpiresAt, long? SyncSeq, bool CanRestore = true);

public sealed record RestoreReceipt(NoteRecord Record, long? SyncSeq);

public sealed record NoteVersionSnapshot(NoteRecord Record, int Version, string? Coordinate);

public sealed record NoteVersionsPage(NoteRecord Record, int CurrentVersion, IReadOnlyList<int> Versions, int? NextBeforeVersion);

public sealed record RelatedNote(string Ref, DateTimeOffset CapturedAt, string Preview, IReadOnlyList<string> MatchedTerms);

public sealed record AssetUpload(
    string FileName,
    string MimeType,
    Stream Content,
    string Sha256,
    string? RecordId);

public sealed record MessageSource(string RecordId, int Version, string? Quote, string? Coordinate);

public sealed record ChatMessage(
    string Id,
    string ConversationId,
    string Role,
    string Text,
    IReadOnlyList<MessageSource> Sources,
    DateTimeOffset CreatedAt,
    string Status,
    string? AgentId = null,
    string? AgentName = null);

public sealed record MessagePage(IReadOnlyList<ChatMessage> Messages, string? NextCursor, IReadOnlyList<RunInfo> Runs, bool CallEligible = false);

public sealed record Conversation(string Id, string Title, DateTimeOffset UpdatedAt);

public sealed record RunInfo(
    string Id,
    string Status,
    string? Error,
    string? MessageId,
    string? ContextMode,
    bool CanRetry,
    string? RetryOf = null);

public sealed record MessageSendInput(
    string? Id,
    string? ConversationId,
    string Text,
    IReadOnlyList<MessageSource> Sources,
    bool RequestAi = true,
    bool AcceptWhileReplying = false,
    bool NoteResearch = false);

public sealed record SendMessageResult(ChatMessage Message, RunInfo? Run);

public sealed record SyncChange(long Seq, string Entity, string Id, string Operation, JsonElement Data);

public sealed record SyncPage(IReadOnlyList<SyncChange> Changes, string Cursor, bool HasMore, DateTimeOffset ServerTime);

public sealed record DeviceEntry(
    string Id,
    string Client,
    string? Platform,
    string? Browser,
    string SignInMethod,
    DateTimeOffset CreatedAt,
    DateTimeOffset? LastSeenAt,
    DateTimeOffset? EndedAt,
    DateTimeOffset ExpiresAt,
    string Status,
    bool Current);

public sealed record DevicesSnapshot(string UserId, DateTimeOffset ServerTime, IReadOnlyList<DeviceEntry> Devices, IReadOnlyList<DeviceEntry> RecentSignIns);

public sealed record PanelItemSource(string RecordId, int Version, string Quote, string? Coordinate);

public sealed record PanelItem(
    string Id,
    string PanelId,
    string Title,
    string Text,
    string Status,
    long Revision,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<PanelItemSource> Sources);

public sealed record PanelSummary(string Id, string Title, string Kind, DateTimeOffset UpdatedAt);

public sealed record PanelDetail(PanelSummary Panel, IReadOnlyList<PanelItem> Items);

public sealed record PanelsSnapshot(IReadOnlyList<PanelSummary> Panels, JsonElement Settings, JsonElement Pending);

public sealed record NoteFeedbackResult(RunInfo Run);

/// <summary>Transport-level failure with the service's own error contract.</summary>
public sealed class ApiException : Exception
{
    public ApiException(int status, string code, string message, bool retryable, string? requestId, string? body = null)
        : base(message)
    {
        Status = status;
        Code = code;
        Retryable = retryable;
        RequestId = requestId;
        Body = body;
    }

    public int Status { get; }
    public string Code { get; }
    public bool Retryable { get; }
    public string? RequestId { get; }
    public string? Body { get; }

    public bool IsUnauthorized => Status == 401;
    public bool IsForbidden => Status == 403;
    public bool IsConflict => Status == 409;
    public bool IsRateLimited => Status == 429;
    public bool IsVersionConflict => Status == 409 && (Code.Contains("version", StringComparison.OrdinalIgnoreCase) || Code.Contains("conflict", StringComparison.OrdinalIgnoreCase));
    public bool IsUserContextMismatch => Code == "user_context_mismatch";
    public bool IsUserContextRequired => Code == "user_context_required";
    public bool IsTerminal => !Retryable && Status is >= 400 and < 500 && Status != 429 && Status != 408;

    public static ApiException Transport(string message, Exception? inner = null) =>
        new(0, "transport", message, true, null) { Source = inner?.GetType().Name };
}

/// <summary>Session-bound HTTP transport for the active API v1 surface.</summary>
public interface ITormieApiClient
{
    string Origin { get; }
    SessionInfo? BoundSession { get; }

    void Bind(SessionInfo session);

    Task<ServiceConfig> GetConfigAsync(CancellationToken ct = default);
    Task<SessionInfo> GetSessionAsync(CancellationToken ct = default);
    Task<SessionInfo> SignInAsync(string email, string password, CancellationToken ct = default);
    Task<SessionInfo> RegisterAsync(string email, string password, CancellationToken ct = default);
    Task SignOutAsync(CancellationToken ct = default);

    Task<NotePage> ListNotesAsync(NoteListQuery query, CancellationToken ct = default);
    Task<(NoteRecord Record, IReadOnlyList<int> Versions)> GetNoteAsync(string id, CancellationToken ct = default);
    Task<NoteVersionsPage> GetVersionsAsync(string id, int? beforeVersion = null, CancellationToken ct = default);
    Task<NoteVersionSnapshot> GetVersionAsync(string id, int version, CancellationToken ct = default);
    Task<IReadOnlyList<RelatedNote>> GetRelatedAsync(string id, int version, string coordinate, CancellationToken ct = default);
    Task<(NoteRecord Record, string FeedbackStatus)> CreateNoteAsync(NoteCreateInput input, string idempotencyKey, CancellationToken ct = default);
    Task<NoteRecord> UpdateNoteAsync(string id, NoteUpdateInput input, string idempotencyKey, CancellationToken ct = default);
    Task<DeleteReceipt> DeleteNoteAsync(string id, int expectedVersion, string idempotencyKey, CancellationToken ct = default);
    Task<RestoreReceipt> RestoreNoteAsync(string id, DateTimeOffset expectedDeletedAt, string idempotencyKey, CancellationToken ct = default);
    Task<NoteRecord> RestoreTextAsync(string id, int fromVersion, int expectedVersion, string idempotencyKey, DateTimeOffset? expectedUpdatedAt = null, CancellationToken ct = default);
    Task<NoteFeedbackResult> RequestFeedbackAsync(string id, int? expectedVersion, string idempotencyKey, CancellationToken ct = default);

    Task<PlacesSnapshot> GetPlacesAsync(string? recordId = null, CancellationToken ct = default);
    Task<PlaceSearchResult> SearchPlacesAsync(string query, string? recordId = null, bool discover = false, bool savedOnly = false, CancellationToken ct = default);
    Task<PlacesSnapshot> SetNotePlaceAsync(string recordId, string role, string? selectionToken, CancellationToken ct = default);

    Task<RecordAsset> UploadAssetAsync(AssetUpload upload, CancellationToken ct = default);
    Task<Stream> DownloadAssetAsync(string assetId, CancellationToken ct = default);

    Task<IReadOnlyList<Conversation>> ListConversationsAsync(CancellationToken ct = default);
    /// <summary>The account's shared primary conversation, which the message-only intent requires.</summary>
    Task<Conversation> GetPrimaryConversationAsync(CancellationToken ct = default);
    /// <summary>Creates a topic conversation. The caller supplies a stable Idempotency-Key so a replay after a lost acknowledgement resolves to the original receipt.</summary>
    Task<Conversation> CreateConversationAsync(string? title, string idempotencyKey, CancellationToken ct = default);
    Task<MessagePage> ListMessagesAsync(string conversationId, int limit, string? cursor, CancellationToken ct = default);
    Task<SendMessageResult> SendMessageAsync(MessageSendInput input, string idempotencyKey, CancellationToken ct = default);
    Task<SendMessageResult> SendMessageOnlyAsync(MessageSendInput input, string idempotencyKey, CancellationToken ct = default);
    Task<RunInfo> GetRunAsync(string runId, CancellationToken ct = default);
    Task<RunInfo> CancelRunAsync(string runId, CancellationToken ct = default);
    Task<RunInfo> RetryRunAsync(string runId, CancellationToken ct = default);

    Task<SyncPage> GetSyncAsync(string cursor, int limit, CancellationToken ct = default);
    Task<DevicesSnapshot> GetDevicesAsync(CancellationToken ct = default);
    Task RevokeDeviceAsync(string deviceId, CancellationToken ct = default);
    Task<int> SignOutOtherDevicesAsync(CancellationToken ct = default);

    Task<PanelsSnapshot> GetPanelsAsync(CancellationToken ct = default);
    Task<PanelDetail> GetPanelAsync(string panelId, CancellationToken ct = default);
    Task<PanelDetail> CreatePanelItemAsync(string panelId, string title, string text, string idempotencyKey, CancellationToken ct = default);
    Task<PanelDetail> UpdatePanelItemStatusAsync(string panelId, string itemId, string status, long expectedRevision, string idempotencyKey, CancellationToken ct = default);
}
