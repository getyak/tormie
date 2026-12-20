using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Xunit;

namespace Tormie.Windows.Tests;

public sealed class QuickCaptureTests
{
    [Fact]
    public async Task Voice_corrections_keep_the_same_audio_across_restart_without_a_file_job()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var first = new QuickCaptureViewModel(controller);
            await first.LoadAsync();
            var path = Path.Combine(directory.Path, "sample.wav");
            await File.WriteAllTextAsync(path, "Synthetic original");
            var asset = await controller.StageAssetAsync(path, "sample.wav", "audio/wav");
            first.Attachments.Add(new QuickCaptureAttachment(asset with { Voice = new VoiceDraft("Final", false) }));
            first.Text = "Corrected";
            Assert.True(await first.KeepDraftAsync());
            var next = new QuickCaptureViewModel(controller);
            await next.LoadAsync();
            Assert.Equal("Final", Assert.Single(next.Attachments).Asset.Voice?.FinalText);
            await next.SaveCommand.ExecuteAsync();
            Assert.Equal(1, api.UploadCalls);
            Assert.Equal("audio", api.LastCreate!.Kind);
            Assert.True(api.LastCreate.TranscriptEdited);
            Assert.Equal(Assert.Single(api.LastCreate.AssetIds), api.LastCreate.TranscriptAssetId);
            Assert.DoesNotContain((await controller.LoadOutboxAsync()).Operations, op => op.Kind == OutboxKind.VoiceTranscription);
        }
    }

    [Fact]
    public async Task Keeping_the_draft_before_signout_restores_it_only_to_the_same_workspace()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var capture = new QuickCaptureViewModel(controller);
            await capture.LoadAsync();
            capture.Text = "Synthetic draft retained before sign-out";
            Assert.True(await capture.KeepDraftAsync());
            await controller.SignOutAsync();

            await controller.SignInAsync("http://127.0.0.1:4199", "a@example.test", "correct-password");
            var other = new QuickCaptureViewModel(controller);
            await other.LoadAsync();
            Assert.Empty(other.Text);
            await controller.SignOutAsync();

            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var original = new QuickCaptureViewModel(controller);
            await original.LoadAsync();
            Assert.Equal(capture.Text, original.Text);
            Assert.Equal(0, api.CreateCalls);
            Assert.Equal(0, api.UploadCalls);
        }
    }

    [Fact]
    public async Task An_unreadable_attachment_leaves_one_durable_note_and_retryable_upload()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var capture = new QuickCaptureViewModel(controller);
            await capture.LoadAsync();
            capture.Text = "Synthetic note with a temporarily unavailable file";
            var input = Path.Combine(directory.Path, "sample.txt");
            await File.WriteAllTextAsync(input, "Synthetic attachment");
            await capture.AttachAsync(input, "sample.txt", "text/plain");
            var staged = Assert.Single(capture.Attachments).Asset;
            File.Delete(staged.LocalPath);
            await capture.SaveCommand.ExecuteAsync();
            await capture.SaveCommand.ExecuteAsync();

            Assert.False(capture.CanEdit);
            var operations = (await controller.LoadOutboxAsync()).Operations;
            Assert.Single(operations.Where(op => op.Kind == OutboxKind.NoteCreate));
            var upload = Assert.Single(operations.Where(op => op.Kind == OutboxKind.AssetUpload));
            Assert.Equal(OutboxState.FailedRetryable, upload.State);
            Assert.Equal(0, api.UploadCalls);
            Assert.Equal(0, api.CreateCalls);
        }
    }

    [Fact]
    public async Task A_retired_capture_cannot_save_after_signout()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var capture = new QuickCaptureViewModel(controller);
            await capture.LoadAsync();
            capture.Text = "Synthetic note from the previous workspace";
            await controller.SignOutAsync();
            await capture.SaveCommand.ExecuteAsync();

            Assert.False(capture.CanEdit);
            Assert.Empty(capture.Text);
            Assert.False(await capture.KeepDraftAsync());
            Assert.Equal(0, api.CreateCalls);
        }
    }

    [Fact]
    public async Task Keeping_a_draft_never_uploads_and_only_selected_files_join_the_saved_note()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var capture = new QuickCaptureViewModel(controller);
            Assert.False(await capture.KeepDraftAsync());
            await capture.LoadAsync();
            capture.Text = "A synthetic draft\n含有原件";
            var input = Path.Combine(directory.Path, "sample.txt");
            await File.WriteAllTextAsync(input, "Synthetic attachment");
            await capture.AttachAsync(input, "sample.txt", "text/plain");
            var asset = Assert.Single(capture.Attachments).Asset;
            await File.WriteAllTextAsync(input, "Remove this file before saving");
            await capture.AttachAsync(input, "removed.txt", "text/plain");

            Assert.True(await capture.KeepDraftAsync());
            Assert.Empty((await controller.LoadOutboxAsync()).Operations);
            Assert.Equal(0, api.UploadCalls);
            Assert.Equal(0, api.CreateCalls);

            var reopened = new QuickCaptureViewModel(controller);
            await reopened.LoadAsync();
            Assert.Equal(capture.Text, reopened.Text);
            Assert.Equal(2, reopened.Attachments.Count);
            Assert.Equal(asset, reopened.Attachments[0].Asset);
            reopened.Attachments.RemoveAt(1);
            api.Reachable = false;
            await reopened.SaveCommand.ExecuteAsync();
            Assert.False(reopened.CanEdit);
            Assert.False(await reopened.KeepDraftAsync());
            await reopened.SaveCommand.ExecuteAsync();

            var operations = (await controller.LoadOutboxAsync()).Operations;
            var upload = Assert.Single(operations.Where(op => op.Kind == OutboxKind.AssetUpload));
            Assert.Contains(asset.LocalId, upload.PayloadJson);
            var create = Assert.Single(operations.Where(op => op.Kind == OutboxKind.NoteCreate));
            Assert.Equal(upload.Id, Assert.Single(create.DependsOn));

            var next = new QuickCaptureViewModel(controller);
            await next.LoadAsync();
            Assert.Empty(next.Text);
            Assert.Empty(next.Attachments);
        }
    }

    [Fact]
    public async Task Rejected_save_keeps_the_draft_editable_and_attachments_local()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var capture = new QuickCaptureViewModel(controller);
            await capture.LoadAsync();
            var input = Path.Combine(directory.Path, "sample.txt");
            await File.WriteAllTextAsync(input, "Synthetic attachment");
            await capture.AttachAsync(input, "sample.txt", "text/plain");
            await capture.SaveCommand.ExecuteAsync();

            Assert.True(capture.CanEdit);
            Assert.Single(capture.Attachments);
            Assert.Empty((await controller.LoadOutboxAsync()).Operations);
            Assert.Equal(0, api.UploadCalls);
            Assert.True(await capture.KeepDraftAsync());
            var reopened = new QuickCaptureViewModel(controller);
            await reopened.LoadAsync();
            Assert.Single(reopened.Attachments);
        }
    }
}
