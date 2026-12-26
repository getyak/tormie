using System;
using System.Collections.Generic;
using System.Data;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Data.Sqlite;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Transport;

namespace Tormie.Windows.Core.Storage;

/// <summary>
/// Transactional local metadata for one workspace. Every durable claim the UI
/// makes (a saved draft, a staged original, a queued operation) is committed
/// here first; the journal row and the bytes it depends on are written in one
/// transaction so a pending item never exists without its local evidence.
/// </summary>
public sealed class SqliteLocalStore : ILocalStore
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    private readonly string _connectionString;
    private readonly IWorkspaceFileSystem _fileSystem;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private SqliteConnection? _connection;
    private bool _initialized;

    public SqliteLocalStore(WorkspaceKey key, IWorkspaceFileSystem fileSystem)
    {
        Key = key;
        _fileSystem = fileSystem;
        var directory = fileSystem.DirectoryFor(key, "store");
        fileSystem.EnsurePrivateDirectory(directory);
        var path = Path.Combine(directory, "workspace.db");
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Private,
            Pooling = false
        }.ToString();
    }

    public WorkspaceKey Key { get; }

    public async Task InitializeAsync(CancellationToken ct = default)
    {
        if (_initialized) return;
        if (InTransaction.Value) throw new InvalidOperationException("The store is not initialized.");
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (_initialized) return;
            _connection = new SqliteConnection(_connectionString);
            await _connection.OpenAsync(ct).ConfigureAwait(false);
            await using (var pragma = _connection.CreateCommand())
            {
                // Durable commits: an acknowledged local save must survive power loss.
                pragma.CommandText = "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;";
                await pragma.ExecuteNonQueryAsync(ct).ConfigureAwait(false);
            }
            await using (var schema = _connection.CreateCommand())
            {
                schema.CommandText = Schema;
                await schema.ExecuteNonQueryAsync(ct).ConfigureAwait(false);
            }
            _initialized = true;
        }
        finally
        {
            _gate.Release();
        }
    }

    private const string Schema = @"
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS drafts (
  context_key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  assets_json TEXT NOT NULL,
  base_record_id TEXT,
  base_version INTEGER,
  references_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  kind TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  tags_json TEXT NOT NULL,
  assets_json TEXT NOT NULL,
  meta_json TEXT NOT NULL,
  deleted_at TEXT,
  sync_seq INTEGER,
  local_state TEXT NOT NULL DEFAULT 'synced',
  pending_operation_id TEXT
);
CREATE INDEX IF NOT EXISTS notes_captured ON notes(captured_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS notes_state ON notes(local_state);

CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  stable_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  record_id TEXT,
  expected_version INTEGER,
  state TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  receipt_json TEXT,
  depends_on_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS operations_state ON operations(state, created_at);

CREATE TABLE IF NOT EXISTS staged_assets (
  local_id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  local_path TEXT NOT NULL,
  uploaded_asset_id TEXT,
  created_at TEXT NOT NULL
);
";

    private static readonly AsyncLocal<bool> InTransaction = new();

    private async Task<T> ReadAsync<T>(Func<SqliteConnection, CancellationToken, Task<T>> work, CancellationToken ct)
    {
        await InitializeAsync(ct).ConfigureAwait(false);
        // Work already inside an open transaction must not re-acquire the store gate.
        if (InTransaction.Value) return await work(_connection!, ct).ConfigureAwait(false);
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            return await work(_connection!, ct).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    public Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken ct = default)
    {
        if (InTransaction.Value) return work(ct);
        return ReadAsync(async (connection, token) =>
        {
            await using var transaction = (SqliteTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, token).ConfigureAwait(false);
            InTransaction.Value = true;
            try
            {
                var result = await work(token).ConfigureAwait(false);
                await transaction.CommitAsync(token).ConfigureAwait(false);
                return result;
            }
            catch
            {
                await transaction.RollbackAsync(token).ConfigureAwait(false);
                throw;
            }
            finally
            {
                InTransaction.Value = false;
            }
        }, ct);
    }

    // ------------------------------------------------------------------ drafts

    public Task<Draft?> GetDraftAsync(string contextKey, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT context_key, kind, text, assets_json, base_record_id, base_version, references_json, updated_at FROM drafts WHERE context_key=$key";
            command.Parameters.AddWithValue("$key", contextKey);
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            if (!await reader.ReadAsync(token).ConfigureAwait(false)) return null;
            return ReadDraft(reader);
        }, ct);

    public Task<IReadOnlyList<Draft>> ListDraftsAsync(DraftKind kind, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            var list = new List<Draft>();
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT context_key, kind, text, assets_json, base_record_id, base_version, references_json, updated_at FROM drafts WHERE kind=$kind ORDER BY updated_at DESC";
            command.Parameters.AddWithValue("$kind", kind.ToString());
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            while (await reader.ReadAsync(token).ConfigureAwait(false)) list.Add(ReadDraft(reader));
            return (IReadOnlyList<Draft>)list;
        }, ct);

    private static Draft ReadDraft(SqliteDataReader reader) => new(
        reader.GetString(0),
        Enum.Parse<DraftKind>(reader.GetString(1)),
        reader.GetString(2),
        Deserialize<List<StagedAsset>>(reader.GetString(3)) ?? new List<StagedAsset>(),
        reader.IsDBNull(4) ? null : reader.GetString(4),
        reader.IsDBNull(5) ? null : reader.GetInt32(5),
        DateTimeOffset.Parse(reader.GetString(7), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        Deserialize<List<MessageSource>>(reader.GetString(6)) ?? new List<MessageSource>());

    public Task SaveDraftAsync(Draft draft, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = @"
INSERT INTO drafts (context_key, kind, text, assets_json, base_record_id, base_version, references_json, updated_at)
VALUES ($key,$kind,$text,$assets,$base,$version,$refs,$updated)
ON CONFLICT(context_key) DO UPDATE SET kind=$kind, text=$text, assets_json=$assets, base_record_id=$base, base_version=$version, references_json=$refs, updated_at=$updated";
            command.Parameters.AddWithValue("$key", draft.ContextKey);
            command.Parameters.AddWithValue("$kind", draft.Kind.ToString());
            command.Parameters.AddWithValue("$text", draft.Text);
            command.Parameters.AddWithValue("$assets", Serialize(draft.Assets));
            command.Parameters.AddWithValue("$base", (object?)draft.BaseRecordId ?? DBNull.Value);
            command.Parameters.AddWithValue("$version", (object?)draft.BaseVersion ?? DBNull.Value);
            command.Parameters.AddWithValue("$refs", Serialize(draft.References));
            command.Parameters.AddWithValue("$updated", draft.UpdatedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return 0;
        }, ct);

    public Task DeleteDraftAsync(string contextKey, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "DELETE FROM drafts WHERE context_key=$key";
            command.Parameters.AddWithValue("$key", contextKey);
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return 0;
        }, ct);

    // ------------------------------------------------------------------- notes

    public Task UpsertNotesAsync(IEnumerable<NoteRecord> records, CancellationToken ct = default) =>
        UpsertCoreAsync(records, respectPendingOperations: true, ct);

    public Task ForceUpsertNotesAsync(IEnumerable<NoteRecord> records, CancellationToken ct = default) =>
        UpsertCoreAsync(records, respectPendingOperations: false, ct);

    private Task<int> UpsertCoreAsync(IEnumerable<NoteRecord> records, bool respectPendingOperations, CancellationToken ct) =>
        ReadAsync(async (connection, token) =>
        {
            foreach (var record in records)
            {
                await using var command = connection.CreateCommand();
                var guard = respectPendingOperations
                    ? " WHERE NOT EXISTS (SELECT 1 FROM operations o WHERE o.id = notes.pending_operation_id AND o.state <> 'Completed')"
                    : string.Empty;
                command.CommandText = @"
INSERT INTO notes (id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, deleted_at, sync_seq, local_state, pending_operation_id)
VALUES ($id,$text,$kind,$captured,$updated,$version,$tags,$assets,$meta,$deleted,$seq,'synced',NULL)
ON CONFLICT(id) DO UPDATE SET text=$text, kind=$kind, captured_at=$captured, updated_at=$updated, version=$version,
  tags_json=$tags, assets_json=$assets, meta_json=$meta, deleted_at=$deleted, sync_seq=$seq, local_state='synced', pending_operation_id=NULL" + guard;
                BindNote(command, record);
                await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            }
            return 0;
        }, ct);

    private static void BindNote(SqliteCommand command, NoteRecord record)
    {
        command.Parameters.AddWithValue("$id", record.Id);
        command.Parameters.AddWithValue("$text", record.Text);
        command.Parameters.AddWithValue("$kind", record.Kind);
        command.Parameters.AddWithValue("$captured", record.CapturedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
        command.Parameters.AddWithValue("$updated", record.UpdatedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
        command.Parameters.AddWithValue("$version", record.Version);
        command.Parameters.AddWithValue("$tags", Serialize(record.Tags));
        command.Parameters.AddWithValue("$assets", Serialize(record.Assets));
        command.Parameters.AddWithValue("$meta", Serialize(record.Meta));
        command.Parameters.AddWithValue("$deleted", (object?)record.DeletedAt?.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture) ?? DBNull.Value);
        command.Parameters.AddWithValue("$seq", (object?)record.SyncSeq ?? DBNull.Value);
    }

    public Task<NoteRecord?> GetNoteAsync(string id, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, deleted_at, sync_seq FROM notes WHERE id=$id";
            command.Parameters.AddWithValue("$id", id);
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            if (!await reader.ReadAsync(token).ConfigureAwait(false)) return null;
            return ReadNote(reader, Key.UserId);
        }, ct);

    private static NoteRecord ReadNote(SqliteDataReader reader, string userId) => new(
        reader.GetString(0),
        userId,
        reader.GetString(1),
        reader.GetString(2),
        DateTimeOffset.Parse(reader.GetString(4), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        DateTimeOffset.Parse(reader.GetString(4), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        DateTimeOffset.Parse(reader.GetString(3), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        reader.GetInt32(5),
        Deserialize<List<string>>(reader.GetString(6)) ?? new List<string>(),
        Deserialize<List<RecordAsset>>(reader.GetString(7)) ?? new List<RecordAsset>(),
        Deserialize<RecordMeta>(reader.GetString(8)) ?? new RecordMeta(1, null, null, null, null, null, null),
        reader.IsDBNull(9) ? null : DateTimeOffset.Parse(reader.GetString(9), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        reader.IsDBNull(10) ? null : reader.GetInt64(10));

    public Task<IReadOnlyList<NoteRecord>> QueryNotesAsync(string? query, int limit, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            var list = new List<NoteRecord>();
            await using var command = connection.CreateCommand();
            var text = string.IsNullOrWhiteSpace(query) ? null : query.Trim();
            command.CommandText = text is null
                ? "SELECT id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, deleted_at, sync_seq FROM notes WHERE deleted_at IS NULL ORDER BY captured_at DESC, id DESC LIMIT $limit"
                : "SELECT id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, deleted_at, sync_seq FROM notes WHERE deleted_at IS NULL AND (text LIKE $like OR tags_json LIKE $like) ORDER BY captured_at DESC, id DESC LIMIT $limit";
            command.Parameters.AddWithValue("$limit", limit);
            if (text is not null) command.Parameters.AddWithValue("$like", "%" + text + "%");
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            while (await reader.ReadAsync(token).ConfigureAwait(false)) list.Add(ReadNote(reader, Key.UserId));
            return (IReadOnlyList<NoteRecord>)list;
        }, ct);

    public Task MarkNoteDeletedAsync(string id, DateTimeOffset deletedAt, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "UPDATE notes SET deleted_at=$deleted, local_state='synced' WHERE id=$id";
            command.Parameters.AddWithValue("$id", id);
            command.Parameters.AddWithValue("$deleted", deletedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return 0;
        }, ct);

    public Task<long> CountNotesAsync(CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL";
            var result = await command.ExecuteScalarAsync(token).ConfigureAwait(false);
            return Convert.ToInt64(result, CultureInfo.InvariantCulture);
        }, ct);

    // ----------------------------------------------------------- local originals

    public Task<LocalNoteRow> SaveLocalNoteAsync(LocalNoteRow row, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = @"
INSERT INTO notes (id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, deleted_at, sync_seq, local_state, pending_operation_id)
VALUES ($id,$text,$kind,$captured,$updated,$version,$tags,$assets,$meta,NULL,$seq,$state,$op)
ON CONFLICT(id) DO UPDATE SET text=$text, kind=$kind, captured_at=$captured, updated_at=$updated, version=$version,
  tags_json=$tags, assets_json=$assets, meta_json=$meta, local_state=$state, pending_operation_id=$op";
            command.Parameters.AddWithValue("$id", row.Id);
            command.Parameters.AddWithValue("$text", row.Text);
            command.Parameters.AddWithValue("$kind", row.Kind);
            command.Parameters.AddWithValue("$captured", row.CapturedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
            command.Parameters.AddWithValue("$updated", row.UpdatedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
            command.Parameters.AddWithValue("$version", row.Version);
            command.Parameters.AddWithValue("$tags", row.TagsJson);
            command.Parameters.AddWithValue("$assets", row.AssetsJson);
            command.Parameters.AddWithValue("$meta", row.MetaJson);
            command.Parameters.AddWithValue("$seq", (object?)row.SyncSeq ?? DBNull.Value);
            command.Parameters.AddWithValue("$state", row.LocalState);
            command.Parameters.AddWithValue("$op", (object?)row.PendingOperationId ?? DBNull.Value);
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return row;
        }, ct);

    public Task<LocalNoteRow?> GetLocalNoteAsync(string id, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, local_state, pending_operation_id, sync_seq FROM notes WHERE id=$id";
            command.Parameters.AddWithValue("$id", id);
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            if (!await reader.ReadAsync(token).ConfigureAwait(false)) return null;
            return ReadLocalNote(reader);
        }, ct);

    public Task<IReadOnlyList<LocalNoteRow>> ListLocalNotesAsync(CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            var list = new List<LocalNoteRow>();
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, local_state, pending_operation_id, sync_seq FROM notes WHERE local_state<>'synced' ORDER BY captured_at DESC";
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            while (await reader.ReadAsync(token).ConfigureAwait(false)) list.Add(ReadLocalNote(reader));
            return (IReadOnlyList<LocalNoteRow>)list;
        }, ct);

    private static LocalNoteRow ReadLocalNote(SqliteDataReader reader) => new(
        reader.GetString(0),
        reader.GetString(1),
        reader.GetString(2),
        DateTimeOffset.Parse(reader.GetString(3), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        DateTimeOffset.Parse(reader.GetString(4), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        reader.GetInt32(5),
        reader.GetString(6),
        reader.GetString(7),
        reader.GetString(8),
        reader.GetString(9),
        reader.IsDBNull(10) ? null : reader.GetString(10),
        reader.IsDBNull(11) ? null : reader.GetInt64(11));

    public Task DeleteLocalNoteAsync(string id, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "DELETE FROM notes WHERE id=$id AND local_state<>'synced'";
            command.Parameters.AddWithValue("$id", id);
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return 0;
        }, ct);

    // --------------------------------------------------------------- operations

    public Task<OutboxOperation> EnqueueAsync(OutboxOperation operation, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = @"
INSERT INTO operations (id, kind, stable_key, payload_json, record_id, expected_version, state, attempts, last_error, receipt_json, depends_on_json, created_at, updated_at)
VALUES ($id,$kind,$key,$payload,$record,$version,$state,$attempts,$error,$receipt,$depends,$created,$updated)
ON CONFLICT(stable_key) DO UPDATE SET updated_at=$updated";
            BindOperation(command, operation);
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            var stored = await FindByStableKeyCoreAsync(connection, operation.StableKey, token).ConfigureAwait(false);
            // A key another operation already owns means this write was dropped. Returning the older
            // row would let the surface claim work the journal will never deliver.
            if (stored is not null && !string.Equals(stored.Id, operation.Id, StringComparison.Ordinal))
            {
                throw new InvalidOperationException("The operation journal already holds another operation for key " + operation.StableKey + ".");
            }
            return stored ?? operation;
        }, ct);

    private static void BindOperation(SqliteCommand command, OutboxOperation operation)
    {
        command.Parameters.AddWithValue("$id", operation.Id);
        command.Parameters.AddWithValue("$kind", operation.Kind.ToString());
        command.Parameters.AddWithValue("$key", operation.StableKey);
        command.Parameters.AddWithValue("$payload", operation.PayloadJson);
        command.Parameters.AddWithValue("$record", (object?)operation.RecordId ?? DBNull.Value);
        command.Parameters.AddWithValue("$version", (object?)operation.ExpectedVersion ?? DBNull.Value);
        command.Parameters.AddWithValue("$state", operation.State.ToString());
        command.Parameters.AddWithValue("$attempts", operation.Attempts);
        command.Parameters.AddWithValue("$error", (object?)operation.LastError ?? DBNull.Value);
        command.Parameters.AddWithValue("$receipt", (object?)operation.ReceiptJson ?? DBNull.Value);
        command.Parameters.AddWithValue("$depends", Serialize(operation.DependsOn));
        command.Parameters.AddWithValue("$created", operation.CreatedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
        command.Parameters.AddWithValue("$updated", operation.UpdatedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
    }

    public Task<IReadOnlyList<OutboxOperation>> ListOperationsAsync(OutboxState? state = null, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            var list = new List<OutboxOperation>();
            await using var command = connection.CreateCommand();
            command.CommandText = state is null
                ? "SELECT id, kind, stable_key, payload_json, record_id, expected_version, state, attempts, last_error, receipt_json, depends_on_json, created_at, updated_at FROM operations ORDER BY created_at"
                : "SELECT id, kind, stable_key, payload_json, record_id, expected_version, state, attempts, last_error, receipt_json, depends_on_json, created_at, updated_at FROM operations WHERE state=$state ORDER BY created_at";
            if (state is not null) command.Parameters.AddWithValue("$state", state.ToString());
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            while (await reader.ReadAsync(token).ConfigureAwait(false)) list.Add(ReadOperation(reader));
            return (IReadOnlyList<OutboxOperation>)list;
        }, ct);

    public Task<OutboxOperation?> GetOperationAsync(string id, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT id, kind, stable_key, payload_json, record_id, expected_version, state, attempts, last_error, receipt_json, depends_on_json, created_at, updated_at FROM operations WHERE id=$id";
            command.Parameters.AddWithValue("$id", id);
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            if (!await reader.ReadAsync(token).ConfigureAwait(false)) return null;
            return ReadOperation(reader);
        }, ct);

    public Task<OutboxOperation?> FindByStableKeyAsync(string stableKey, CancellationToken ct = default) =>
        ReadAsync((connection, token) => FindByStableKeyCoreAsync(connection, stableKey, token), ct);

    private static async Task<OutboxOperation?> FindByStableKeyCoreAsync(SqliteConnection connection, string stableKey, CancellationToken token)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, kind, stable_key, payload_json, record_id, expected_version, state, attempts, last_error, receipt_json, depends_on_json, created_at, updated_at FROM operations WHERE stable_key=$key";
        command.Parameters.AddWithValue("$key", stableKey);
        await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
        if (!await reader.ReadAsync(token).ConfigureAwait(false)) return null;
        return ReadOperation(reader);
    }

    private static OutboxOperation ReadOperation(SqliteDataReader reader) => new(
        reader.GetString(0),
        Enum.Parse<OutboxKind>(reader.GetString(1)),
        reader.GetString(2),
        reader.GetString(3),
        reader.IsDBNull(4) ? null : reader.GetString(4),
        reader.IsDBNull(5) ? null : reader.GetInt32(5),
        Enum.Parse<OutboxState>(reader.GetString(6)),
        reader.GetInt32(7),
        reader.IsDBNull(8) ? null : reader.GetString(8),
        reader.IsDBNull(9) ? null : reader.GetString(9),
        Deserialize<List<string>>(reader.GetString(10)) ?? new List<string>(),
        DateTimeOffset.Parse(reader.GetString(11), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        DateTimeOffset.Parse(reader.GetString(12), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind));

    public Task UpdateOperationAsync(OutboxOperation operation, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = @"
UPDATE operations SET kind=$kind, payload_json=$payload, record_id=$record, expected_version=$version, state=$state,
  attempts=$attempts, last_error=$error, receipt_json=$receipt, depends_on_json=$depends, updated_at=$updated WHERE id=$id";
            BindOperation(command, operation);
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return 0;
        }, ct);

    public Task<int> PendingCountAsync(CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT COUNT(*) FROM operations WHERE state IN ('Pending','InFlight','FailedRetryable')";
            var result = await command.ExecuteScalarAsync(token).ConfigureAwait(false);
            return Convert.ToInt32(result, CultureInfo.InvariantCulture);
        }, ct);

    public Task<T[]> ReadChatPageAsync<T>(string key, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT value FROM meta WHERE key=$key";
            command.Parameters.AddWithValue("$key", "chat:" + key);
            var value = await command.ExecuteScalarAsync(token).ConfigureAwait(false);
            return value is string json ? Deserialize<T[]>(json) ?? Array.Empty<T>() : Array.Empty<T>();
        }, ct);

    public Task WriteChatPageAsync<T>(string key, IReadOnlyList<T> rows, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = rows.Count == 0 ? "DELETE FROM meta WHERE key=$key"
                : "INSERT OR REPLACE INTO meta (key, value) VALUES ($key, $value)";
            command.Parameters.AddWithValue("$key", "chat:" + key);
            if (rows.Count > 0) command.Parameters.AddWithValue("$value", Serialize(rows));
            return await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
        }, ct);

    // ------------------------------------------------------------------ cursor

    public Task<string> GetSyncCursorAsync(CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT value FROM meta WHERE key='sync_cursor'";
            var result = await command.ExecuteScalarAsync(token).ConfigureAwait(false);
            return result is string value ? value : "0";
        }, ct);

    public Task SetSyncCursorAsync(string cursor, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "INSERT INTO meta (key, value) VALUES ('sync_cursor', $value) ON CONFLICT(key) DO UPDATE SET value=$value";
            command.Parameters.AddWithValue("$value", cursor);
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return 0;
        }, ct);

    public Task<int> ApplySyncBatchAsync(IReadOnlyList<SyncChange> changes, string cursor, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var transaction = (SqliteTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, token).ConfigureAwait(false);
            try
            {
                var applied = 0;
                foreach (var change in changes)
                {
                    if (!string.Equals(change.Entity, "record", StringComparison.Ordinal)) continue;
                    await using var barrier = connection.CreateCommand();
                    barrier.Transaction = transaction;
                    barrier.CommandText = "SELECT sync_seq FROM notes WHERE id=$id";
                    barrier.Parameters.AddWithValue("$id", change.Id);
                    var existing = await barrier.ExecuteScalarAsync(token).ConfigureAwait(false);
                    var known = existing is null or DBNull ? (long?)null : Convert.ToInt64(existing, CultureInfo.InvariantCulture);
                    if (known is not null && known.Value >= change.Seq) continue;

                    if (string.Equals(change.Operation, "delete", StringComparison.Ordinal))
                    {
                        await using var delete = connection.CreateCommand();
                        delete.Transaction = transaction;
                        delete.CommandText = @"
INSERT INTO notes (id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, deleted_at, sync_seq, local_state, pending_operation_id)
VALUES ($id,'', 'text', $now, $now, 1, '[]', '[]', '{}', $now, $seq, 'synced', NULL)
ON CONFLICT(id) DO UPDATE SET deleted_at=$now, sync_seq=$seq, local_state='synced', pending_operation_id=NULL";
                        delete.Parameters.AddWithValue("$id", change.Id);
                        delete.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
                        delete.Parameters.AddWithValue("$seq", change.Seq);
                        await delete.ExecuteNonQueryAsync(token).ConfigureAwait(false);
                        applied++;
                        continue;
                    }

                    if (change.Data.ValueKind != JsonValueKind.Object) continue;
                    var element = change.Data.Prop("record") is { } wrapped ? wrapped : change.Data;
                    var record = Transport.Json.Note(element);
                    if (string.IsNullOrEmpty(record.Id)) record = record with { Id = change.Id };

                    await using var upsert = connection.CreateCommand();
                    upsert.Transaction = transaction;
                    upsert.CommandText = @"
INSERT INTO notes (id, text, kind, captured_at, updated_at, version, tags_json, assets_json, meta_json, deleted_at, sync_seq, local_state, pending_operation_id)
VALUES ($id,$text,$kind,$captured,$updated,$version,$tags,$assets,$meta,$deleted,$seq,'synced',NULL)
ON CONFLICT(id) DO UPDATE SET text=$text, kind=$kind, captured_at=$captured, updated_at=$updated, version=$version,
  tags_json=$tags, assets_json=$assets, meta_json=$meta, deleted_at=$deleted, sync_seq=$seq, local_state='synced', pending_operation_id=NULL
  WHERE NOT EXISTS (SELECT 1 FROM operations o WHERE o.id = notes.pending_operation_id AND o.state <> 'Completed')";
                    BindNote(upsert, record with { SyncSeq = change.Seq });
                    await upsert.ExecuteNonQueryAsync(token).ConfigureAwait(false);
                    applied++;
                }

                await using (var cursorCommand = connection.CreateCommand())
                {
                    cursorCommand.Transaction = transaction;
                    cursorCommand.CommandText = "INSERT INTO meta (key, value) VALUES ('sync_cursor', $value) ON CONFLICT(key) DO UPDATE SET value=$value";
                    cursorCommand.Parameters.AddWithValue("$value", cursor);
                    await cursorCommand.ExecuteNonQueryAsync(token).ConfigureAwait(false);
                }

                await transaction.CommitAsync(token).ConfigureAwait(false);
                return applied;
            }
            catch
            {
                await transaction.RollbackAsync(token).ConfigureAwait(false);
                throw;
            }
        }, ct);

    // ------------------------------------------------------------------ assets

    public Task<StagedAsset> StageAssetAsync(string sourcePath, string fileName, string mimeType, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            var staging = _fileSystem.StagingDirectoryFor(Key);
            _fileSystem.EnsurePrivateDirectory(staging);
            var localId = Guid.NewGuid().ToString();
            var temporary = Path.Combine(staging, localId + ".partial");
            var final = Path.Combine(staging, localId + ".bin");

            await using (var source = File.OpenRead(sourcePath))
            await using (var target = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None, 65536, useAsync: true))
            {
                await source.CopyToAsync(target, token).ConfigureAwait(false);
                await target.FlushAsync(token).ConfigureAwait(false);
            }

            string sha256;
            long size;
            await using (var stream = File.OpenRead(temporary))
            {
                var hash = await SHA256.HashDataAsync(stream, token).ConfigureAwait(false);
                sha256 = Convert.ToHexString(hash).ToLowerInvariant();
                size = stream.Length;
            }

            // Crash-recoverable promotion: the visible staged asset only exists after its bytes are verified.
            File.Move(temporary, final, overwrite: true);

            var asset = new StagedAsset(localId, fileName, mimeType, size, sha256, final);
            await using var command = connection.CreateCommand();
            command.CommandText = @"
INSERT INTO staged_assets (local_id, file_name, mime_type, size_bytes, sha256, local_path, uploaded_asset_id, created_at)
VALUES ($id,$name,$mime,$size,$sha,$path,NULL,$created)";
            command.Parameters.AddWithValue("$id", localId);
            command.Parameters.AddWithValue("$name", fileName);
            command.Parameters.AddWithValue("$mime", mimeType);
            command.Parameters.AddWithValue("$size", size);
            command.Parameters.AddWithValue("$sha", sha256);
            command.Parameters.AddWithValue("$path", final);
            command.Parameters.AddWithValue("$created", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return asset;
        }, ct);

    public Task<string?> GetStagedPathAsync(string localId, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT local_path FROM staged_assets WHERE local_id=$id";
            command.Parameters.AddWithValue("$id", localId);
            var result = await command.ExecuteScalarAsync(token).ConfigureAwait(false);
            return result as string;
        }, ct);

    public Task<string?> GetUploadedAssetIdAsync(string localId, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT uploaded_asset_id FROM staged_assets WHERE local_id=$id";
            command.Parameters.AddWithValue("$id", localId);
            var result = await command.ExecuteScalarAsync(token).ConfigureAwait(false);
            return result as string;
        }, ct);

    public Task SetUploadedAssetIdAsync(string localId, string assetId, CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "UPDATE staged_assets SET uploaded_asset_id=$asset WHERE local_id=$id";
            command.Parameters.AddWithValue("$id", localId);
            command.Parameters.AddWithValue("$asset", assetId);
            await command.ExecuteNonQueryAsync(token).ConfigureAwait(false);
            return 0;
        }, ct);

    public Task<IReadOnlyList<StagedAsset>> ListStagedAssetsAsync(CancellationToken ct = default) =>
        ReadAsync(async (connection, token) =>
        {
            var list = new List<StagedAsset>();
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT local_id, file_name, mime_type, size_bytes, sha256, local_path, uploaded_asset_id FROM staged_assets";
            await using var reader = await command.ExecuteReaderAsync(token).ConfigureAwait(false);
            while (await reader.ReadAsync(token).ConfigureAwait(false))
            {
                list.Add(new StagedAsset(
                    reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetInt64(3),
                    reader.GetString(4), reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6)));
            }
            return (IReadOnlyList<StagedAsset>)list;
        }, ct);

    // ---------------------------------------------------------------- plumbing

    private static string Serialize<T>(T value) => JsonSerializer.Serialize(value, Json);

    private static T? Deserialize<T>(string value)
    {
        if (string.IsNullOrWhiteSpace(value)) return default;
        try
        {
            return JsonSerializer.Deserialize<T>(value, Json);
        }
        catch (JsonException)
        {
            return default;
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_connection is not null)
            {
                await _connection.DisposeAsync().ConfigureAwait(false);
                _connection = null;
            }
            _initialized = false;
        }
        finally
        {
            _gate.Release();
            _gate.Dispose();
        }
    }
}

public sealed class SqliteLocalStoreFactory : ILocalStoreFactory
{
    private readonly IWorkspaceFileSystem _fileSystem;

    public SqliteLocalStoreFactory(IWorkspaceFileSystem fileSystem) => _fileSystem = fileSystem;

    public async Task<ILocalStore> OpenAsync(WorkspaceKey key, CancellationToken ct = default)
    {
        var store = new SqliteLocalStore(key, _fileSystem);
        await store.InitializeAsync(ct).ConfigureAwait(false);
        return store;
    }
}
