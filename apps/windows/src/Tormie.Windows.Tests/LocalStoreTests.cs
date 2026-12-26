using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Storage;
using Xunit;

namespace Tormie.Windows.Tests;

public sealed class LocalStoreTests
{
    private static (SqliteLocalStore Store, TempDirectory Directory) Open()
    {
        var directory = new TempDirectory();
        var fileSystem = new WorkspaceFileSystem(Path.Combine(directory.Path, "workspaces"));
        var store = new SqliteLocalStore(new WorkspaceKey("http://127.0.0.1:4173", "user-a"), fileSystem);
        store.InitializeAsync().GetAwaiter().GetResult();
        return (store, directory);
    }

    [Fact]
    public async Task Chat_pages_survive_restart_without_crossing_threads_accounts_or_the_sync_cursor()
    {
        using var directory = new TempDirectory();
        var files = new WorkspaceFileSystem(Path.Combine(directory.Path, "workspaces"));
        var owner = new WorkspaceKey("https://synthetic.invalid", "user-a");
        var now = DateTimeOffset.UtcNow;
        var thread = new Conversation("card", "Synthetic discussion", now);
        var message = new ChatMessage("turn", thread.Id, "assistant", "Answer",
            new[] { new MessageSource("note", 2, "Synthetic", "original_text") }, now, "complete");
        await using (var store = new SqliteLocalStore(owner, files))
        {
            await store.SetSyncCursorAsync("14");
            await store.WriteChatPageAsync("directory", new[] { thread });
            await store.WriteChatPageAsync("messages:card", new[] { message });
        }

        await using var restored = new SqliteLocalStore(owner, files);
        Assert.Equal(thread, Assert.Single(await restored.ReadChatPageAsync<Conversation>("directory")));
        var row = Assert.Single(await restored.ReadChatPageAsync<ChatMessage>("messages:card"));
        Assert.Equal(message.Id, row.Id);
        Assert.Equal("note", Assert.Single(row.Sources).RecordId);
        Assert.Empty(await restored.ReadChatPageAsync<ChatMessage>("messages:main"));
        await using var other = new SqliteLocalStore(owner with { UserId = "user-b" }, files);
        Assert.Empty(await other.ReadChatPageAsync<ChatMessage>("messages:card"));
        await restored.WriteChatPageAsync("messages:card", Array.Empty<ChatMessage>());
        Assert.Empty(await restored.ReadChatPageAsync<ChatMessage>("messages:card"));
        Assert.Equal("14", await restored.GetSyncCursorAsync());
    }

    [Fact]
    public async Task Drafts_are_isolated_per_context()
    {
        var (store, directory) = Open();
        await using (store)
        using (directory)
        {
            var note = new Draft("note:new", DraftKind.Note, "first", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
            var chat = new Draft("chat:conversation-1", DraftKind.Chat, "second", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
            await store.SaveDraftAsync(note);
            await store.SaveDraftAsync(chat);

            Assert.Equal("first", (await store.GetDraftAsync("note:new"))!.Text);
            Assert.Equal("second", (await store.GetDraftAsync("chat:conversation-1"))!.Text);
            Assert.Single(await store.ListDraftsAsync(DraftKind.Note));
            Assert.Single(await store.ListDraftsAsync(DraftKind.Chat));

            await store.DeleteDraftAsync("note:new");
            Assert.Null(await store.GetDraftAsync("note:new"));
            Assert.NotNull(await store.GetDraftAsync("chat:conversation-1"));
        }
    }

    [Fact]
    public async Task Operation_journal_reuses_a_key_only_for_the_same_operation()
    {
        var (store, directory) = Open();
        await using (store)
        using (directory)
        {
            var now = DateTimeOffset.UtcNow;
            var first = new OutboxOperation("op-1", OutboxKind.NoteCreate, "note.create:abc", "{}", "abc", null, OutboxState.Pending, 0, null, null, Array.Empty<string>(), now, now);
            await store.EnqueueAsync(first);
            await store.EnqueueAsync(first);

            var stored = await store.FindByStableKeyAsync("note.create:abc");
            Assert.NotNull(stored);
            Assert.Equal("op-1", stored!.Id);
            Assert.Single(await store.ListOperationsAsync());

            // A second operation may not take a key the first one owns: silently returning the
            // older row would let a caller believe its write is queued when nothing will deliver it.
            await Assert.ThrowsAsync<InvalidOperationException>(() => store.EnqueueAsync(first with { Id = "op-2" }));
            Assert.Single(await store.ListOperationsAsync());
        }
    }

    [Fact]
    public async Task Sync_batch_respects_per_record_sequence_barriers()
    {
        var (store, directory) = Open();
        await using (store)
        using (directory)
        {
            var record = new NoteRecord("record-1", "user-a", "server text", "text", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, 3, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 12);
            await store.UpsertNotesAsync(new[] { record });

            using var older = JsonDocument.Parse("{\"record\":{\"id\":\"record-1\",\"text\":\"stale\",\"version\":2}}");
            using var newer = JsonDocument.Parse("{\"record\":{\"id\":\"record-1\",\"text\":\"fresh\",\"version\":4}}");

            var applied = await store.ApplySyncBatchAsync(new[]
            {
                new SyncChange(11, "record", "record-1", "upsert", older.RootElement.Clone()),
                new SyncChange(13, "record", "record-1", "upsert", newer.RootElement.Clone())
            }, "13");

            Assert.Equal(1, applied);
            var stored = await store.GetNoteAsync("record-1");
            Assert.Equal("fresh", stored!.Text);
            Assert.Equal(13, stored.SyncSeq);
            Assert.Equal("13", await store.GetSyncCursorAsync());
        }
    }

    [Fact]
    public async Task Sync_delete_is_applied_and_cursor_advances_atomically()
    {
        var (store, directory) = Open();
        await using (store)
        using (directory)
        {
            var record = new NoteRecord("record-2", "user-a", "text", "text", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 1);
            await store.UpsertNotesAsync(new[] { record });

            var applied = await store.ApplySyncBatchAsync(new[] { new SyncChange(5, "record", "record-2", "delete", default) }, "5");
            Assert.Equal(1, applied);
            var stored = await store.GetNoteAsync("record-2");
            Assert.NotNull(stored!.DeletedAt);
            Assert.Equal("5", await store.GetSyncCursorAsync());
        }
    }

    [Fact]
    public async Task Staged_asset_is_promoted_only_with_verified_bytes()
    {
        var (store, directory) = Open();
        await using (store)
        using (directory)
        {
            var source = Path.Combine(directory.Path, "sample.txt");
            await File.WriteAllTextAsync(source, "original bytes");

            var staged = await store.StageAssetAsync(source, "sample.txt", "text/plain");
            Assert.True(File.Exists(staged.LocalPath));
            Assert.Equal(64, staged.Sha256.Length);
            Assert.Equal(new FileInfo(source).Length, staged.SizeBytes);
            Assert.DoesNotContain(".partial", staged.LocalPath);
            Assert.Equal(staged.LocalPath, await store.GetStagedPathAsync(staged.LocalId));
        }
    }

    [Fact]
    public void Workspaces_are_partitioned_by_origin_and_account()
    {
        var directory = new TempDirectory();
        using (directory)
        {
            var fileSystem = new WorkspaceFileSystem(Path.Combine(directory.Path, "workspaces"));
            var a = fileSystem.DirectoryFor(new WorkspaceKey("http://127.0.0.1:4173", "user-a"), "store");
            var b = fileSystem.DirectoryFor(new WorkspaceKey("http://127.0.0.1:4173", "user-b"), "store");
            var otherOrigin = fileSystem.DirectoryFor(new WorkspaceKey("http://127.0.0.1:5000", "user-a"), "store");

            Assert.NotEqual(a, b);
            Assert.NotEqual(a, otherOrigin);
            Assert.True(Directory.Exists(a));
            Assert.True(Directory.Exists(b));
        }
    }
}
