using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Storage;
using Tormie.Windows.Core.Transport;

namespace Tormie.Windows.Core.Workspace;

/// <summary>
/// Owns account authority, local durability, the operation journal and sync.
/// The presentation layer only dispatches intents here; every durable claim is
/// committed locally before it is shown, and every remote result is fenced by
/// the workspace generation that requested it.
/// </summary>
public sealed partial class WorkspaceController : IWorkspaceController
{
    private static readonly JsonSerializerOptions PayloadJson = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    private readonly ITormieApiClientFactory _apiFactory;
    private readonly ICredentialVault _vault;
    private readonly ISessionStore _sessions;
    private readonly ILocalStoreFactory _stores;
    private readonly IWorkspaceFileSystem _fileSystem;
    private readonly IClock _clock;
    private readonly ILogSink _log;
    private readonly SemaphoreSlim _authority = new(1, 1);
    private readonly SemaphoreSlim _delivery = new(1, 1);
    private readonly List<MessageSource> _references = new();

    private long _generation;
    private ITormieApiClient? _api;
    private ILocalStore? _store;
    private WorkspaceKey? _key;
    private ServiceConfig? _config;
    private ConnectionState _connection = ConnectionState.Unknown;
    private DateTimeOffset? _lastSync;
    private string? _lastError;
    private bool _restoredFromCache;
    private CancellationTokenSource? _background;
    private TimeSpan _syncInterval = TimeSpan.FromSeconds(20);

    public WorkspaceController(
        ITormieApiClientFactory apiFactory,
        ICredentialVault vault,
        ISessionStore sessions,
        ILocalStoreFactory stores,
        IWorkspaceFileSystem fileSystem,
        IClock clock,
        ILogSink log)
    {
        _apiFactory = apiFactory;
        _vault = vault;
        _sessions = sessions;
        _stores = stores;
        _fileSystem = fileSystem;
        _clock = clock;
        _log = log;
    }

    public WorkspaceState State => new(
        SignedIn: _key is not null,
        User: _api?.BoundSession?.User,
        Origin: _key?.Origin,
        Config: _config,
        Connection: _connection,
        PendingOperations: _pendingCount,
        LastSyncAt: _lastSync,
        LastError: _lastError,
        RestoredFromCache: _restoredFromCache);

    private int _pendingCount;

    public event EventHandler<WorkspaceState>? StateChanged;

    public IReadOnlyList<MessageSource> StagedReferences => _references.ToArray();

    public void StageReference(MessageSource source)
    {
        if (_references.Any(existing => existing.RecordId == source.RecordId && existing.Version == source.Version && existing.Coordinate == source.Coordinate)) return;
        _references.Add(source);
        Publish();
    }

    public void ClearStagedReferences()
    {
        if (_references.Count == 0) return;
        _references.Clear();
        Publish();
    }

    public void SetSyncInterval(TimeSpan interval) => _syncInterval = interval;

    private void Publish()
    {
        try
        {
            StateChanged?.Invoke(this, State);
        }
        catch (Exception error)
        {
            _log.Error("state listener failed", error);
        }
    }

    private long CurrentGeneration => Interlocked.Read(ref _generation);

    private bool IsCurrent(long generation) => generation == CurrentGeneration && _key is not null;

    // ------------------------------------------------------------- lifecycle

    public async Task StartAsync(CancellationToken ct = default)
    {
        var stored = await _sessions.LoadAsync(ct).ConfigureAwait(false);
        if (stored is null)
        {
            Publish();
            return;
        }

        if (stored.ExpiresAt <= _clock.UtcNow)
        {
            _log.Info("stored session expired; sign-in required");
            await _sessions.ClearAsync(ct).ConfigureAwait(false);
            Publish();
            return;
        }

        var token = await _vault.ReadSecretAsync(stored.VaultSecretName, ct).ConfigureAwait(false);
        if (string.IsNullOrEmpty(token))
        {
            await _sessions.ClearAsync(ct).ConfigureAwait(false);
            Publish();
            return;
        }

        var session = new SessionInfo(new SessionUser(stored.UserId, stored.Email, new[] { "email" }), stored.ExpiresAt, stored.Origin, token, stored.SyncSeq);
        await OpenWorkspaceAsync(stored.Origin, session, ct).ConfigureAwait(false);

        // Verified restore: only a previously verified, unexpired pair may open its own cache before online verification.
        try
        {
            var verified = await _api!.GetSessionAsync(ct).ConfigureAwait(false);
            if (verified.User is null || !string.Equals(verified.User.Id, stored.UserId, StringComparison.Ordinal))
            {
                _log.Warn("session verification failed; retiring workspace");
                await RetireAsync(clearStoredSession: true, ct).ConfigureAwait(false);
                return;
            }
            _connection = ConnectionState.Online;
            _lastError = null;
            await RefreshConfigAsync(ct).ConfigureAwait(false);
        }
        catch (ApiException error) when (error.IsUnauthorized)
        {
            _log.Warn("session rejected; retiring workspace");
            await RetireAsync(clearStoredSession: true, ct).ConfigureAwait(false);
            return;
        }
        catch (ApiException error)
        {
            // Transient outage keeps the verified local account open.
            _connection = ConnectionState.Offline;
            _lastError = error.Message;
            _restoredFromCache = true;
            _log.Warn("restored offline: " + error.Message);
        }

        StartBackground();
        Publish();
    }

    public async Task<AuthOutcome> SignInAsync(string origin, string email, string password, CancellationToken ct = default)
    {
        await _authority.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var client = _apiFactory.Create(origin);
            ServiceConfig config;
            try
            {
                config = await client.GetConfigAsync(ct).ConfigureAwait(false);
            }
            catch (ApiException error)
            {
                _connection = ConnectionState.Offline;
                _lastError = error.Message;
                Publish();
                return new AuthOutcome(false, error.Code, "The service could not be reached. Check the origin and try again.", State);
            }

            SessionInfo session;
            try
            {
                session = await client.SignInAsync(email, password, ct).ConfigureAwait(false);
            }
            catch (ApiException error)
            {
                _lastError = error.Message;
                Publish();
                return new AuthOutcome(false, error.Code, error.Message, State);
            }

            if (session.User is null || string.IsNullOrEmpty(session.User.Id) || string.IsNullOrEmpty(session.AccessToken))
            {
                return new AuthOutcome(false, "invalid_session", "The service did not return a verified account.", State);
            }

            var secretName = "session:" + session.User.Id;
            await _vault.WriteSecretAsync(secretName, session.AccessToken!, ct).ConfigureAwait(false);
            await _sessions.SaveAsync(new StoredSession(
                TormieApiClient.NormalizeOrigin(origin),
                session.User.Id,
                session.User.Email,
                session.ExpiresAt ?? _clock.UtcNow.AddDays(400),
                secretName,
                session.SyncSeq), ct).ConfigureAwait(false);

            _config = config;
            await OpenWorkspaceAsync(origin, session, ct).ConfigureAwait(false);
            _connection = ConnectionState.Online;
            _lastError = null;
            StartBackground();
            Publish();
            return new AuthOutcome(true, null, null, State);
        }
        finally
        {
            _authority.Release();
        }
    }

    public async Task<AuthOutcome> RegisterAsync(string origin, string email, string password, CancellationToken ct = default)
    {
        var client = _apiFactory.Create(origin);
        try
        {
            var session = await client.RegisterAsync(email, password, ct).ConfigureAwait(false);
            if (session.User is null || string.IsNullOrEmpty(session.AccessToken))
            {
                return new AuthOutcome(false, "confirmation_required", "Check your email to finish creating this account.", State);
            }
        }
        catch (ApiException error)
        {
            return new AuthOutcome(false, error.Code, error.Message, State);
        }
        return await SignInAsync(origin, email, password, ct).ConfigureAwait(false);
    }

    public async Task SignOutAsync(CancellationToken ct = default)
    {
        try
        {
            if (_api is not null && _api.BoundSession is not null) await _api.SignOutAsync(ct).ConfigureAwait(false);
        }
        catch (ApiException error)
        {
            _log.Warn("sign-out request failed: " + error.Message);
        }
        await RetireAsync(clearStoredSession: true, ct).ConfigureAwait(false);
    }

    private async Task OpenWorkspaceAsync(string origin, SessionInfo session, CancellationToken ct)
    {
        Interlocked.Increment(ref _generation);
        _references.Clear();
        (_api as IDisposable)?.Dispose();

        var client = _apiFactory.Create(origin);
        client.Bind(session);
        var key = new WorkspaceKey(TormieApiClient.NormalizeOrigin(origin), session.User!.Id);
        var store = await _stores.OpenAsync(key, ct).ConfigureAwait(false);

        _api = client;
        _store = store;
        _key = key;
        _restoredFromCache = false;
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
    }

    private async Task RetireAsync(bool clearStoredSession, CancellationToken ct)
    {
        Interlocked.Increment(ref _generation);
        StopBackground();
        _references.Clear();

        var store = _store;
        _store = null;
        (_api as IDisposable)?.Dispose();
        _api = null;
        _key = null;
        _config = null;
        _connection = ConnectionState.Unknown;
        _lastSync = null;
        _lastError = null;
        _pendingCount = 0;
        _restoredFromCache = false;

        if (store is not null) await store.DisposeAsync().ConfigureAwait(false);
        if (clearStoredSession) await _sessions.ClearAsync(ct).ConfigureAwait(false);
        Publish();
    }

    public async Task<ServiceConfig> RefreshConfigAsync(CancellationToken ct = default)
    {
        var api = RequireApi();
        var generation = CurrentGeneration;
        var config = await api.GetConfigAsync(ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) return _config ?? config;
        _config = config;
        Publish();
        return config;
    }

    private ITormieApiClient RequireApi() =>
        _api ?? throw new InvalidOperationException("No verified workspace is open.");

    private ILocalStore RequireStore() =>
        _store ?? throw new InvalidOperationException("No verified workspace is open.");

    // ------------------------------------------------------------------ notes

    public async Task<NoteListView> LoadNotesAsync(NoteListQuery query, CancellationToken ct = default)
    {
        var store = RequireStore();
        var api = RequireApi();
        var generation = CurrentGeneration;
        var limit = query.Limit > 0 ? query.Limit : (_config?.Limits.RecordPage ?? 60);

        try
        {
            var page = await api.ListNotesAsync(query with { Limit = limit }, ct).ConfigureAwait(false);
            if (!IsCurrent(generation)) return new NoteListView(Array.Empty<NoteRecord>(), null, 0, false, null, null);
            if (!page.Unchanged && page.Records.Count > 0) await store.UpsertNotesAsync(page.Records, ct).ConfigureAwait(false);
            _connection = ConnectionState.Online;
            _lastError = null;
            var scope = page.SortScope is null ? null : "sort:" + page.SortScope;
            return new NoteListView(page.Records, page.NextCursor, page.Total, false, page.NotesRevision, scope);
        }
        catch (ApiException error) when (error.Status == 0 || error.Retryable)
        {
            if (!IsCurrent(generation)) return new NoteListView(Array.Empty<NoteRecord>(), null, 0, true, null, null);
            _connection = ConnectionState.Offline;
            _lastError = error.Message;
            var cached = await store.QueryNotesAsync(query.Query, limit, ct).ConfigureAwait(false);
            Publish();
            return new NoteListView(cached, null, cached.Count, true, null, "cached");
        }
    }

    public async Task<NoteDetailView> OpenNoteAsync(string recordId, CancellationToken ct = default, bool preferLocal = false)
    {
        var store = RequireStore();
        var api = RequireApi();
        var generation = CurrentGeneration;

        var visible = preferLocal ? await store.GetNoteAsync(recordId, ct).ConfigureAwait(false) : null;
        IReadOnlyList<int> versions = Array.Empty<int>();
        if (visible is null)
        {
            try
            {
                var (record, history) = await api.GetNoteAsync(recordId, ct).ConfigureAwait(false);
                if (!IsCurrent(generation))
                {
                    return new NoteDetailView(EmptyRecord(recordId), Array.Empty<int>(), SaveStage.Editing, null, null);
                }

                await store.UpsertNotesAsync(new[] { record }, ct).ConfigureAwait(false);
                visible = await store.GetNoteAsync(recordId, ct).ConfigureAwait(false) ?? record;
                versions = history;
            }
            catch (ApiException error) when (error.Status == 0 || error.Retryable || error.Status == 404)
            {
                if (error.Status != 404)
                {
                    _connection = ConnectionState.Offline;
                    _lastError = error.Message;
                }

                visible = await store.GetNoteAsync(recordId, ct).ConfigureAwait(false);
                if (visible is null) throw;
            }
        }

        var local = await store.GetLocalNoteAsync(recordId, ct).ConfigureAwait(false);
        var pending = await FindPendingOperationAsync(store, recordId, ct).ConfigureAwait(false);
        var unacknowledged = local is not null && local.LocalState != "synced";
        var stage = pending is not null ? SaveStage.PendingSync : unacknowledged ? SaveStage.Failed : SaveStage.Acknowledged;
        var operation = unacknowledged && local?.PendingOperationId is { } operationId
            ? await store.GetOperationAsync(operationId, ct).ConfigureAwait(false)
            : null;
        var conflict = operation is { Kind: OutboxKind.NoteUpdate, State: OutboxState.FailedTerminal }
            && operation.LastError?.StartsWith("version_conflict:", StringComparison.Ordinal) == true;
        var ids = operation?.Kind switch
        {
            OutboxKind.NoteUpdate => DeserializePayload<NoteUpdatePayload>(operation.PayloadJson).StagedAssetIds,
            OutboxKind.NoteCreate => DeserializePayload<NoteCreatePayload>(operation.PayloadJson).StagedAssetIds,
            _ => Array.Empty<string>(),
        };
        IReadOnlyList<StagedAsset>? staged = null;
        if (ids.Count > 0)
        {
            var pendingAssetIds = ids.ToHashSet(StringComparer.Ordinal);
            staged = (await store.ListStagedAssetsAsync(ct).ConfigureAwait(false))
                .Where(asset => pendingAssetIds.Contains(asset.LocalId)).ToArray();
        }

        return new NoteDetailView(visible, versions, stage, pending?.Id, null, conflict, staged);
    }

    private static NoteRecord EmptyRecord(string id) => new(id, string.Empty, string.Empty, "text", DateTimeOffset.UnixEpoch, DateTimeOffset.UnixEpoch, DateTimeOffset.UnixEpoch, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, null, null, null, null, null, null), null, null);

    public async Task<Draft> GetDraftAsync(string contextKey, DraftKind kind, CancellationToken ct = default)
    {
        var draft = await RequireStore().GetDraftAsync(contextKey, ct).ConfigureAwait(false);
        return draft ?? new Draft(contextKey, kind, string.Empty, Array.Empty<StagedAsset>(), null, null, _clock.UtcNow, Array.Empty<MessageSource>());
    }

    public async Task SaveDraftAsync(Draft draft, CancellationToken ct = default)
    {
        var store = RequireStore();
        var generation = CurrentGeneration;
        await store.SaveDraftAsync(draft with { UpdatedAt = _clock.UtcNow }, ct).ConfigureAwait(false);
        if (draft.Kind != DraftKind.Chat && IsCurrent(generation)) Publish();
    }

    public async Task<StagedAsset> StageAssetAsync(string sourcePath, string fileName, string mimeType, CancellationToken ct = default)
    {
        var store = RequireStore();
        var generation = CurrentGeneration;
        var asset = await store.StageAssetAsync(sourcePath, fileName, mimeType, ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) throw new InvalidOperationException("The workspace changed while staging.");
        return asset;
    }

    public async Task<NoteVersionsPage> LoadVersionsAsync(string recordId, int? beforeVersion = null, CancellationToken ct = default)
    {
        var api = RequireApi();
        var generation = CurrentGeneration;
        var page = await api.GetVersionsAsync(recordId, beforeVersion, ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) return page;
        await RequireStore().UpsertNotesAsync(new[] { page.Record }, ct).ConfigureAwait(false);
        return page;
    }

    public async Task<NoteVersionSnapshot> OpenVersionAsync(string recordId, int version, CancellationToken ct = default)
    {
        var api = RequireApi();
        var generation = CurrentGeneration;
        var snapshot = await api.GetVersionAsync(recordId, version, ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) return snapshot;
        return snapshot;
    }

    public async Task<IReadOnlyList<RelatedNote>> LoadRelatedAsync(string recordId, int version, string coordinate, CancellationToken ct = default)
    {
        if (!(_config?.Capabilities.Has("related_note_sources") ?? false)) return Array.Empty<RelatedNote>();
        var api = RequireApi();
        return await api.GetRelatedAsync(recordId, version, coordinate, ct).ConfigureAwait(false);
    }

    public async Task<string> ExportNoteAsync(string recordId, string destinationPath, CancellationToken ct = default)
    {
        var store = RequireStore();
        var api = RequireApi();
        NoteRecord? record;
        try
        {
            var (fetched, _) = await api.GetNoteAsync(recordId, ct).ConfigureAwait(false);
            record = fetched;
            await store.UpsertNotesAsync(new[] { fetched }, ct).ConfigureAwait(false);
        }
        catch (ApiException)
        {
            record = await store.GetNoteAsync(recordId, ct).ConfigureAwait(false);
        }
        if (record is null) throw new InvalidOperationException("The note is not available for export.");

        var directory = Path.GetDirectoryName(destinationPath);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        var builder = new StringBuilder();
        builder.Append(record.Text);
        await File.WriteAllTextAsync(destinationPath, builder.ToString(), new UTF8Encoding(false), ct).ConfigureAwait(false);
        return destinationPath;
    }

    // ------------------------------------------------------------------- chat

    private async Task<T[]> ReadChatAsync<T>(string key, CancellationToken ct)
    {
        var generation = CurrentGeneration;
        try
        {
            var rows = await RequireStore().ReadChatPageAsync<T>(key, ct).ConfigureAwait(false);
            if (IsCurrent(generation)) return rows;
        }
        catch (Exception ex) when (ex is not OperationCanceledException) { _log.Error("chat cache read failed", ex); }
        return Array.Empty<T>();
    }

    private async Task CacheChatAsync<T>(ILocalStore store, string key, IReadOnlyList<T> rows, CancellationToken ct)
    {
        try { await store.WriteChatPageAsync(key, rows, ct).ConfigureAwait(false); }
        catch (Exception ex) when (ex is not OperationCanceledException) { _log.Error("chat cache update failed", ex); }
    }

    public Task<Conversation[]> CachedConversationsAsync(CancellationToken ct = default) =>
        ReadChatAsync<Conversation>("directory", ct);

    public async Task<ChatMessage[]> CachedMessagesAsync(string conversationId, CancellationToken ct = default)
    {
        var rows = await ReadChatAsync<ChatMessage>("messages:" + conversationId, ct).ConfigureAwait(false);
        return rows.Where(row => row?.ConversationId == conversationId && row.Sources != null).ToArray();
    }

    public async Task<IReadOnlyList<Conversation>> LoadConversationsAsync(CancellationToken ct = default)
    {
        var api = RequireApi();
        var generation = CurrentGeneration;
        var store = RequireStore();
        try
        {
            var rows = await api.ListConversationsAsync(ct).ConfigureAwait(false);
            if (IsCurrent(generation)) await CacheChatAsync(store, "directory", rows, ct).ConfigureAwait(false);
            return IsCurrent(generation) ? rows : Array.Empty<Conversation>();
        }
        catch (ApiException error) when (error.Status is 401 or 403)
        {
            await CacheChatAsync(store, "directory", Array.Empty<Conversation>(), ct).ConfigureAwait(false);
            throw;
        }
    }


    public async Task<MessagesView> LoadMessagesAsync(string conversationId, CancellationToken ct = default)
    {
        var api = RequireApi();
        var generation = CurrentGeneration;
        var store = RequireStore();
        var key = "messages:" + conversationId;
        var limit = _config?.Limits.MessagePage ?? 60;
        try
        {
            var page = await api.ListMessagesAsync(conversationId, limit, null, ct).ConfigureAwait(false);
            if (!IsCurrent(generation)) return new MessagesView(Array.Empty<ChatMessage>(), Array.Empty<RunInfo>(), null, false);
            // Restore text and citations only. Runs must come from a live page.
            var rows = page.Messages.Where(row => row.ConversationId == conversationId).ToArray();
            await CacheChatAsync(store, key, rows, ct).ConfigureAwait(false);
            if (!IsCurrent(generation)) return new MessagesView(Array.Empty<ChatMessage>(), Array.Empty<RunInfo>(), null, false);
            _connection = ConnectionState.Online;
            return new MessagesView(rows, page.Runs, page.NextCursor, false, page.CallEligible);
        }
        catch (ApiException error) when (error.Status is 401 or 403 or 404 or 410)
        {
            await CacheChatAsync(store, key, Array.Empty<ChatMessage>(), ct).ConfigureAwait(false);
            throw;
        }
        catch (ApiException error) when (error.Status == 0 || error.Retryable)
        {
            if (!IsCurrent(generation)) return new MessagesView(Array.Empty<ChatMessage>(), Array.Empty<RunInfo>(), null, false);
            _connection = ConnectionState.Offline;
            _lastError = error.Message;
            Publish();
            var local = await CachedMessagesAsync(conversationId, ct).ConfigureAwait(false);
            return new MessagesView(local, Array.Empty<RunInfo>(), null, true);
        }
    }

    public async Task<RunInfo?> RefreshRunAsync(string runId, CancellationToken ct = default)
    {
        var generation = CurrentGeneration;
        var run = await RequireApi().GetRunAsync(runId, ct).ConfigureAwait(false);
        return IsCurrent(generation) ? run : null;
    }

    public Task<RunInfo> CancelRunAsync(string runId, CancellationToken ct = default) =>
        RequireApi().CancelRunAsync(runId, ct);

    // --------------------------------------------------------------- devices

    public Task<DevicesSnapshot> LoadDevicesAsync(CancellationToken ct = default) => RequireApi().GetDevicesAsync(ct);
    public Task RevokeDeviceAsync(string deviceId, CancellationToken ct = default) => RequireApi().RevokeDeviceAsync(deviceId, ct);
    public Task<int> SignOutOtherDevicesAsync(CancellationToken ct = default) => RequireApi().SignOutOtherDevicesAsync(ct);

    // ---------------------------------------------------------------- panels

    public async Task<PanelsSnapshot> LoadPanelsAsync(CancellationToken ct = default)
    {
        if (!(_config?.Capabilities.Has("spaces_panel") ?? false))
            return new PanelsSnapshot(Array.Empty<PanelSummary>(), default, default);
        return await RequireApi().GetPanelsAsync(ct).ConfigureAwait(false);
    }

    public Task<PanelDetail> LoadPanelAsync(string panelId, CancellationToken ct = default) => RequireApi().GetPanelAsync(panelId, ct);

    // ------------------------------------------------------------- outbox view

    public async Task<OutboxView> LoadOutboxAsync(CancellationToken ct = default)
    {
        var store = RequireStore();
        var operations = await store.ListOperationsAsync(null, ct).ConfigureAwait(false);
        var pending = operations.Count(op => op.State is OutboxState.Pending or OutboxState.InFlight or OutboxState.FailedRetryable);
        var retryable = operations.Count(op => op.State == OutboxState.FailedRetryable);
        var terminal = operations.Count(op => op.State == OutboxState.FailedTerminal);
        return new OutboxView(operations, pending, retryable, terminal);
    }
}
