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

public sealed partial class WorkspaceController
{
    // ---------------------------------------------------------------- payloads

    private sealed record AssetUploadPayload(string LocalId, string FileName, string MimeType, string Sha256);

    private sealed record NoteCreatePayload(
        string LocalId,
        string Text,
        string Kind,
        DateTimeOffset CapturedAt,
        IReadOnlyList<string> Tags,
        IReadOnlyList<string> StagedAssetIds,
        string Source,
        string? Timezone,
        string? CaptureContextJson,
        string? VoiceLocalId = null,
        bool TranscriptEdited = false);

    private sealed record NoteUpdatePayload(
        string RecordId,
        string Text,
        int ExpectedVersion,
        IReadOnlyList<string> StagedAssetIds,
        IReadOnlyList<string> RemoveImageAssetIds);

    private sealed record NoteDeletePayload(string RecordId, int ExpectedVersion);

    private sealed record NoteRestorePayload(string RecordId, DateTimeOffset ExpectedDeletedAt);

    private sealed record TextRestorationPayload(string RecordId, int FromVersion, int ExpectedVersion, DateTimeOffset? ExpectedUpdatedAt = null);

    private sealed record ConversationCreatePayload(string LocalId, string? Title);

    private sealed record MessageSendPayload(
        string MessageId,
        string ConversationId,
        string Text,
        IReadOnlyList<MessageSource> Sources,
        bool MessageOnly,
        bool RequestAi);

    private static string SerializePayload<T>(T payload) => JsonSerializer.Serialize(payload, PayloadJson);

    private static T DeserializePayload<T>(string json) =>
        JsonSerializer.Deserialize<T>(json, PayloadJson) ?? throw new InvalidOperationException("Stored operation payload is unreadable.");

    private static string HashOf(string value)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(value));
        return Convert.ToHexString(hash).ToLowerInvariant()[..32];
    }

    // ---------------------------------------------------------- note mutations

    public async Task<CommitResult> CommitNoteAsync(Draft draft, CancellationToken ct = default)
    {
        var store = RequireStore();
        var generation = CurrentGeneration;
        var localId = draft.BaseRecordId ?? Guid.NewGuid().ToString();
        var now = _clock.UtcNow;
        var capturedAt = draft.UpdatedAt == default ? now : draft.UpdatedAt;

        var operations = new List<OutboxOperation>();
        var assetOperationIds = new List<string>();
        foreach (var asset in draft.Assets)
        {
            var uploadId = Guid.NewGuid().ToString();
            var upload = new OutboxOperation(
                uploadId,
                OutboxKind.AssetUpload,
                "asset.upload:" + asset.Sha256 + ":" + asset.FileName + ":" + uploadId,
                SerializePayload(new AssetUploadPayload(asset.LocalId, asset.FileName, asset.MimeType, asset.Sha256)),
                null,
                null,
                OutboxState.Pending,
                0,
                null,
                null,
                Array.Empty<string>(),
                now,
                now);
            operations.Add(upload);
            assetOperationIds.Add(uploadId);
        }

        var clip = draft.Assets.SingleOrDefault(a => a.Voice != null);
        var final = clip?.Voice?.FinalText;
        var kind = clip == null ? "text" : draft.Assets.Count == 1 ? "audio" : "file";
        var createPayload = new NoteCreatePayload(
            localId,
            draft.Text,
            kind,
            capturedAt,
            Array.Empty<string>(),
            draft.Assets.Select(asset => asset.LocalId).ToArray(),
            "windows",
            TimeZoneInfo.Local.Id,
            null, final != null ? clip!.LocalId : null, final != null && draft.Text != final);

        var create = new OutboxOperation(
            Guid.NewGuid().ToString(),
            OutboxKind.NoteCreate,
            "note.create:" + localId,
            SerializePayload(createPayload),
            localId,
            null,
            OutboxState.Pending,
            0,
            null,
            null,
            assetOperationIds,
            now,
            now);
        operations.Add(create);
        if (clip?.Voice?.TranscribeOnSave == true && final == null && string.IsNullOrWhiteSpace(draft.Text))
        {
            operations.Add(new OutboxOperation(Guid.NewGuid().ToString(), OutboxKind.VoiceTranscription,
                "voice.transcribe:" + localId, SerializePayload(clip.LocalId), localId, 1, OutboxState.Pending,
                0, null, null, assetOperationIds.Append(create.Id).ToArray(), now, now));
        }

        // One transaction: the local original, its pending operation and the
        // asset obligations become durable together, before the UI is told "saved".
        await store.ExecuteInTransactionAsync(async token =>
        {
            foreach (var operation in operations) await store.EnqueueAsync(operation, token).ConfigureAwait(false);
            await store.SaveLocalNoteAsync(new LocalNoteRow(
                localId,
                draft.Text,
                kind,
                capturedAt,
                now,
                1,
                "[]",
                "[]",
                "{}",
                "pending_create",
                create.Id,
                null), token).ConfigureAwait(false);
            await store.DeleteDraftAsync(draft.ContextKey, token).ConfigureAwait(false);
            return 0;
        }, ct).ConfigureAwait(false);

        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) return new CommitResult(localId, null, SaveStage.SavedLocally, create);
        Publish();

        var delivered = await DrainAsync(ct).ConfigureAwait(false);
        var stored = await store.GetOperationAsync(create.Id, ct).ConfigureAwait(false);
        var stage = stored?.State == OutboxState.Completed ? SaveStage.Acknowledged : SaveStage.PendingSync;
        Publish();
        return new CommitResult(localId, localId, stage, stored ?? create);
    }

    public async Task<CommitResult> UpdateNoteAsync(string recordId, string text, int expectedVersion, IReadOnlyList<StagedAsset>? newAssets, IReadOnlyList<string>? removeImageAssetIds, CancellationToken ct = default)
    {
        var store = RequireStore();
        var generation = CurrentGeneration;
        var now = _clock.UtcNow;
        var assets = newAssets ?? Array.Empty<StagedAsset>();

        var operations = new List<OutboxOperation>();
        var assetOperationIds = new List<string>();
        foreach (var asset in assets)
        {
            var uploadId = Guid.NewGuid().ToString();
            operations.Add(new OutboxOperation(
                uploadId,
                OutboxKind.AssetUpload,
                "asset.upload:" + asset.Sha256 + ":" + asset.FileName + ":" + uploadId,
                SerializePayload(new AssetUploadPayload(asset.LocalId, asset.FileName, asset.MimeType, asset.Sha256)),
                recordId,
                null,
                OutboxState.Pending,
                0,
                null,
                null,
                Array.Empty<string>(),
                now,
                now));
            assetOperationIds.Add(uploadId);
        }

        var payload = new NoteUpdatePayload(recordId, text, expectedVersion, assets.Select(a => a.LocalId).ToArray(), removeImageAssetIds ?? Array.Empty<string>());
        var payloadJson = SerializePayload(payload);
        // The key names this attempt, not just its intent: a second edit against the same version
        // is a new operation and must not be swallowed by the row the first one left behind.
        var updateId = Guid.NewGuid().ToString();
        var update = new OutboxOperation(
            updateId,
            OutboxKind.NoteUpdate,
            "note.update:" + recordId + ":" + expectedVersion.ToString(CultureInfo.InvariantCulture) + ":" + HashOf(payloadJson) + ":" + updateId,
            payloadJson,
            recordId,
            expectedVersion,
            OutboxState.Pending,
            0,
            null,
            null,
            assetOperationIds,
            now,
            now);
        operations.Add(update);

        var existing = await store.GetNoteAsync(recordId, ct).ConfigureAwait(false);

        await store.ExecuteInTransactionAsync(async token =>
        {
            foreach (var operation in operations) await store.EnqueueAsync(operation, token).ConfigureAwait(false);
            await store.SaveLocalNoteAsync(new LocalNoteRow(
                recordId,
                text,
                existing?.Kind ?? "text",
                existing?.CapturedAt ?? now,
                now,
                expectedVersion,
                JsonSerializer.Serialize(existing?.Tags ?? Array.Empty<string>(), PayloadJson),
                JsonSerializer.Serialize(existing?.Assets ?? Array.Empty<RecordAsset>(), PayloadJson),
                JsonSerializer.Serialize(existing?.Meta ?? new RecordMeta(1, null, null, null, null, null, null), PayloadJson),
                "pending_update",
                update.Id,
                existing?.SyncSeq), token).ConfigureAwait(false);
            return 0;
        }, ct).ConfigureAwait(false);

        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) return new CommitResult(recordId, recordId, SaveStage.PendingSync, update);
        Publish();

        await DrainAsync(ct).ConfigureAwait(false);
        var stored = await store.GetOperationAsync(update.Id, ct).ConfigureAwait(false);
        var stage = stored?.State switch
        {
            OutboxState.Completed => SaveStage.Acknowledged,
            OutboxState.FailedTerminal => SaveStage.Failed,
            _ => SaveStage.PendingSync
        };
        Publish();
        return new CommitResult(recordId, recordId, stage, stored ?? update);
    }

    /// <summary>
    /// Publishes the author's text on top of the version the service holds now. An update rejected
    /// as a version conflict leaves the author's text on this device only, and re-saving it against
    /// the stale version would be rejected again; this reads the current version and asks once more.
    /// </summary>
    public async Task<CommitResult> RebaseNoteAsync(string recordId, string text, CancellationToken ct = default, IReadOnlyList<StagedAsset>? newAssets = null)
    {
        var api = RequireApi();
        var (current, _) = await api.GetNoteAsync(recordId, ct).ConfigureAwait(false);
        if (current.DeletedAt is not null)
        {
            throw new ApiException(409, "record_in_trash", "This original is in Trash. Restore it before continuing.", false, null);
        }
        return await UpdateNoteAsync(recordId, text, current.Version, newAssets, null, ct).ConfigureAwait(false);
    }

    public async Task<DeleteReceipt> DeleteNoteAsync(string recordId, int expectedVersion, CancellationToken ct = default)
    {
        var store = RequireStore();
        var now = _clock.UtcNow;

        // A note that only exists locally has nothing to delete on the service: retire its queued creation.
        var local = await store.GetLocalNoteAsync(recordId, ct).ConfigureAwait(false);
        if (local is not null && local.LocalState == "pending_create")
        {
            var queued = await store.ListOperationsAsync(null, ct).ConfigureAwait(false);
            foreach (var queuedOperation in queued.Where(op => string.Equals(op.RecordId, recordId, StringComparison.Ordinal) && op.State != OutboxState.Completed))
            {
                await store.UpdateOperationAsync(queuedOperation with { State = OutboxState.FailedTerminal, LastError = "Discarded with the local original.", UpdatedAt = now }, ct).ConfigureAwait(false);
            }
            await store.DeleteLocalNoteAsync(recordId, ct).ConfigureAwait(false);
            _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
            Publish();
            return new DeleteReceipt(recordId, expectedVersion, now, now, null, CanRestore: false);
        }

        var payload = SerializePayload(new NoteDeletePayload(recordId, expectedVersion));
        // A deletion cycle is its own operation: after a restore the same version can be deleted
        // again, and that second deletion must reach the service instead of replaying the first.
        var deleteId = Guid.NewGuid().ToString();
        var operation = new OutboxOperation(
            deleteId,
            OutboxKind.NoteDelete,
            "note.delete:" + recordId + ":" + expectedVersion.ToString(CultureInfo.InvariantCulture) + ":" + deleteId,
            payload,
            recordId,
            expectedVersion,
            OutboxState.Pending,
            0,
            null,
            null,
            Array.Empty<string>(),
            now,
            now);

        await store.EnqueueAsync(operation, ct).ConfigureAwait(false);
        await store.MarkNoteDeletedAsync(recordId, now, ct).ConfigureAwait(false);
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        Publish();

        await DrainAsync(ct).ConfigureAwait(false);
        var stored = await store.GetOperationAsync(operation.Id, ct).ConfigureAwait(false);
        if (stored?.ReceiptJson is { Length: > 0 } receipt)
        {
            using var document = JsonDocument.Parse(receipt);
            var root = document.RootElement;
            return new DeleteReceipt(
                root.Str("record_id", recordId),
                root.Int("version", expectedVersion),
                root.Time("deleted_at", now),
                root.Time("expires_at", now),
                root.NullableLong("sync_seq"));
        }
        var retention = _config?.Limits.TrashRetentionDays ?? 7;
        return new DeleteReceipt(recordId, expectedVersion, now, now.AddDays(retention), null);
    }

    public async Task<RestoreReceipt> RestoreNoteAsync(string recordId, DateTimeOffset expectedDeletedAt, CancellationToken ct = default)
    {
        var store = RequireStore();
        var now = _clock.UtcNow;
        var payload = SerializePayload(new NoteRestorePayload(recordId, expectedDeletedAt));
        var restoreId = Guid.NewGuid().ToString();
        var operation = new OutboxOperation(
            restoreId,
            OutboxKind.NoteRestore,
            "note.restore:" + recordId + ":" + expectedDeletedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture) + ":" + restoreId,
            payload,
            recordId,
            null,
            OutboxState.Pending,
            0,
            null,
            null,
            Array.Empty<string>(),
            now,
            now);
        await store.EnqueueAsync(operation, ct).ConfigureAwait(false);
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        Publish();

        await DrainAsync(ct).ConfigureAwait(false);
        var record = await store.GetNoteAsync(recordId, ct).ConfigureAwait(false) ?? EmptyRecord(recordId);
        return new RestoreReceipt(record, record.SyncSeq);
    }

    public async Task<NoteRecord?> RestoreVersionTextAsync(string recordId, int fromVersion, int expectedVersion, DateTimeOffset expectedUpdatedAt, CancellationToken ct = default)
    {
        var store = RequireStore();
        var now = _clock.UtcNow;
        // Freeze the displayed revision. Neither a retry nor a later service
        // capability change may change a previously enqueued receipt body.
        DateTimeOffset? stamp = _config?.Capabilities.Has("record_layer_restoration") == true ? expectedUpdatedAt : null;
        var payload = SerializePayload(new TextRestorationPayload(recordId, fromVersion, expectedVersion, stamp));
        var restorationId = Guid.NewGuid().ToString();
        var operation = new OutboxOperation(
            restorationId,
            OutboxKind.NoteTextRestoration,
            "note.text-restoration:" + recordId + ":" + fromVersion.ToString(CultureInfo.InvariantCulture) + ":" + expectedVersion.ToString(CultureInfo.InvariantCulture) + ":" + restorationId,
            payload,
            recordId,
            expectedVersion,
            OutboxState.Pending,
            0,
            null,
            null,
            Array.Empty<string>(),
            now,
            now);
        await store.EnqueueAsync(operation, ct).ConfigureAwait(false);
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        Publish();
        await DrainAsync(ct).ConfigureAwait(false);
        var stored = await store.GetOperationAsync(restorationId, ct).ConfigureAwait(false);
        if (stored?.State == OutboxState.FailedTerminal)
            throw new InvalidOperationException("The note could not be restored. Review the current version.");
        if (stored?.State != OutboxState.Completed) return null;
        var confirmed = await store.GetNoteAsync(recordId, ct).ConfigureAwait(false);
        if (confirmed is null || confirmed.IsDeleted || confirmed.Version != expectedVersion + 1)
            throw new InvalidOperationException("The note changed again. Reopen it to review the current version.");
        return confirmed;
    }

    // ------------------------------------------------------------------- chat

    /// <summary>
    /// Creates a topic conversation through the operation journal, so the request
    /// carries a stable Idempotency-Key and a replay after a lost acknowledgement
    /// resolves to the original receipt instead of creating a second conversation.
    /// </summary>
    public async Task<ConversationCreateOutcome> CreateConversationAsync(string? title, CancellationToken ct = default)
    {
        var store = RequireStore();
        var generation = CurrentGeneration;
        var now = _clock.UtcNow;
        var localId = Guid.NewGuid().ToString();
        var payload = SerializePayload(new ConversationCreatePayload(localId, title));
        var operation = new OutboxOperation(
            Guid.NewGuid().ToString(),
            OutboxKind.ConversationCreate,
            "conversation.create:" + localId,
            payload,
            null,
            null,
            OutboxState.Pending,
            0,
            null,
            null,
            Array.Empty<string>(),
            now,
            now);
        await store.EnqueueAsync(operation, ct).ConfigureAwait(false);
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        Publish();

        await DrainAsync(ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) return new ConversationCreateOutcome(null, operation, true);

        var stored = await store.GetOperationAsync(operation.Id, ct).ConfigureAwait(false);
        if (stored?.ReceiptJson is { Length: > 0 } receipt)
        {
            using var document = JsonDocument.Parse(receipt);
            if (document.RootElement.Prop("conversation") is { } element)
            {
                return new ConversationCreateOutcome(Json.Conversation(element), stored, false);
            }
        }

        return new ConversationCreateOutcome(null, stored ?? operation, true);
    }

    public async Task<SendOutcome> SendChatAsync(string conversationId, string text, IReadOnlyList<MessageSource> sources, bool messageOnly, CancellationToken ct = default)
    {
        var store = RequireStore();
        var generation = CurrentGeneration;
        var now = _clock.UtcNow;
        var messageId = Guid.NewGuid().ToString();
        var citedSources = await NormalizeSourcesAsync(store, sources, ct).ConfigureAwait(false);
        var payload = new MessageSendPayload(messageId, conversationId, text, citedSources, messageOnly, true);
        var payloadJson = SerializePayload(payload);
        var operation = new OutboxOperation(
            Guid.NewGuid().ToString(),
            messageOnly ? OutboxKind.MessageOnlySend : OutboxKind.MessageSend,
            (messageOnly ? "message.only:" : "message.send:") + messageId,
            payloadJson,
            null,
            null,
            OutboxState.Pending,
            0,
            null,
            null,
            Array.Empty<string>(),
            now,
            now);
        await store.EnqueueAsync(operation, ct).ConfigureAwait(false);
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        Publish();

        await DrainAsync(ct).ConfigureAwait(false);
        if (!IsCurrent(generation)) return new SendOutcome(new ChatMessage(messageId, conversationId, "user", text, citedSources, now, "pending"), null, operation, true);

        var stored = await store.GetOperationAsync(operation.Id, ct).ConfigureAwait(false);
        if (stored?.ReceiptJson is { Length: > 0 } receipt)
        {
            using var document = JsonDocument.Parse(receipt);
            var root = document.RootElement;
            var message = root.Prop("message") is { } messageElement ? Json.Message(messageElement) : Json.Message(root);
            var run = root.Prop("run") is { } runElement ? Json.Run(runElement) : null;
            return new SendOutcome(message, run, stored, false);
        }

        var pending = new ChatMessage(messageId, conversationId, "user", text, citedSources, now, stored?.State == OutboxState.FailedTerminal ? "failed" : "pending");
        return new SendOutcome(pending, null, stored ?? operation, true);
    }

    // ----------------------------------------------------------------- panels

    public Task<PanelDetail> CreatePanelItemAsync(string panelId, string title, string text, CancellationToken ct = default) =>
        RequireApi().CreatePanelItemAsync(panelId, title, text, "panel.item:" + Guid.NewGuid().ToString("N"), ct);

    public Task<PanelDetail> UpdatePanelItemStatusAsync(string panelId, string itemId, string status, long expectedRevision, CancellationToken ct = default) =>
        RequireApi().UpdatePanelItemStatusAsync(panelId, itemId, status, expectedRevision, "panel.status:" + itemId + ":" + status + ":" + expectedRevision.ToString(CultureInfo.InvariantCulture), ct);

    // ------------------------------------------------------------------- sync

    public Task<SyncOutcome> SyncNowAsync(CancellationToken ct = default) => SyncCoreAsync(interactive: true, ct);

    private async Task<SyncOutcome> SyncCoreAsync(bool interactive, CancellationToken ct)
    {
        var store = RequireStore();
        var api = RequireApi();
        var generation = CurrentGeneration;
        var cursor = await store.GetSyncCursorAsync(ct).ConfigureAwait(false);
        var applied = 0;
        string? error = null;

        try
        {
            for (var page = 0; page < 50; page++)
            {
                var batch = await api.GetSyncAsync(cursor, 100, ct).ConfigureAwait(false);
                if (!IsCurrent(generation)) return new SyncOutcome(false, applied, cursor, 0, "workspace changed");
                applied += await store.ApplySyncBatchAsync(batch.Changes, batch.Cursor, ct).ConfigureAwait(false);
                cursor = batch.Cursor;
                if (!batch.HasMore) break;
            }
            _connection = ConnectionState.Online;
            _lastSync = _clock.UtcNow;
            _lastError = null;
        }
        catch (ApiException failure) when (failure.Status == 0 || failure.Retryable)
        {
            _connection = ConnectionState.Offline;
            _lastError = failure.Message;
            error = failure.Message;
        }
        catch (ApiException failure) when (failure.IsUnauthorized)
        {
            _lastError = failure.Message;
            error = failure.Message;
            await RetireAsync(clearStoredSession: true, ct).ConfigureAwait(false);
            return new SyncOutcome(false, applied, cursor, 0, error);
        }

        await DrainAsync(ct, force: interactive).ConfigureAwait(false);
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        Publish();
        return new SyncOutcome(error is null, applied, cursor, _pendingCount, error);
    }

    // --------------------------------------------------------------- delivery

    public async Task RetryOperationAsync(string operationId, CancellationToken ct = default)
    {
        var store = RequireStore();
        var operation = await store.GetOperationAsync(operationId, ct).ConfigureAwait(false);
        if (operation is null) return;
        if (operation.State is not (OutboxState.FailedRetryable or OutboxState.FailedTerminal)) return;
        await store.UpdateOperationAsync(operation with { State = OutboxState.Pending, LastError = null, UpdatedAt = _clock.UtcNow }, ct).ConfigureAwait(false);
        await DrainAsync(ct, force: true).ConfigureAwait(false);
    }

    public async Task DiscardOperationAsync(string operationId, CancellationToken ct = default)
    {
        var store = RequireStore();
        var operation = await store.GetOperationAsync(operationId, ct).ConfigureAwait(false);
        if (operation is null) return;
        await store.UpdateOperationAsync(operation with { State = OutboxState.FailedTerminal, LastError = "Discarded by the owner.", UpdatedAt = _clock.UtcNow }, ct).ConfigureAwait(false);
        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        Publish();
    }

    private async Task<int> DrainAsync(CancellationToken ct, bool force = false)
    {
        var store = _store;
        var api = _api;
        if (store is null || api is null) return 0;

        await _delivery.WaitAsync(ct).ConfigureAwait(false);
        var delivered = 0;
        try
        {
            var generation = CurrentGeneration;
            var operations = await store.ListOperationsAsync(null, ct).ConfigureAwait(false);
            var byId = operations.ToDictionary(op => op.Id, StringComparer.Ordinal);

            // A previous process may have died mid-flight; the stable key makes a replay safe.
            foreach (var stale in operations.Where(op => op.State == OutboxState.InFlight))
            {
                await store.UpdateOperationAsync(stale with { State = OutboxState.Pending }, ct).ConfigureAwait(false);
                byId[stale.Id] = stale with { State = OutboxState.Pending };
            }

            // A note and the uploads it depends on share the time of their transaction.
            // Visit uploads first within that transaction so one sync can deliver the whole note.
            foreach (var operation in operations.OrderBy(op => op.CreatedAt)
                .ThenBy(op => op.DependsOn.Count)
                .ThenBy(op => op.Id, StringComparer.Ordinal))
            {
                if (!IsCurrent(generation)) break;
                var current = byId[operation.Id];
                if (current.State is OutboxState.Completed or OutboxState.FailedTerminal) continue;
                if (!force && current.State == OutboxState.FailedRetryable && !ReadyForRetry(current)) continue;
                if (current.DependsOn.Any(dependency => byId.TryGetValue(dependency, out var dependencyState) && dependencyState.State != OutboxState.Completed)) continue;

                await store.UpdateOperationAsync(current with { State = OutboxState.InFlight, Attempts = current.Attempts + 1, UpdatedAt = _clock.UtcNow }, ct).ConfigureAwait(false);
                try
                {
                    var receipt = await DeliverAsync(store, api, current, ct).ConfigureAwait(false);
                    await store.UpdateOperationAsync(current with
                    {
                        State = OutboxState.Completed,
                        ReceiptJson = receipt,
                        LastError = null,
                        UpdatedAt = _clock.UtcNow
                    }, ct).ConfigureAwait(false);
                    byId[current.Id] = current with { State = OutboxState.Completed };
                    delivered++;
                    _connection = ConnectionState.Online;
                    _lastError = null;
                }
                catch (ApiException failure)
                {
                    var terminal = failure.IsTerminal || failure.IsVersionConflict;
                    var state = terminal ? OutboxState.FailedTerminal : OutboxState.FailedRetryable;
                    await store.UpdateOperationAsync(current with
                    {
                        State = state,
                        LastError = failure.Code + ": " + failure.Message,
                        UpdatedAt = _clock.UtcNow
                    }, ct).ConfigureAwait(false);
                    byId[current.Id] = current with { State = state };

                    if (failure.IsUnauthorized)
                    {
                        _lastError = "The session is no longer valid. Sign in again.";
                        _log.Warn("delivery rejected: session invalid");
                        break;
                    }
                    if (!terminal)
                    {
                        _connection = ConnectionState.Offline;
                        _lastError = failure.Message;
                        // Independent operations may still be deliverable; dependent ones wait.
                        continue;
                    }
                    _log.Warn("operation " + current.Kind + " failed terminally: " + failure.Code);
                }
            }
        }
        finally
        {
            _delivery.Release();
        }

        _pendingCount = await store.PendingCountAsync(ct).ConfigureAwait(false);
        return delivered;
    }

    private bool ReadyForRetry(OutboxOperation operation)
    {
        var delay = TimeSpan.FromSeconds(Math.Min(60, Math.Pow(2, Math.Min(operation.Attempts, 6))));
        return _clock.UtcNow - operation.UpdatedAt >= delay;
    }

    private static FileStream OpenStagedOriginal(string path)
    {
        try
        {
            return File.OpenRead(path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // The note is already durable. Keep the original upload in the journal
            // so that delivery can resume without creating a second note.
            throw new ApiException(0, "asset_unreadable", "The staged file could not be opened. Check file access and retry sync.", true, null);
        }
    }

    private async Task<string> DeliverAsync(ILocalStore store, ITormieApiClient api, OutboxOperation operation, CancellationToken ct)
    {
        switch (operation.Kind)
        {
            case OutboxKind.AssetUpload:
            {
                var payload = DeserializePayload<AssetUploadPayload>(operation.PayloadJson);
                var path = await store.GetStagedPathAsync(payload.LocalId, ct).ConfigureAwait(false)
                           ?? throw new ApiException(0, "asset_missing", "The staged original is no longer available.", false, null);
                var existing = await store.GetUploadedAssetIdAsync(payload.LocalId, ct).ConfigureAwait(false);
                if (!string.IsNullOrEmpty(existing)) return "{\"asset\":{\"id\":\"" + existing + "\"}}";
                await using var stream = OpenStagedOriginal(path);
                var asset = await api.UploadAssetAsync(new AssetUpload(payload.FileName, payload.MimeType, stream, payload.Sha256, operation.RecordId), ct).ConfigureAwait(false);
                await store.SetUploadedAssetIdAsync(payload.LocalId, asset.Id, ct).ConfigureAwait(false);
                return "{\"asset\":{\"id\":\"" + asset.Id + "\",\"sha256\":\"" + asset.Sha256 + "\"}}";
            }

            case OutboxKind.VoiceTranscription:
            {
                var localId = DeserializePayload<string>(operation.PayloadJson);
                var assetId = await store.GetUploadedAssetIdAsync(localId, ct).ConfigureAwait(false);
                if (assetId == null || operation.RecordId == null || api is not TormieApiClient service)
                    throw new ApiException(409, "voice_unavailable", "Check the saved recording before transcribing.", false, null);
                await service.RequestVoiceAsync(operation.RecordId, assetId, operation.StableKey, ct).ConfigureAwait(false);
                return "{}";
            }
            case OutboxKind.NoteCreate:
            {
                var payload = DeserializePayload<NoteCreatePayload>(operation.PayloadJson);
                var assetIds = new List<string>();
                foreach (var localId in payload.StagedAssetIds)
                {
                    var uploaded = await store.GetUploadedAssetIdAsync(localId, ct).ConfigureAwait(false);
                    if (!string.IsNullOrEmpty(uploaded)) assetIds.Add(uploaded);
                }
                var transcriptId = payload.VoiceLocalId == null ? null :
                    await store.GetUploadedAssetIdAsync(payload.VoiceLocalId, ct).ConfigureAwait(false);
                if (payload.Kind is "audio" or "file" && assetIds.Count != payload.StagedAssetIds.Count)
                    throw new ApiException(409, "voice_asset_missing", "The recorded original was not confirmed.", false, null);
                var (record, feedback) = await api.CreateNoteAsync(new NoteCreateInput(
                    payload.LocalId,
                    payload.Text,
                    payload.Kind,
                    payload.CapturedAt,
                    payload.Tags,
                    assetIds,
                    payload.Source,
                    payload.Timezone,
                    payload.CaptureContextJson, transcriptId, payload.TranscriptEdited), operation.StableKey, ct).ConfigureAwait(false);
                await store.ForceUpsertNotesAsync(new[] { record }, ct).ConfigureAwait(false);
                return "{\"record\":" + JsonSerializer.Serialize(new { id = record.Id, version = record.Version, captured_at = record.CapturedAt, feedback }) + "}";
            }

            case OutboxKind.NoteUpdate:
            {
                var payload = DeserializePayload<NoteUpdatePayload>(operation.PayloadJson);
                var assetIds = new List<string>();
                foreach (var localId in payload.StagedAssetIds)
                {
                    var uploaded = await store.GetUploadedAssetIdAsync(localId, ct).ConfigureAwait(false);
                    if (!string.IsNullOrEmpty(uploaded)) assetIds.Add(uploaded);
                }
                var record = await api.UpdateNoteAsync(payload.RecordId, new NoteUpdateInput(
                    payload.Text,
                    payload.ExpectedVersion,
                    null,
                    null,
                    assetIds.Count > 0 ? assetIds : null,
                    payload.RemoveImageAssetIds.Count > 0 ? payload.RemoveImageAssetIds : null), operation.StableKey, ct).ConfigureAwait(false);
                await store.ForceUpsertNotesAsync(new[] { record }, ct).ConfigureAwait(false);
                return "{\"record\":{\"id\":\"" + record.Id + "\",\"version\":" + record.Version + "}}";
            }

            case OutboxKind.NoteDelete:
            {
                var payload = DeserializePayload<NoteDeletePayload>(operation.PayloadJson);
                var receipt = await api.DeleteNoteAsync(payload.RecordId, payload.ExpectedVersion, operation.StableKey, ct).ConfigureAwait(false);
                await store.MarkNoteDeletedAsync(payload.RecordId, receipt.DeletedAt, ct).ConfigureAwait(false);
                return "{\"record_id\":\"" + receipt.RecordId + "\",\"version\":" + receipt.Version +
                       ",\"deleted_at\":\"" + ServiceTime.Format(receipt.DeletedAt) +
                       "\",\"expires_at\":\"" + ServiceTime.Format(receipt.ExpiresAt) + "\"}";
            }

            case OutboxKind.NoteRestore:
            {
                var payload = DeserializePayload<NoteRestorePayload>(operation.PayloadJson);
                // Undo the deletion the service actually admitted. An undo queued while offline
                // cannot know the stamp the service will choose when the queued delete lands, and
                // the service rejects any other token as a stale deletion.
                var expected = payload.ExpectedDeletedAt;
                var cached = await store.GetNoteAsync(payload.RecordId, ct).ConfigureAwait(false);
                if (cached?.DeletedAt is { } admitted) expected = admitted;
                var receipt = await api.RestoreNoteAsync(payload.RecordId, expected, operation.StableKey, ct).ConfigureAwait(false);
                await store.ForceUpsertNotesAsync(new[] { receipt.Record }, ct).ConfigureAwait(false);
                return "{\"record\":{\"id\":\"" + receipt.Record.Id + "\",\"version\":" + receipt.Record.Version + "}}";
            }

            case OutboxKind.NoteTextRestoration:
            {
                var payload = DeserializePayload<TextRestorationPayload>(operation.PayloadJson);
                var record = await api.RestoreTextAsync(payload.RecordId, payload.FromVersion, payload.ExpectedVersion,
                    operation.StableKey, payload.ExpectedUpdatedAt, ct).ConfigureAwait(false);
                if (record.Id != payload.RecordId || record.Version != payload.ExpectedVersion + 1 || record.IsDeleted)
                    throw new ApiException(409, "version_conflict", "The restored revision could not be confirmed.", false, null);
                // Another save may already own this row. Keep its draft and
                // pending operation linked even if the restoration won remotely.
                await store.ExecuteInTransactionAsync(async token =>
                {
                    var current = await store.GetNoteAsync(payload.RecordId, token).ConfigureAwait(false);
                    if (current is null || (!current.IsDeleted && current.Version < record.Version))
                        await store.UpsertNotesAsync(new[] { record }, token).ConfigureAwait(false);
                    return 0;
                }, ct).ConfigureAwait(false);
                return "{\"record\":{\"id\":\"" + record.Id + "\",\"version\":" + record.Version + "}}";
            }

            case OutboxKind.ConversationCreate:
            {
                var payload = DeserializePayload<ConversationCreatePayload>(operation.PayloadJson);
                var conversation = await api.CreateConversationAsync(payload.Title, operation.StableKey, ct).ConfigureAwait(false);
                return "{\"conversation\":{\"id\":\"" + conversation.Id + "\",\"title\":" + JsonSerializer.Serialize(conversation.Title) +
                       ",\"updated_at\":\"" + conversation.UpdatedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture) + "\"}}";
            }

            case OutboxKind.MessageSend:
            case OutboxKind.MessageOnlySend:
            {
                var payload = DeserializePayload<MessageSendPayload>(operation.PayloadJson);
                // The message-only intent carries the current text and nothing else.
                var sources2 = operation.Kind == OutboxKind.MessageOnlySend ? Array.Empty<MessageSource>() : payload.Sources;
                var input = new MessageSendInput(payload.MessageId, payload.ConversationId, payload.Text, sources2, payload.RequestAi);
                var result = operation.Kind == OutboxKind.MessageOnlySend
                    ? await api.SendMessageOnlyAsync(input, operation.StableKey, ct).ConfigureAwait(false)
                    : await api.SendMessageAsync(input, operation.StableKey, ct).ConfigureAwait(false);
                var sources = string.Join(",", sources2.Select(source =>
                    "{\"record_id\":\"" + source.RecordId + "\",\"version\":" + source.Version +
                    (source.Quote is null ? string.Empty : ",\"quote\":" + JsonSerializer.Serialize(source.Quote)) + "}"));
                return "{\"message\":{\"id\":\"" + result.Message.Id + "\",\"conversation_id\":\"" + result.Message.ConversationId +
                       "\",\"role\":\"" + result.Message.Role + "\",\"status\":\"" + result.Message.Status +
                       "\",\"text\":" + JsonSerializer.Serialize(result.Message.Text) +
                       ",\"created_at\":\"" + result.Message.CreatedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture) +
                       "\",\"sources\":[" + sources + "]}" +
                       (result.Run is null
                           ? string.Empty
                           : ",\"run\":{\"id\":\"" + result.Run.Id + "\",\"status\":\"" + result.Run.Status +
                             "\",\"context_mode\":" + (result.Run.ContextMode is null ? "null" : JsonSerializer.Serialize(result.Run.ContextMode)) + "}") + "}";
            }

            default:
                throw new ApiException(0, "unsupported_operation", "This operation kind is not deliverable.", false, null);
        }
    }

    /// <summary>
    /// A citation names a saved version. While a record still has an undelivered
    /// local operation its local text is not the cited version's saved text, so the
    /// excerpt is dropped and the service quotes the cited version itself. The
    /// reference keeps naming the exact record, version and coordinate.
    /// </summary>
    private static async Task<IReadOnlyList<MessageSource>> NormalizeSourcesAsync(
        ILocalStore store,
        IReadOnlyList<MessageSource> sources,
        CancellationToken ct)
    {
        if (sources.Count == 0) return sources;
        var normalized = new List<MessageSource>(sources.Count);
        foreach (var source in sources)
        {
            if (source.Quote is null)
            {
                normalized.Add(source);
                continue;
            }

            var pending = await FindPendingOperationAsync(store, source.RecordId, ct).ConfigureAwait(false);
            normalized.Add(pending is null ? source : source with { Quote = null });
        }

        return normalized;
    }

    private static async Task<OutboxOperation?> FindPendingOperationAsync(ILocalStore store, string recordId, CancellationToken ct)
    {
        var operations = await store.ListOperationsAsync(null, ct).ConfigureAwait(false);
        return operations.FirstOrDefault(op =>
            string.Equals(op.RecordId, recordId, StringComparison.Ordinal) &&
            op.State is OutboxState.Pending or OutboxState.InFlight or OutboxState.FailedRetryable);
    }

    // -------------------------------------------------------------- background

    private void StartBackground()
    {
        if (_background is not null) return;
        var cts = new CancellationTokenSource();
        _background = cts;
        var token = cts.Token;
        _ = Task.Run(async () =>
        {
            while (!token.IsCancellationRequested)
            {
                try
                {
                    await Task.Delay(_syncInterval, token).ConfigureAwait(false);
                    if (token.IsCancellationRequested) break;
                    // Background polling respects the retry backoff; an explicit Sync does not.
                    await SyncCoreAsync(interactive: false, token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (Exception error)
                {
                    _log.Error("background sync failed", error);
                }
            }
        }, token);
    }

    private void StopBackground()
    {
        var cts = _background;
        _background = null;
        if (cts is null) return;
        try
        {
            cts.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }
        cts.Dispose();
    }

    public async ValueTask DisposeAsync()
    {
        StopBackground();
        var store = _store;
        _store = null;
        (_api as IDisposable)?.Dispose();
        _api = null;
        if (store is not null) await store.DisposeAsync().ConfigureAwait(false);
        _authority.Dispose();
        _delivery.Dispose();
    }
}
