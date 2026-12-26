using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Storage;
using Tormie.Windows.Core.Transport;
using Tormie.Windows.Core.Workspace;

namespace Tormie.Windows.Tests;

/// <summary>Scriptable in-memory service double. It exercises the real transport and controller code paths.</summary>
public sealed class FakeApiClient : ITormieApiClient
{
    public string Origin { get; }
    public SessionInfo? BoundSession { get; private set; }

    public bool Reachable { get; set; } = true;
    public NoteCreateInput? LastCreate { get; private set; }
    public int CreateCalls { get; private set; }
    public int UpdateCalls { get; private set; }
    public int UploadCalls { get; private set; }
    public int MessageCalls { get; private set; }
    public int ConversationCalls { get; private set; }
    public List<string> ConversationKeys { get; } = new();

    public List<string> IdempotencyKeys { get; } = new();
    public List<(string RecordId, DateTimeOffset Expected)> RestoreCalls { get; } = new();
    public Dictionary<string, DateTimeOffset> AdmittedDeletions { get; } = new();
    public List<MessageSendInput> SentMessages { get; } = new();
    public Dictionary<string, NoteRecord> Server { get; } = new();
    public Dictionary<string, string> Receipts { get; } = new();
    public Dictionary<string, List<SyncChange>> SyncPages { get; } = new();
    public string Cursor { get; set; } = "0";

    /// <summary>When set, the next matching write loses its acknowledgement after the service commits.</summary>
    public Func<string, bool>? DropAcknowledgement { get; set; }

    /// <summary>When set, the next matching write is rejected with this failure after the service commits.</summary>
    public Func<string, ApiException?>? FailAfterCommit { get; set; }

    public int? ForcedVersionConflictOnUpdate { get; set; }

    public FakeApiClient(string origin = "http://127.0.0.1:4173") => Origin = origin;

    public void Bind(SessionInfo session) => BoundSession = session;

    private void EnsureReachable()
    {
        if (!Reachable) throw ApiException.Transport("The service is unreachable.");
    }

    public Task<ServiceConfig> GetConfigAsync(CancellationToken ct = default)
    {
        EnsureReachable();
        return Task.FromResult(new ServiceConfig(
            "Tormie",
            new AuthInfo("server", new Dictionary<string, bool> { ["email"] = true }, true, "email-scoped-v1"),
            new Capabilities(new Dictionary<string, bool>
            {
                ["sync"] = true,
                ["ai"] = true,
                ["exact_record_versions"] = true,
                ["record_version_pages"] = true,
                ["record_text_restoration"] = true,
                ["record_layer_restoration"] = true,
                ["related_note_sources"] = true,
                ["note_attachment_edits"] = true,
                ["note_image_removal"] = true,
                ["message_only_chat"] = true,
                ["spaces_panel"] = true
            }),
            new Limits(60, 60, 7),
            "1",
            Origin));
    }

    public Task<SessionInfo> GetSessionAsync(CancellationToken ct = default)
    {
        EnsureReachable();
        return Task.FromResult(BoundSession ?? new SessionInfo(null, null, null, null, null));
    }

    public Task<SessionInfo> SignInAsync(string email, string password, CancellationToken ct = default)
    {
        EnsureReachable();
        if (password == "wrong") throw new ApiException(401, "invalid_credentials", "That email and password do not match.", false, "req-1");
        var user = new SessionUser("11111111-1111-4111-8111-111111111111", email, new[] { "email" });
        return Task.FromResult(new SessionInfo(user, DateTimeOffset.UtcNow.AddDays(400), Origin, "token-" + email, 0));
    }

    public Task<SessionInfo> RegisterAsync(string email, string password, CancellationToken ct = default) => SignInAsync(email, password, ct);

    public Task SignOutAsync(CancellationToken ct = default)
    {
        BoundSession = null;
        return Task.CompletedTask;
    }

    public Task<NotePage> ListNotesAsync(NoteListQuery query, CancellationToken ct = default)
    {
        EnsureReachable();
        var records = Server.Values.Where(record => record.DeletedAt is null).OrderByDescending(record => record.CapturedAt).Take(query.Limit).ToList();
        return Task.FromResult(new NotePage(records, null, records.Count, DateTimeOffset.UtcNow, query.Sort, null, false, null));
    }

    public Task<(NoteRecord Record, IReadOnlyList<int> Versions)> GetNoteAsync(string id, CancellationToken ct = default)
    {
        EnsureReachable();
        if (!Server.TryGetValue(id, out var record)) throw new ApiException(404, "record_not_found", "That note is not available.", false, null);
        return Task.FromResult((record, (IReadOnlyList<int>)new[] { record.Version }));
    }

    public Task<NoteVersionsPage> GetVersionsAsync(string id, int? beforeVersion = null, CancellationToken ct = default)
    {
        EnsureReachable();
        var record = Server[id];
        return Task.FromResult(new NoteVersionsPage(record, record.Version, new[] { record.Version }, null));
    }

    public Task<NoteVersionSnapshot> GetVersionAsync(string id, int version, CancellationToken ct = default)
    {
        EnsureReachable();
        return Task.FromResult(new NoteVersionSnapshot(Server[id], version, "original_text"));
    }

    public Task<IReadOnlyList<RelatedNote>> GetRelatedAsync(string id, int version, string coordinate, CancellationToken ct = default) =>
        Task.FromResult((IReadOnlyList<RelatedNote>)Array.Empty<RelatedNote>());

    public Task<(NoteRecord Record, string FeedbackStatus)> CreateNoteAsync(NoteCreateInput input, string idempotencyKey, CancellationToken ct = default)
    {
        EnsureReachable();
        LastCreate = input;
        CreateCalls++;
        IdempotencyKeys.Add(idempotencyKey);
        if (Receipts.TryGetValue(idempotencyKey, out var existing))
        {
            // Replay of the same key returns the original receipt.
            return Task.FromResult((Server[existing], "not_requested"));
        }

        var id = string.IsNullOrEmpty(input.Id) ? Guid.NewGuid().ToString() : input.Id!;
        var record = new NoteRecord(
            id,
            BoundSession?.User?.Id ?? "user",
            input.Text,
            input.Kind,
            DateTimeOffset.UtcNow,
            DateTimeOffset.UtcNow,
            input.CapturedAt ?? DateTimeOffset.UtcNow,
            1,
            input.Tags,
            Array.Empty<RecordAsset>(),
            new RecordMeta(1, input.Source, null, null, input.Timezone, null, null),
            null,
            1);
        Server[id] = record;
        Receipts[idempotencyKey] = id;

        if (FailAfterCommit?.Invoke(idempotencyKey) is { } failure) throw failure;
        if (DropAcknowledgement?.Invoke(idempotencyKey) == true) throw ApiException.Transport("The connection closed before the acknowledgement arrived.");
        return Task.FromResult((record, "not_requested"));
    }

    public NoteUpdateInput? LastNoteUpdate { get; private set; }

    public Task<NoteRecord> UpdateNoteAsync(string id, NoteUpdateInput input, string idempotencyKey, CancellationToken ct = default)
    {
        EnsureReachable();
        UpdateCalls++;
        IdempotencyKeys.Add(idempotencyKey);
        if (ForcedVersionConflictOnUpdate is { } expected && input.ExpectedVersion == expected)
        {
            throw new ApiException(409, "version_conflict", "This note changed elsewhere.", false, "req-conflict");
        }
        var current = Server[id];
        if (current.Version != input.ExpectedVersion)
        {
            throw new ApiException(409, "version_conflict", "This note changed elsewhere.", false, "req-conflict");
        }
        LastNoteUpdate = input;
        var updated = current with { Text = input.Text, Version = current.Version + 1, UpdatedAt = DateTimeOffset.UtcNow, SyncSeq = current.SyncSeq + 1 };
        Server[id] = updated;
        return Task.FromResult(updated);
    }

    public Task<DeleteReceipt> DeleteNoteAsync(string id, int expectedVersion, string idempotencyKey, CancellationToken ct = default)
    {
        EnsureReachable();
        IdempotencyKeys.Add(idempotencyKey);
        var current = Server[id];
        // The service stamps deletions with toISOString(), so it never keeps sub-millisecond precision.
        var now = DateTimeOffset.UtcNow;
        var deletedAt = new DateTimeOffset(now.Ticks - now.Ticks % TimeSpan.TicksPerMillisecond, TimeSpan.Zero);
        Server[id] = current with { DeletedAt = deletedAt };
        AdmittedDeletions[id] = deletedAt;
        return Task.FromResult(new DeleteReceipt(id, expectedVersion, deletedAt, deletedAt.AddDays(7), current.SyncSeq + 1));
    }

    public Task<RestoreReceipt> RestoreNoteAsync(string id, DateTimeOffset expectedDeletedAt, string idempotencyKey, CancellationToken ct = default)
    {
        EnsureReachable();
        IdempotencyKeys.Add(idempotencyKey);
        RestoreCalls.Add((id, expectedDeletedAt));
        if (!Server.TryGetValue(id, out var current)) throw new ApiException(404, "not_found", "Trashed note not found.", false, null);
        // The service compares the deletion token by string, so a different instant is stale.
        if (current.DeletedAt is null) throw new ApiException(409, "already_restored", "This note was already restored.", false, null);
        if (current.DeletedAt != expectedDeletedAt.ToUniversalTime()) throw new ApiException(409, "stale_deletion", "This note has a different deletion.", false, null);
        var restored = current with { DeletedAt = null, UpdatedAt = DateTimeOffset.UtcNow };
        Server[id] = restored;
        return Task.FromResult(new RestoreReceipt(restored, restored.SyncSeq));
    }

    public Task<NoteRecord> RestoreTextAsync(string id, int fromVersion, int expectedVersion, string idempotencyKey, DateTimeOffset? expectedUpdatedAt = null, CancellationToken ct = default)
    {
        EnsureReachable();
        var current = Server[id];
        if (current.Version != expectedVersion || expectedUpdatedAt is not null && current.UpdatedAt != expectedUpdatedAt)
            throw new ApiException(409, "version_conflict", "Review this note again.", false, null);
        var updated = current with { Version = current.Version + 1, UpdatedAt = DateTimeOffset.UtcNow };
        Server[id] = updated;
        return Task.FromResult(updated);
    }

    public Task<NoteFeedbackResult> RequestFeedbackAsync(string id, int? expectedVersion, string idempotencyKey, CancellationToken ct = default) =>
        Task.FromResult(new NoteFeedbackResult(new RunInfo("run-1", "pending", null, null, null, false)));

    public Task<RecordAsset> UploadAssetAsync(AssetUpload upload, CancellationToken ct = default)
    {
        EnsureReachable();
        UploadCalls++;
        return Task.FromResult(new RecordAsset("asset-" + upload.Sha256[..8], upload.Sha256, upload.FileName, upload.MimeType, 0, "/api/v1/assets/x"));
    }

    public Task<Stream> DownloadAssetAsync(string assetId, CancellationToken ct = default) => Task.FromResult<Stream>(new MemoryStream());

    public Task<IReadOnlyList<Conversation>> ListConversationsAsync(CancellationToken ct = default) =>
        Task.FromResult((IReadOnlyList<Conversation>)new[] { new Conversation("conversation-1", "With Tormie", DateTimeOffset.UtcNow) });

    public Task<Conversation> GetPrimaryConversationAsync(CancellationToken ct = default) =>
        Task.FromResult(new Conversation("conversation-1", "With Tormie", DateTimeOffset.UtcNow));

    public Task<Conversation> CreateConversationAsync(string? title, string idempotencyKey, CancellationToken ct = default)
    {
        EnsureReachable();
        ConversationCalls++;
        ConversationKeys.Add(idempotencyKey);
        if (string.IsNullOrWhiteSpace(idempotencyKey)) throw new ApiException(400, "idempotency_required", "A bounded Idempotency-Key is required.", false, null);
        return Task.FromResult(new Conversation("conversation-" + ConversationCalls, title ?? "With Tormie", DateTimeOffset.UtcNow));
    }

    public Task<MessagePage> ListMessagesAsync(string conversationId, int limit, string? cursor, CancellationToken ct = default) =>
        Task.FromResult(new MessagePage(Array.Empty<ChatMessage>(), null, Array.Empty<RunInfo>()));

    public Task<SendMessageResult> SendMessageAsync(MessageSendInput input, string idempotencyKey, CancellationToken ct = default)
    {
        EnsureReachable();
        MessageCalls++;
        IdempotencyKeys.Add(idempotencyKey);
        SentMessages.Add(input);
        var message = new ChatMessage(input.Id ?? Guid.NewGuid().ToString(), input.ConversationId ?? "conversation-1", "user", input.Text, input.Sources, DateTimeOffset.UtcNow, "complete");
        return Task.FromResult(new SendMessageResult(message, new RunInfo("run-1", "pending", null, null, null, false)));
    }

    public Task<SendMessageResult> SendMessageOnlyAsync(MessageSendInput input, string idempotencyKey, CancellationToken ct = default)
    {
        EnsureReachable();
        MessageCalls++;
        IdempotencyKeys.Add(idempotencyKey);
        SentMessages.Add(input);
        var message = new ChatMessage(input.Id ?? Guid.NewGuid().ToString(), input.ConversationId ?? "conversation-1", "user", input.Text, input.Sources, DateTimeOffset.UtcNow, "complete");
        return Task.FromResult(new SendMessageResult(message, new RunInfo("run-2", "pending", null, null, "message_only", false)));
    }

    public Task<RunInfo> GetRunAsync(string runId, CancellationToken ct = default) =>
        Task.FromResult(new RunInfo(runId, "complete", null, "message-2", null, false));

    public Task<RunInfo> CancelRunAsync(string runId, CancellationToken ct = default) =>
        Task.FromResult(new RunInfo(runId, "cancelled", null, null, null, false));

    public Task<RunInfo> RetryRunAsync(string runId, CancellationToken ct = default) =>
        Task.FromResult(new RunInfo(runId + "-retry", "pending", null, null, null, false));

    public Task<SyncPage> GetSyncAsync(string cursor, int limit, CancellationToken ct = default)
    {
        EnsureReachable();
        var changes = SyncPages.TryGetValue(cursor, out var page) ? page : new List<SyncChange>();
        return Task.FromResult(new SyncPage(changes, Cursor, false, DateTimeOffset.UtcNow));
    }

    public Task<DevicesSnapshot> GetDevicesAsync(CancellationToken ct = default) =>
        Task.FromResult(new DevicesSnapshot("user", DateTimeOffset.UtcNow, Array.Empty<DeviceEntry>(), Array.Empty<DeviceEntry>()));

    public Task RevokeDeviceAsync(string deviceId, CancellationToken ct = default) => Task.CompletedTask;

    public Task<int> SignOutOtherDevicesAsync(CancellationToken ct = default) => Task.FromResult(0);

    public Task<PlacesSnapshot> GetPlacesAsync(string? recordId = null, CancellationToken ct = default) =>
        Task.FromResult(new PlacesSnapshot(Array.Empty<PlaceGroup>(), Array.Empty<PlaceNoteReference>()));

    public Task<PlaceSearchResult> SearchPlacesAsync(string query, string? recordId = null, bool discover = false, bool savedOnly = false, CancellationToken ct = default) =>
        Task.FromResult(new PlaceSearchResult(Array.Empty<NotePlace>(), false));

    public Task<PlacesSnapshot> SetNotePlaceAsync(string recordId, string role, string? selectionToken, CancellationToken ct = default) =>
        GetPlacesAsync(recordId, ct);

    public Func<string, Task<PanelDetail>>? ReadPanel { get; set; }
    public Func<string, string, string, Task<PanelDetail>>? CreatePanelItem { get; set; }
    public Func<string, string, string, long, Task<PanelDetail>>? SetPanelStatus { get; set; }

    public Task<PanelsSnapshot> GetPanelsAsync(CancellationToken ct = default) =>
        Task.FromResult(new PanelsSnapshot(Array.Empty<PanelSummary>(), default, default));

    public Task<PanelDetail> GetPanelAsync(string panelId, CancellationToken ct = default) =>
        ReadPanel?.Invoke(panelId) ??
        Task.FromResult(new PanelDetail(new PanelSummary(panelId, "Board", "board", DateTimeOffset.UtcNow), Array.Empty<PanelItem>()));

    public Task<PanelDetail> CreatePanelItemAsync(string panelId, string title, string text, string idempotencyKey, CancellationToken ct = default) =>
        CreatePanelItem?.Invoke(panelId, title, text) ??
        Task.FromResult(new PanelDetail(new PanelSummary(panelId, "Board", "board", DateTimeOffset.UtcNow), Array.Empty<PanelItem>()));

    public Task<PanelDetail> UpdatePanelItemStatusAsync(string panelId, string itemId, string status, long expectedRevision, string idempotencyKey, CancellationToken ct = default) =>
        SetPanelStatus?.Invoke(panelId, itemId, status, expectedRevision) ??
        Task.FromResult(new PanelDetail(new PanelSummary(panelId, "Board", "board", DateTimeOffset.UtcNow), Array.Empty<PanelItem>()));
}

public sealed class FakeApiClientFactory : ITormieApiClientFactory
{
    private readonly FakeApiClient _client;
    public FakeApiClientFactory(FakeApiClient client) => _client = client;
    public ITormieApiClient Create(string origin) => _client;
}

public sealed class InMemoryVault : ICredentialVault
{
    private readonly ConcurrentDictionary<string, string> _secrets = new();
    public Task<string?> ReadSecretAsync(string name, CancellationToken ct = default) => Task.FromResult(_secrets.TryGetValue(name, out var value) ? value : null);
    public Task WriteSecretAsync(string name, string secret, CancellationToken ct = default)
    {
        _secrets[name] = secret;
        return Task.CompletedTask;
    }
    public Task DeleteSecretAsync(string name, CancellationToken ct = default)
    {
        _secrets.TryRemove(name, out _);
        return Task.CompletedTask;
    }
}

public sealed class TempDirectory : IDisposable
{
    public string Path { get; }

    public TempDirectory()
    {
        Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "tormie-win-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(Path, recursive: true);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}

public static class ControllerFactory
{
    public static (WorkspaceController Controller, FakeApiClient Api, InMemoryVault Vault, TempDirectory Directory) Create()
    {
        var directory = new TempDirectory();
        var api = new FakeApiClient();
        var vault = new InMemoryVault();
        var fileSystem = new WorkspaceFileSystem(System.IO.Path.Combine(directory.Path, "workspaces"));
        var sessions = new FileSessionStore(System.IO.Path.Combine(directory.Path, "session.json"));
        var controller = new WorkspaceController(
            new FakeApiClientFactory(api),
            vault,
            sessions,
            new SqliteLocalStoreFactory(fileSystem),
            fileSystem,
            new SystemClock(),
            new DelegateLogSink((level, message) => { }));
        controller.SetSyncInterval(TimeSpan.FromHours(1));
        return (controller, api, vault, directory);
    }
}

/// <summary>Deterministic HTTP handler for transport-level assertions.</summary>
public sealed class StubHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, HttpResponseMessage> _respond;
    public List<HttpRequestMessage> Requests { get; } = new();

    public StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) => _respond = respond;

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Requests.Add(request);
        return Task.FromResult(_respond(request));
    }

    public static HttpResponseMessage Json(HttpStatusCode status, string body) => new(status)
    {
        Content = new StringContent(body, Encoding.UTF8, "application/json")
    };
}
