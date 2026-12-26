using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Dev;

/// <summary>
/// DEVELOPMENT ONLY. An in-memory <see cref="IWorkspaceController"/> used so the native UI can be
/// built, launched and visually verified while <c>Tormie.Windows.Core</c> still has no real
/// controller. It is only ever constructed when <c>TORMIE_UI_FAKE=1</c>.
/// All content is synthetic.
/// </summary>
public sealed class FakeWorkspaceController : IWorkspaceController
{
    private const string Origin = "http://127.0.0.1:4173";

    private readonly object _gate = new();
    private readonly List<NoteRecord> _notes = new();
    private readonly Dictionary<string, List<NoteRecord>> _history = new(StringComparer.Ordinal);
    private readonly List<Conversation> _conversations = new();
    private readonly List<ChatMessage> _messages = new();
    private readonly Dictionary<string, List<RunInfo>> _runs = new(StringComparer.Ordinal);
    private readonly List<OutboxOperation> _outbox = new();
    private readonly Dictionary<string, Draft> _drafts = new(StringComparer.Ordinal);
    private readonly List<DeviceEntry> _devices = new();
    private readonly List<PanelSummary> _panels = new();
    private readonly Dictionary<string, List<PanelItem>> _panelItems = new(StringComparer.Ordinal);
    private readonly List<MessageSource> _stagedReferences = new();

    private WorkspaceState _state = WorkspaceState.Empty;
    private ServiceConfig _config = BuildConfig(Origin, includeOptional: true);
    private int _outboxSeed = 1000;

    /// <summary>Simulates a service that cannot be reached.</summary>
    public bool Offline { get; set; }

    /// <summary>Simulates a service whose origin cannot be reached at all.</summary>
    public bool Unreachable { get; set; }

    /// <summary>Simulated round-trip latency in milliseconds.</summary>
    public int LatencyMs { get; set; } = 90;

    public FakeWorkspaceController()
    {
        Unreachable = Environment.GetEnvironmentVariable("TORMIE_UI_FAKE_UNREACHABLE") == "1";
        Seed();
    }

    public WorkspaceState State => _state;

    public event EventHandler<WorkspaceState>? StateChanged;

    public Task<Stream> DownloadOriginalAsync(string assetId, CancellationToken ct = default) =>
        Task.FromException<Stream>(new InvalidOperationException("This synthetic attachment has no original file."));

    public Task<PlacesSnapshot> LoadPlacesAsync(string? recordId = null, CancellationToken ct = default) =>
        Task.FromResult(new PlacesSnapshot(Array.Empty<PlaceGroup>(), Array.Empty<PlaceNoteReference>()));

    public Task<PlaceSearchResult> SearchPlacesAsync(string query, string? recordId = null, bool discover = false, bool savedOnly = false, CancellationToken ct = default) =>
        Task.FromResult(new PlaceSearchResult(Array.Empty<NotePlace>(), false));

    public Task<PlacesSnapshot> SetNotePlaceAsync(string recordId, string role, string? selectionToken, CancellationToken ct = default) =>
        LoadPlacesAsync(recordId, ct);

    public IReadOnlyList<MessageSource> StagedReferences
    {
        get
        {
            lock (_gate)
            {
                return _stagedReferences.ToArray();
            }
        }
    }

    private static ServiceConfig BuildConfig(string origin, bool includeOptional)
    {
        var flags = new Dictionary<string, bool>(StringComparer.Ordinal)
        {
            ["ai"] = true,
            ["sync"] = true,
            ["voice"] = false,
            ["record_trash"] = true,
            ["related_note_sources"] = true,
            ["record_text_restoration"] = true,
            ["note_attachment_edits"] = true,
            ["note_image_removal"] = true,
        };

        if (includeOptional)
        {
            flags["spaces_panel"] = true;
            flags["message_only_chat"] = true;
        }

        return new ServiceConfig(
            "Tormie",
            new AuthInfo("server", new Dictionary<string, bool>(StringComparer.Ordinal) { ["email"] = true, ["google"] = false, ["apple"] = false }, false, null),
            new Capabilities(flags),
            new Limits(25, 50, 7),
            "1",
            origin);
    }

    private void Seed()
    {
        var now = DateTimeOffset.UtcNow;
        var notes = new[]
        {
            new NoteRecord("note-1", "user-1", "Weekly review: the Tormie Windows client needs a native editor with IME safety, an explicit save state and a durable outbox.", "text", now.AddDays(-1).AddHours(-2), now.AddDays(-1), now.AddDays(-1), 3, new[] { "review", "windows" }, new[] { new RecordAsset("asset-1", "sha256-a1", "outline.md", "text/markdown", 2048, Origin + "/assets/asset-1") }, new RecordMeta(1, "windows", null, null, "Asia/Shanghai", null, null), null, 41),
            new NoteRecord("note-2", "user-1", "会议纪要：确认引用必须是精确的 record_id 与 version，引用本身不发送消息。", "text", now.AddDays(-2), now.AddDays(-2), now.AddDays(-2), 1, new[] { "会议" }, Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, "Asia/Shanghai", null, null), null, 40),
            new NoteRecord("note-3", "user-1", "Reading note on source authority. Reopening the same cited version should reuse its reference context instead of starting a new one.", "text", now.AddDays(-3), now.AddDays(-3), now.AddDays(-3), 2, new[] { "reading" }, Array.Empty<RecordAsset>(), new RecordMeta(1, "ios", null, null, null, null, null), null, 39),
            new NoteRecord("note-4", "user-1", "Grocery list for the weekend market, plus a short reminder to back up the local workspace.", "text", now.AddDays(-4), now.AddDays(-4), now.AddDays(-4), 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "ios", null, null, null, null, null), null, 38),
            new NoteRecord("note-5", "user-1", "Agent run ideas: bounded reads, one explicit approval per risky tool call, and a cancelled run that never reaches the model.", "text", now.AddDays(-6), now.AddDays(-6), now.AddDays(-6), 4, new[] { "agent" }, new[] { new RecordAsset("asset-2", "sha256-b2", "diagram.png", "image/png", 51200, Origin + "/assets/asset-2") }, new RecordMeta(1, "web", null, null, null, null, null), null, 37),
            new NoteRecord("note-6", "user-1", "Space notes draft that will be filed later once the Spaces panel is confirmed by the service.", "text", now.AddDays(-7), now.AddDays(-7), now.AddDays(-7), 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "windows", null, null, null, null, null), null, 36),
        };

        foreach (var note in notes)
        {
            _notes.Add(note);
            var history = new List<NoteRecord>();
            for (var version = 1; version <= note.Version; version++)
            {
                history.Add(note with { Version = version });
            }

            _history[note.Id] = history;
        }

        _conversations.Add(new Conversation("conv-1", "Notes review", now.AddHours(-3)));
        _conversations.Add(new Conversation("conv-2", "Reading thread", now.AddDays(-2)));

        _messages.Add(new ChatMessage("msg-1", "conv-1", "user", "Compare the weekly review note with the reading note.", Array.Empty<MessageSource>(), now.AddHours(-3), "sent"));
        _messages.Add(new ChatMessage("msg-2", "conv-1", "assistant", "The weekly review names the native editor requirement; the reading note covers exact-version references.", new[] { new MessageSource("note-1", 3, "native editor", "original_text") }, now.AddHours(-3).AddMinutes(1), "complete"));
        _messages.Add(new ChatMessage("msg-3", "conv-2", "user", "What did the meeting note decide about references?", Array.Empty<MessageSource>(), now.AddDays(-2), "sent"));
        _messages.Add(new ChatMessage("msg-4", "conv-2", "assistant", "A reference records the exact record and version and never sends by itself.", new[] { new MessageSource("note-2", 1, "引用", "original_text") }, now.AddDays(-2).AddMinutes(1), "complete"));

        _outbox.Add(NewOperation(OutboxKind.NoteUpdate, "note-1", 3, OutboxState.Pending, "note-1", 3, null));
        _outbox.Add(NewOperation(OutboxKind.MessageSend, "msg-5", null, OutboxState.FailedRetryable, null, null, "Transport closed before the receipt arrived"));
        _outbox.Add(NewOperation(OutboxKind.AssetUpload, "asset-3", null, OutboxState.FailedTerminal, null, null, "File type is not supported by the service"));

        _devices.Add(new DeviceEntry("device-current", "Tormie for Windows", "Windows", null, "email", now.AddDays(-30), now.AddMinutes(-2), null, now.AddDays(-30).AddDays(30), "active", true));
        _devices.Add(new DeviceEntry("device-mac", "Tormie for Mac", "macOS", "Safari", "email", now.AddDays(-20), now.AddDays(-1), null, now.AddDays(-20).AddDays(30), "active", false));
        _devices.Add(new DeviceEntry("device-web", "Tormie for Web", "Web", "Chrome", "email", now.AddDays(-10), now.AddDays(-3), null, now.AddDays(-10).AddDays(30), "active", false));

        _panels.Add(new PanelSummary("panel-1", "Reading list", "notes", now.AddDays(-1)));
        _panels.Add(new PanelSummary("panel-2", "Projects", "notes", now.AddDays(-4)));
        _panelItems["panel-1"] = new List<PanelItem>
        {
            new("item-1", "panel-1", "Source authority", "Reopening the same cited version should reuse its reference context.", "open", 3, now.AddDays(-1), new[] { new PanelItemSource("note-3", 2, "source authority", null) }),
        };
        _panelItems["panel-2"] = new List<PanelItem>();
    }

    private OutboxOperation NewOperation(OutboxKind kind, string stableKey, int? expectedVersion, OutboxState state, string? recordId, int? version, string? error)
    {
        var id = "op-" + (++_outboxSeed).ToString();
        var now = DateTimeOffset.UtcNow;
        return new OutboxOperation(id, kind, stableKey, "{}", recordId, version, state, state == OutboxState.Pending ? 0 : 1, error, null, Array.Empty<string>(), now, now);
    }

    private async Task DelayAsync(CancellationToken ct)
    {
        await Task.Delay(LatencyMs, ct).ConfigureAwait(false);
    }

    private void Publish()
    {
        var pending = _outbox.Count(op => op.State is OutboxState.Pending or OutboxState.InFlight);
        var connection = Offline ? ConnectionState.Offline : ConnectionState.Online;
        _state = _state with
        {
            Connection = connection,
            PendingOperations = pending,
            LastError = Offline ? "Cannot reach the service." : _state.LastError,
        };

        StateChanged?.Invoke(this, _state);
    }

    public async Task StartAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        _state = WorkspaceState.Empty with { Origin = Origin, Connection = Offline ? ConnectionState.Offline : ConnectionState.Online };
        Publish();
    }

    public async Task<AuthOutcome> SignInAsync(string origin, string email, string password, CancellationToken ct = default)
    {
        await DelayAsync(ct);

        if (Unreachable || Offline || !IsReachable(origin))
        {
            var message = "Cannot reach the service. Check the origin and your connection, then retry.";
            _state = _state with { Connection = ConnectionState.Offline, LastError = message };
            Publish();
            return new AuthOutcome(false, "transport", message, _state);
        }

        if (string.IsNullOrWhiteSpace(email) || !email.Contains('@', StringComparison.Ordinal))
        {
            const string message = "Enter a valid email address.";
            return new AuthOutcome(false, "invalid_email", message, _state);
        }

        if (string.IsNullOrEmpty(password) || password.Length < 6)
        {
            const string message = "Enter the account password.";
            return new AuthOutcome(false, "invalid_password", message, _state);
        }

        var user = new SessionUser("user-1", email, new[] { "email" });
        _state = new WorkspaceState(true, user, origin, _config, ConnectionState.Online, _outbox.Count(op => op.State == OutboxState.Pending), null, null, false);
        Publish();
        return new AuthOutcome(true, null, null, _state);
    }

    public async Task<AuthOutcome> RegisterAsync(string origin, string email, string password, CancellationToken ct = default)
    {
        var outcome = await SignInAsync(origin, email, password, ct).ConfigureAwait(false);
        if (outcome.Success)
        {
            _state = _state with { User = new SessionUser("user-2", email, new[] { "email" }) };
            Publish();
        }

        return outcome;
    }

    private static bool IsReachable(string origin) =>
        !string.IsNullOrWhiteSpace(origin) && origin.StartsWith("http", StringComparison.OrdinalIgnoreCase);

    public async Task SignOutAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        _state = WorkspaceState.Empty with { Origin = Origin, Connection = ConnectionState.Online };
        Publish();
    }

    public async Task<ServiceConfig> RefreshConfigAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        if (Offline)
        {
            _state = _state with { Connection = ConnectionState.Offline, LastError = "Cannot reach the service." };
            Publish();
            throw ApiException.Transport("Cannot reach the service.");
        }

        _state = _state with { Config = _config };
        Publish();
        return _config;
    }

    public async Task<NoteListView> LoadNotesAsync(NoteListQuery query, CancellationToken ct = default)
    {
        await DelayAsync(ct);

        IReadOnlyList<NoteRecord> ordered = _notes
            .Where(n => !n.IsDeleted)
            .Where(n => string.IsNullOrWhiteSpace(query.Query)
                || n.Text.Contains(query.Query, StringComparison.OrdinalIgnoreCase)
                || n.Tags.Any(t => t.Contains(query.Query, StringComparison.OrdinalIgnoreCase)))
            .Where(n => query.Tag is null || n.Tags.Contains(query.Tag, StringComparer.OrdinalIgnoreCase))
            .OrderByDescending(n => n.CapturedAt)
            .ToArray();

        if (query.Sort == "oldest")
        {
            ordered = ordered.Reverse().ToArray();
        }

        var offset = 0;
        if (!string.IsNullOrEmpty(query.Cursor) && int.TryParse(query.Cursor, out var parsed))
        {
            offset = Math.Clamp(parsed, 0, ordered.Count);
        }

        var page = ordered.Skip(offset).Take(Math.Max(1, query.Limit)).ToArray();
        var next = offset + page.Length < ordered.Count ? (offset + page.Length).ToString() : null;

        return new NoteListView(page, next, ordered.Count, FromCache: Offline, NotesRevision: "rev-" + ordered.Count, ScopeDescription: query.Query);
    }

    public async Task<NoteDetailView> OpenNoteAsync(string recordId, CancellationToken ct = default, bool preferLocal = false)
    {
        await DelayAsync(ct);
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        if (note is null)
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        var versions = _history.TryGetValue(recordId, out var history) ? history.Select(h => h.Version).ToArray() : new[] { note.Version };
        var stage = StageFor(recordId);
        return new NoteDetailView(note, versions, stage, null, null);
    }

    private SaveStage StageFor(string recordId)
    {
        var pending = _outbox.FirstOrDefault(op => op.RecordId == recordId && op.State is OutboxState.Pending or OutboxState.InFlight);
        if (pending is not null)
        {
            return pending.State == OutboxState.InFlight ? SaveStage.PendingSync : SaveStage.SavedLocally;
        }

        var failed = _outbox.FirstOrDefault(op => op.RecordId == recordId && op.State is OutboxState.FailedRetryable or OutboxState.FailedTerminal);
        return failed is not null ? SaveStage.Failed : SaveStage.Acknowledged;
    }

    public async Task<Draft> GetDraftAsync(string contextKey, DraftKind kind, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        lock (_gate)
        {
            if (_drafts.TryGetValue(contextKey, out var draft))
            {
                return draft;
            }
        }

        return new Draft(contextKey, kind, string.Empty, Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
    }

    public async Task SaveDraftAsync(Draft draft, CancellationToken ct = default)
    {
        await Task.CompletedTask;
        lock (_gate)
        {
            _drafts[draft.ContextKey] = draft;
        }
    }

    public async Task<CommitResult> CommitNoteAsync(Draft draft, CancellationToken ct = default)
    {
        await DelayAsync(ct);

        if (!string.IsNullOrEmpty(draft.BaseRecordId))
        {
            var baseVersion = draft.BaseVersion ?? 1;
            return await UpdateNoteAsync(draft.BaseRecordId, draft.Text, baseVersion, draft.Assets, null, ct).ConfigureAwait(false);
        }

        var now = DateTimeOffset.UtcNow;
        var id = "note-" + Guid.NewGuid().ToString("N")[..8];
        var note = new NoteRecord(id, "user-1", draft.Text, "text", now, now, now, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "windows", null, null, null, null, null), null, null);
        _notes.Insert(0, note);
        _history[id] = new List<NoteRecord> { note };

        var op = NewOperation(OutboxKind.NoteCreate, id, null, OutboxState.Pending, id, 1, null);
        _outbox.Add(op);
        Publish();
        StartDelivery(op.Id);

        return new CommitResult(id, id, SaveStage.SavedLocally, op);
    }

    public Task<CommitResult> RebaseNoteAsync(string recordId, string text, CancellationToken ct = default, IReadOnlyList<StagedAsset>? newAssets = null)
    {
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        return UpdateNoteAsync(recordId, text, note?.Version ?? 1, newAssets, null, ct);
    }

    public async Task<CommitResult> UpdateNoteAsync(string recordId, string text, int expectedVersion, IReadOnlyList<StagedAsset>? newAssets, IReadOnlyList<string>? removeImageAssetIds, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        if (note is null)
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        if (note.Version != expectedVersion)
        {
            throw new ApiException(409, "version_conflict", "The note changed on the service.", true, null);
        }

        var assets = note.Assets.ToList();
        if (removeImageAssetIds is not null)
        {
            assets.RemoveAll(a => removeImageAssetIds.Contains(a.Id, StringComparer.Ordinal));
        }

        if (newAssets is not null)
        {
            foreach (var staged in newAssets)
            {
                assets.Add(new RecordAsset(staged.LocalId, staged.Sha256, staged.FileName, staged.MimeType, staged.SizeBytes, Origin + "/assets/" + staged.LocalId));
            }
        }

        var updated = note with { Text = text, Version = note.Version + 1, UpdatedAt = DateTimeOffset.UtcNow, Assets = assets };
        _notes[_notes.IndexOf(note)] = updated;
        if (_history.TryGetValue(recordId, out var history))
        {
            history.Add(updated);
        }

        var op = NewOperation(OutboxKind.NoteUpdate, recordId, updated.Version, OutboxState.Pending, recordId, updated.Version, null);
        _outbox.Add(op);
        Publish();
        StartDelivery(op.Id);

        return new CommitResult(recordId, recordId, SaveStage.SavedLocally, op);
    }

    private void StartDelivery(string operationId)
    {
        _ = Task.Run(async () =>
        {
            await Task.Delay(500);
            lock (_gate)
            {
                var op = _outbox.FirstOrDefault(o => o.Id == operationId);
                if (op is null || op.State != OutboxState.Pending)
                {
                    return;
                }

                var index = _outbox.IndexOf(op);
                _outbox[index] = op with { State = OutboxState.InFlight, UpdatedAt = DateTimeOffset.UtcNow };
            }

            Publish();

            await Task.Delay(700);
            lock (_gate)
            {
                var op = _outbox.FirstOrDefault(o => o.Id == operationId);
                if (op is null || op.State != OutboxState.InFlight)
                {
                    return;
                }

                var index = _outbox.IndexOf(op);
                _outbox[index] = op with { State = OutboxState.Completed, UpdatedAt = DateTimeOffset.UtcNow };
                _state = _state with { LastSyncAt = DateTimeOffset.UtcNow };
            }

            Publish();
        });
    }

    public async Task<DeleteReceipt> DeleteNoteAsync(string recordId, int expectedVersion, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        if (note is null)
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        var deletedAt = DateTimeOffset.UtcNow;
        _notes[_notes.IndexOf(note)] = note with { DeletedAt = deletedAt };
        var op = NewOperation(OutboxKind.NoteDelete, recordId, expectedVersion, OutboxState.Pending, recordId, expectedVersion, null);
        _outbox.Add(op);
        Publish();
        return new DeleteReceipt(recordId, expectedVersion, deletedAt, deletedAt.AddDays(7), null);
    }

    public async Task<RestoreReceipt> RestoreNoteAsync(string recordId, DateTimeOffset expectedDeletedAt, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        if (note is null)
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        var restored = note with { DeletedAt = null, UpdatedAt = DateTimeOffset.UtcNow };
        _notes[_notes.IndexOf(note)] = restored;
        return new RestoreReceipt(restored, null);
    }

    public async Task<NoteVersionsPage> LoadVersionsAsync(string recordId, int? beforeVersion = null, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        if (note is null)
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        var versions = _history.TryGetValue(recordId, out var history)
            ? history.Select(h => h.Version).OrderByDescending(v => v).ToArray()
            : new[] { note.Version };

        var page = versions;
        int? next = null;
        if (beforeVersion is not null)
        {
            page = versions.Where(v => v < beforeVersion.Value).Take(10).ToArray();
            next = page.Length > 0 && versions.Any(v => v < page[^1]) ? page[^1] : null;
        }

        return new NoteVersionsPage(note, note.Version, page, next);
    }

    public async Task<NoteVersionSnapshot> OpenVersionAsync(string recordId, int version, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        if (!_history.TryGetValue(recordId, out var history))
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        var snapshot = history.FirstOrDefault(h => h.Version == version);
        if (snapshot is null)
        {
            throw new ApiException(404, "not_found", "That version is not available.", false, null);
        }

        return new NoteVersionSnapshot(snapshot, version, "original_text");
    }

    public async Task<NoteRecord?> RestoreVersionTextAsync(string recordId, int fromVersion, int expectedVersion, DateTimeOffset expectedUpdatedAt, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        if (note is null || !_history.TryGetValue(recordId, out var history))
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        if (note.Version != expectedVersion || note.UpdatedAt != expectedUpdatedAt)
            throw new ApiException(409, "version_conflict", "Review the current note before restoring.", false, null);
        var source = history.FirstOrDefault(h => h.Version == fromVersion);
        if (source is null)
        {
            throw new ApiException(404, "not_found", "That version is not available.", false, null);
        }

        var restored = note with { Text = source.Text, Version = note.Version + 1, UpdatedAt = DateTimeOffset.UtcNow };
        _notes[_notes.IndexOf(note)] = restored;
        history.Add(restored);
        return restored;
    }

    public async Task<IReadOnlyList<RelatedNote>> LoadRelatedAsync(string recordId, int version, string coordinate, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var related = _notes
            .Where(n => n.Id != recordId && !n.IsDeleted)
            .Take(3)
            .Select(n => new RelatedNote(n.Id, n.CapturedAt, n.Text.Length > 90 ? n.Text[..90] : n.Text, Array.Empty<string>()))
            .ToArray();
        return related;
    }

    public async Task<StagedAsset> StageAssetAsync(string sourcePath, string fileName, string mimeType, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var staging = Path.Combine(Path.GetTempPath(), "tormie-ui-eval", "staging");
        Directory.CreateDirectory(staging);
        var localPath = Path.Combine(staging, Guid.NewGuid().ToString("N")[..8] + "-" + fileName);
        if (File.Exists(sourcePath))
        {
            File.Copy(sourcePath, localPath, true);
        }
        else
        {
            await File.WriteAllTextAsync(localPath, "synthetic placeholder for " + fileName, ct).ConfigureAwait(false);
        }

        var bytes = await File.ReadAllBytesAsync(localPath, ct).ConfigureAwait(false);
        var hash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        return new StagedAsset(Guid.NewGuid().ToString("N")[..8], fileName, mimeType, bytes.LongLength, hash, localPath);
    }

    public async Task<string> ExportNoteAsync(string recordId, string destinationPath, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var note = _notes.FirstOrDefault(n => n.Id == recordId);
        if (note is null)
        {
            throw new ApiException(404, "not_found", "The note is not available.", false, null);
        }

        var directory = Path.GetDirectoryName(destinationPath);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }

        await File.WriteAllTextAsync(destinationPath, note.Text, ct).ConfigureAwait(false);
        return destinationPath;
    }

    public void StageReference(MessageSource source)
    {
        lock (_gate)
        {
            _stagedReferences.RemoveAll(r => r.RecordId == source.RecordId && r.Version == source.Version && r.Quote == source.Quote);
            _stagedReferences.Add(source);
        }
    }

    public void ClearStagedReferences()
    {
        lock (_gate)
        {
            _stagedReferences.Clear();
        }
    }

    public async Task<IReadOnlyList<Conversation>> LoadConversationsAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        return _conversations.ToArray();
    }

    public async Task<ConversationCreateOutcome> CreateConversationAsync(string? title, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var conversation = new Conversation("conv-" + Guid.NewGuid().ToString("N")[..8], string.IsNullOrWhiteSpace(title) ? "New conversation" : title!, DateTimeOffset.UtcNow);
        _conversations.Insert(0, conversation);
        var operation = NewOperation(OutboxKind.ConversationCreate, conversation.Id, null, OutboxState.Completed, null, null, null);
        return new ConversationCreateOutcome(conversation, operation, false);
    }

    public async Task<MessagesView> LoadMessagesAsync(string conversationId, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var messages = _messages.Where(m => m.ConversationId == conversationId).ToArray();
        var runs = _runs.TryGetValue(conversationId, out var list) ? list.ToArray() : Array.Empty<RunInfo>();
        return new MessagesView(messages, runs, null, FromCache: Offline);
    }

    public async Task<SendOutcome> SendChatAsync(string conversationId, string text, IReadOnlyList<MessageSource> sources, bool messageOnly, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        if (Offline)
        {
            throw ApiException.Transport("Cannot reach the service.");
        }

        var now = DateTimeOffset.UtcNow;
        var message = new ChatMessage("msg-" + Guid.NewGuid().ToString("N")[..8], conversationId, "user", text, sources, now, "sent");
        _messages.Add(message);

        if (messageOnly)
        {
            return new SendOutcome(message, null, null, Queued: false);
        }

        var run = new RunInfo("run-" + Guid.NewGuid().ToString("N")[..8], "running", null, null, "conversation", CanRetry: false);
        if (!_runs.TryGetValue(conversationId, out var runs))
        {
            runs = new List<RunInfo>();
            _runs[conversationId] = runs;
        }

        runs.Add(run);
        Publish();
        StartRun(conversationId, run.Id, sources);

        return new SendOutcome(message, run, null, Queued: false);
    }

    private void StartRun(string conversationId, string runId, IReadOnlyList<MessageSource> sources)
    {
        _ = Task.Run(async () =>
        {
            await Task.Delay(1400);
            lock (_gate)
            {
                if (!_runs.TryGetValue(conversationId, out var runs))
                {
                    return;
                }

                var run = runs.FirstOrDefault(r => r.Id == runId);
                if (run is null || run.Status != "running")
                {
                    return;
                }

                var index = runs.IndexOf(run);
                runs[index] = run with { Status = "complete" };
                var answer = new ChatMessage(
                    "msg-" + Guid.NewGuid().ToString("N")[..8],
                    conversationId,
                    "assistant",
                    sources.Count > 0
                        ? "Answered from the exact cited version " + sources[0].Version + " of the referenced note."
                        : "Answered without a cited source.",
                    sources,
                    DateTimeOffset.UtcNow,
                    "complete");
                _messages.Add(answer);
            }
        });
    }

    public async Task<RunInfo?> RefreshRunAsync(string runId, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        foreach (var runs in _runs.Values)
        {
            var run = runs.FirstOrDefault(r => r.Id == runId);
            if (run is not null)
            {
                return run;
            }
        }

        return null;
    }

    public async Task<RunInfo> CancelRunAsync(string runId, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        foreach (var runs in _runs.Values)
        {
            var run = runs.FirstOrDefault(r => r.Id == runId);
            if (run is not null)
            {
                var index = runs.IndexOf(run);
                runs[index] = run with { Status = "cancelled" };
                return runs[index];
            }
        }

        throw new ApiException(404, "not_found", "That run is not available.", false, null);
    }

    public async Task<SyncOutcome> SyncNowAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        if (Offline)
        {
            const string error = "Cannot reach the service.";
            _state = _state with { Connection = ConnectionState.Offline, LastError = error };
            Publish();
            return new SyncOutcome(false, 0, "cursor-0", _outbox.Count(op => op.State == OutboxState.Pending), error);
        }

        var applied = 0;
        foreach (var op in _outbox.Where(op => op.State == OutboxState.Pending).ToArray())
        {
            var index = _outbox.IndexOf(op);
            _outbox[index] = op with { State = OutboxState.Completed, UpdatedAt = DateTimeOffset.UtcNow };
            applied++;
        }

        _state = _state with { LastSyncAt = DateTimeOffset.UtcNow, Connection = ConnectionState.Online, LastError = null };
        Publish();
        return new SyncOutcome(true, applied, "cursor-" + applied, 0, null);
    }

    public async Task<OutboxView> LoadOutboxAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var operations = _outbox.OrderBy(op => op.CreatedAt).ToArray();
        return new OutboxView(
            operations,
            operations.Count(op => op.State is OutboxState.Pending or OutboxState.InFlight),
            operations.Count(op => op.State == OutboxState.FailedRetryable),
            operations.Count(op => op.State == OutboxState.FailedTerminal));
    }

    public async Task RetryOperationAsync(string operationId, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var op = _outbox.FirstOrDefault(o => o.Id == operationId);
        if (op is null)
        {
            return;
        }

        var index = _outbox.IndexOf(op);
        _outbox[index] = op with { State = OutboxState.Pending, Attempts = op.Attempts + 1, LastError = null, UpdatedAt = DateTimeOffset.UtcNow };
        Publish();
        StartDelivery(op.Id);
    }

    public async Task DiscardOperationAsync(string operationId, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var op = _outbox.FirstOrDefault(o => o.Id == operationId);
        if (op is null)
        {
            return;
        }

        _outbox.Remove(op);
        Publish();
    }

    public async Task<DevicesSnapshot> LoadDevicesAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        return new DevicesSnapshot("user-1", DateTimeOffset.UtcNow, _devices.ToArray(), _devices.Take(1).ToArray());
    }

    public async Task RevokeDeviceAsync(string deviceId, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var device = _devices.FirstOrDefault(d => d.Id == deviceId);
        if (device is null)
        {
            return;
        }

        var index = _devices.IndexOf(device);
        _devices[index] = device with { Status = "revoked", EndedAt = DateTimeOffset.UtcNow };
    }

    public async Task<int> SignOutOtherDevicesAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var others = _devices.Where(d => !d.Current).ToArray();
        foreach (var device in others)
        {
            var index = _devices.IndexOf(device);
            _devices[index] = device with { Status = "signed_out", EndedAt = DateTimeOffset.UtcNow };
        }

        return others.Length;
    }

    public async Task<PanelsSnapshot> LoadPanelsAsync(CancellationToken ct = default)
    {
        await DelayAsync(ct);
        return new PanelsSnapshot(_panels.ToArray(), default, default);
    }

    public async Task<PanelDetail> LoadPanelAsync(string panelId, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var panel = _panels.FirstOrDefault(p => p.Id == panelId);
        if (panel is null)
        {
            throw new ApiException(404, "not_found", "That space is not available.", false, null);
        }

        var items = _panelItems.TryGetValue(panelId, out var list) ? list.ToArray() : Array.Empty<PanelItem>();
        return new PanelDetail(panel, items);
    }

    public async Task<PanelDetail> CreatePanelItemAsync(string panelId, string title, string text, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var panel = _panels.FirstOrDefault(p => p.Id == panelId);
        if (panel is null)
        {
            throw new ApiException(404, "not_found", "That space is not available.", false, null);
        }

        if (!_panelItems.TryGetValue(panelId, out var list))
        {
            list = new List<PanelItem>();
            _panelItems[panelId] = list;
        }

        var item = new PanelItem("item-" + Guid.NewGuid().ToString("N")[..8], panelId, title, text, "open", 1, DateTimeOffset.UtcNow, Array.Empty<PanelItemSource>());
        list.Add(item);
        return new PanelDetail(panel, list.ToArray());
    }

    public async Task<PanelDetail> UpdatePanelItemStatusAsync(string panelId, string itemId, string status, long expectedRevision, CancellationToken ct = default)
    {
        await DelayAsync(ct);
        var panel = _panels.FirstOrDefault(p => p.Id == panelId);
        if (panel is null)
        {
            throw new ApiException(404, "not_found", "That space is not available.", false, null);
        }

        var list = _panelItems.TryGetValue(panelId, out var found) ? found : new List<PanelItem>();
        var item = list.FirstOrDefault(i => i.Id == itemId);
        if (item is null)
        {
            throw new ApiException(404, "not_found", "That item is not available.", false, null);
        }

        var index = list.IndexOf(item);
        list[index] = item with { Status = status, Revision = item.Revision + 1, UpdatedAt = DateTimeOffset.UtcNow };
        return new PanelDetail(panel, list.ToArray());
    }

    public ValueTask DisposeAsync()
    {
        GC.SuppressFinalize(this);
        return ValueTask.CompletedTask;
    }
}
