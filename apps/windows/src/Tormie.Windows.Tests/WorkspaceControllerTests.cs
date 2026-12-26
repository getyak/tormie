using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Workspace;
using Xunit;

namespace Tormie.Windows.Tests;

public sealed class WorkspaceControllerTests
{
    private static async Task<WorkspaceController> SignedInAsync(FakeApiClient api)
    {
        var (controller, client, _, _) = ControllerFactory.Create();
        var outcome = await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
        Assert.True(outcome.Success, outcome.Message);
        return controller;
    }

    [Fact]
    public async Task Delayed_restoration_does_not_detach_a_new_local_edit_from_its_conflict()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var now = DateTimeOffset.UtcNow;
            var note = new NoteRecord("record-1", "user-a", "second", "text", now, now, now, 2, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 2);
            api.Server[note.Id] = note;
            await controller.LoadNotesAsync(new NoteListQuery(60, null, null));
            api.Reachable = false;
            Assert.Null(await controller.RestoreVersionTextAsync(note.Id, 1, 2, note.UpdatedAt));
            var pending = await controller.OpenNoteAsync(note.Id, preferLocal: true);
            Assert.Equal(SaveStage.PendingSync, pending.Stage);
            var local = await controller.UpdateNoteAsync(note.Id, "written after review", 2, null, null);
            Assert.Equal(SaveStage.PendingSync, local.Stage);
            api.Reachable = true;
            await controller.SyncNowAsync();
            var result = await controller.OpenNoteAsync(note.Id, preferLocal: true);
            Assert.Equal(3, api.Server[note.Id].Version);
            Assert.Equal("written after review", result.Note.Text);
            Assert.True(result.HasVersionConflict);
            Assert.Equal(SaveStage.Failed, result.Stage);
        }
    }

    [Fact]
    public async Task Text_restoration_does_not_acknowledge_a_stale_Trash_cycle_as_success()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var now = DateTimeOffset.UtcNow;
            var note = new NoteRecord("record-1", "user-a", "second", "text", now, now, now, 2, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 2);
            api.Server[note.Id] = note;
            await controller.LoadNotesAsync(new NoteListQuery(60, null, null));
            api.Server[note.Id] = note with { UpdatedAt = now.AddSeconds(2) };
            await Assert.ThrowsAsync<InvalidOperationException>(() => controller.RestoreVersionTextAsync(note.Id, 1, 2, now));
            Assert.Equal(2, api.Server[note.Id].Version);
            var confirmed = await controller.RestoreVersionTextAsync(note.Id, 1, 2, api.Server[note.Id].UpdatedAt);
            Assert.NotNull(confirmed);
            Assert.Equal(3, confirmed.Version);
        }
    }

    [Fact]
    public async Task Offline_save_is_durable_and_delivers_exactly_once_after_reconnect()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            api.Reachable = false;

            var draft = new Draft("note:new", DraftKind.Note, "离线原文\nwith emoji 🙂", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
            var commit = await controller.CommitNoteAsync(draft);

            Assert.Equal(SaveStage.PendingSync, commit.Stage);
            var outbox = await controller.LoadOutboxAsync();
            Assert.Equal(1, outbox.Pending);
            Assert.Equal(0, api.CreateCalls);

            api.Reachable = true;
            var sync = await controller.SyncNowAsync();

            Assert.True(sync.Applied);
            Assert.Equal(1, api.CreateCalls);
            Assert.Single(api.Server);
            Assert.Equal("离线原文\nwith emoji 🙂", api.Server.Values.Single().Text);
            Assert.Equal(0, sync.PendingAfter);
        }
    }

    [Fact]
    public async Task Lost_acknowledgement_replays_the_same_key_and_creates_one_record()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            api.DropAcknowledgement = _ => true;

            var draft = new Draft("note:new", DraftKind.Note, "first original", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
            var commit = await controller.CommitNoteAsync(draft);

            Assert.Equal(SaveStage.PendingSync, commit.Stage);
            Assert.Single(api.Server);

            api.DropAcknowledgement = null;
            await controller.RetryOperationAsync(commit.Operation!.Id);

            Assert.Single(api.Server);
            var keys = api.IdempotencyKeys.Where(key => key.StartsWith("note.create:", StringComparison.Ordinal)).ToList();
            Assert.Equal(2, keys.Count);
            Assert.Equal(keys[0], keys[1]);

            var outbox = await controller.LoadOutboxAsync();
            Assert.Equal(0, outbox.Pending);
            Assert.Equal(0, outbox.FailedRetryable);
        }
    }

    [Fact]
    public async Task Version_conflict_keeps_the_local_draft_and_fails_the_operation()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var created = new NoteRecord("record-1", "user-a", "v1", "text", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 1);
            api.Server["record-1"] = created;

            var input = Path.Combine(directory.Path, "fixture.txt");
            await File.WriteAllTextAsync(input, "original attachment");
            var asset = await controller.StageAssetAsync(input, "fixture.txt", "text/plain");
            api.Reachable = false;
            var result = await controller.UpdateNoteAsync("record-1", "my v2 wording", expectedVersion: 1, new[] { asset }, null);
            Assert.Equal(SaveStage.PendingSync, result.Stage);

            // A peer commits before the offline update reaches the service.
            api.Server["record-1"] = created with { Text = "peer v2", Version = 2 };
            api.Reachable = true;
            await controller.SyncNowAsync();
            var outbox = await controller.LoadOutboxAsync();
            Assert.Equal(1, outbox.FailedTerminal);

            var cached = await controller.OpenNoteAsync("record-1", preferLocal: true);
            Assert.Equal(SaveStage.Failed, cached.Stage);
            Assert.True(cached.HasVersionConflict);
            Assert.Equal("my v2 wording", cached.Note.Text);
            Assert.Equal(1, cached.Note.Version);
            Assert.Equal("peer v2", api.Server["record-1"].Text);
            Assert.Equal(asset.LocalId, Assert.Single(cached.StagedAssets!).LocalId);

            var resolved = await controller.RebaseNoteAsync("record-1", cached.Note.Text, newAssets: cached.StagedAssets);
            Assert.Equal(SaveStage.Acknowledged, resolved.Stage);
            Assert.Equal("my v2 wording", api.Server["record-1"].Text);
            Assert.Equal("asset-" + asset.Sha256[..8], Assert.Single(api.LastNoteUpdate!.AppendAssetIds!));
            Assert.Equal(1, api.UploadCalls);
        }
    }

    [Fact]
    public async Task Sign_out_hides_the_workspace_and_keeps_obligations_for_their_owner()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            api.Reachable = false;
            await controller.CommitNoteAsync(new Draft("note:new", DraftKind.Note, "pending original", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));

            await controller.SignOutAsync();
            Assert.False(controller.State.SignedIn);
            Assert.Equal(0, controller.State.PendingOperations);

            api.Reachable = true;
            var outcome = await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            Assert.True(outcome.Success);

            var outbox = await controller.LoadOutboxAsync();
            Assert.Equal(1, outbox.Pending);

            await controller.SyncNowAsync();
            Assert.Single(api.Server);
            Assert.Equal("pending original", api.Server.Values.Single().Text);
        }
    }

    [Fact]
    public async Task Staged_reference_is_only_sent_by_an_explicit_send()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            controller.StageReference(new MessageSource("record-1", 3, "exact quote", "original_text"));
            Assert.Single(controller.StagedReferences);
            Assert.Equal(0, api.MessageCalls);

            var outcome = await controller.SendChatAsync("conversation-1", "请看这一段", controller.StagedReferences.ToArray(), messageOnly: false);
            Assert.False(outcome.Queued);
            Assert.Equal(1, api.MessageCalls);
            Assert.Contains(outcome.Message.Sources, source => source.RecordId == "record-1" && source.Version == 3);

            controller.ClearStagedReferences();
            Assert.Empty(controller.StagedReferences);
        }
    }

    [Fact]
    public async Task Message_only_send_never_carries_sources()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var outcome = await controller.SendChatAsync("conversation-1", "plain message", new[] { new MessageSource("record-1", 1, "quote", null) }, messageOnly: true);
            Assert.False(outcome.Queued);
            Assert.Empty(outcome.Message.Sources);
            Assert.Equal("message_only", outcome.Run!.ContextMode);
        }
    }

    [Fact]
    public async Task Notes_read_falls_back_to_the_cache_when_the_service_is_unreachable()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var record = new NoteRecord("record-9", "user-a", "cached original", "text", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 1);
            api.Server["record-9"] = record;
            await controller.LoadNotesAsync(new NoteListQuery(60, null, null));

            api.Reachable = false;
            var view = await controller.LoadNotesAsync(new NoteListQuery(60, null, "cached"));

            Assert.True(view.FromCache);
            Assert.Single(view.Notes);
            Assert.Equal("cached original", view.Notes[0].Text);
            Assert.Equal(ConnectionState.Offline, controller.State.Connection);
        }
    }

    [Fact]
    public async Task Undo_queued_while_offline_restores_the_deletion_the_service_admitted()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var created = new NoteRecord("record-1", "user-a", "原文", "text", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 1);
            api.Server["record-1"] = created;
            await controller.LoadNotesAsync(new NoteListQuery(60, null, null));

            api.Reachable = false;
            var receipt = await controller.DeleteNoteAsync("record-1", 1);
            Assert.True(receipt.CanRestore);
            // The undo is queued with the local clock; the service will stamp its own deletion time.
            await controller.RestoreNoteAsync("record-1", receipt.DeletedAt);

            api.Reachable = true;
            await controller.SyncNowAsync();

            Assert.Null(api.Server["record-1"].DeletedAt);
            Assert.Single(api.RestoreCalls);
            Assert.Equal(api.AdmittedDeletions["record-1"], api.RestoreCalls[0].Expected.ToUniversalTime());
            var outbox = await controller.LoadOutboxAsync();
            Assert.Equal(0, outbox.FailedTerminal);
        }
    }

    [Fact]
    public async Task Deleting_an_original_the_service_never_held_offers_no_undo()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            api.Reachable = false;
            var commit = await controller.CommitNoteAsync(new Draft("note:new", DraftKind.Note, "never synced", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
            Assert.Equal(SaveStage.PendingSync, commit.Stage);

            var receipt = await controller.DeleteNoteAsync(commit.RecordId!, 1);

            Assert.False(receipt.CanRestore);
            Assert.Empty(api.Server);
        }
    }

    [Fact]
    public async Task A_second_deletion_of_the_same_version_reaches_the_service()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var now = DateTimeOffset.UtcNow;
            api.Server["record-1"] = new NoteRecord("record-1", "user-a", "原文", "text", now, now, now, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 1);
            await controller.LoadNotesAsync(new NoteListQuery(60, null, null));

            var first = await controller.DeleteNoteAsync("record-1", 1);
            await controller.RestoreNoteAsync("record-1", first.DeletedAt);
            Assert.Null(api.Server["record-1"].DeletedAt);

            var second = await controller.DeleteNoteAsync("record-1", 1);

            Assert.NotNull(api.Server["record-1"].DeletedAt);
            Assert.Equal(second.DeletedAt, api.Server["record-1"].DeletedAt);
            var keys = api.IdempotencyKeys.Where(key => key.StartsWith("note.delete:", StringComparison.Ordinal)).ToList();
            Assert.Equal(2, keys.Count);
            Assert.NotEqual(keys[0], keys[1]);
            var outbox = await controller.LoadOutboxAsync();
            Assert.Equal(0, outbox.FailedTerminal);
        }
    }

    [Fact]
    public async Task A_rejected_update_keeps_the_text_and_the_author_can_publish_it_on_top()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var now = DateTimeOffset.UtcNow;
            var created = new NoteRecord("record-1", "user-a", "v1", "text", now, now, now, 1, Array.Empty<string>(), Array.Empty<RecordAsset>(), new RecordMeta(1, "web", null, null, null, null, null), null, 1);
            api.Server["record-1"] = created;
            await controller.LoadNotesAsync(new NoteListQuery(60, null, null));

            // Another client moved the original on while this one held version 1.
            api.Server["record-1"] = created with { Text = "peer v2", Version = 2 };

            var rejected = await controller.UpdateNoteAsync("record-1", "my wording", 1, null, null);
            Assert.Equal(SaveStage.Failed, rejected.Stage);

            var cached = await controller.OpenNoteAsync("record-1");
            Assert.Equal(SaveStage.Failed, cached.Stage);
            Assert.Equal("my wording", cached.Note.Text);
            Assert.Equal("peer v2", api.Server["record-1"].Text);

            var resolved = await controller.RebaseNoteAsync("record-1", "my wording");

            Assert.Equal(SaveStage.Acknowledged, resolved.Stage);
            Assert.Equal("my wording", api.Server["record-1"].Text);
            Assert.Equal(3, api.Server["record-1"].Version);
        }
    }

    [Fact]
    public async Task Invalid_credentials_do_not_open_a_workspace()
    {
        var (controller, _, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            var outcome = await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "wrong");
            Assert.False(outcome.Success);
            Assert.Equal("invalid_credentials", outcome.ErrorCode);
            Assert.False(controller.State.SignedIn);
        }
    }
}
