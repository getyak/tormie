using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Xunit;

namespace Tormie.Windows.Tests;

public sealed class SpacesTests
{
    private static PanelSummary Panel(string id) => new(id, "Space " + id, "board", DateTimeOffset.UnixEpoch);

    private static PanelDetail Detail(string id) => new(Panel(id), new[]
    {
        new PanelItem("first", id, "First", "Synthetic", "working", 3, DateTimeOffset.UnixEpoch, Array.Empty<PanelItemSource>()),
        new PanelItem("second", id, "Second", "Synthetic", "done", 2, DateTimeOffset.UnixEpoch, Array.Empty<PanelItemSource>())
    });

    [Fact]
    public async Task Status_belongs_to_its_row_and_old_space_callbacks_are_ignored()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var late = new TaskCompletionSource<PanelDetail>();
            api.ReadPanel = id => id == "old" ? late.Task : Task.FromResult(Detail(id));
            var writes = new List<(string, string, string, long)>();
            api.SetPanelStatus = (panel, row, status, revision) =>
            {
                writes.Add((panel, row, status, revision));
                return Task.FromResult(Detail(panel));
            };

            var spaces = new SpacesViewModel(controller) { SelectedPanel = Panel("old") };
            spaces.SelectedPanel = Panel("A");
            late.SetResult(Detail("old"));
            Assert.Equal(2, spaces.Items.Count);
            var first = spaces.Items[0];
            var second = spaces.Items[1];
            Assert.Equal("working", first.PendingStatus);
            Assert.Equal("done", second.PendingStatus);
            first.PendingStatus = "verify";
            second.PendingStatus = "open";
            await spaces.UpdateStatusAsync(first);
            Assert.Equal(("A", "first", "verify", 3L), Assert.Single(writes));
            Assert.Equal("open", spaces.Items[1].PendingStatus);
            spaces.SelectedPanel = Panel("B");
            await spaces.UpdateStatusAsync(second);
            Assert.Single(writes);
        }
    }

    [Fact]
    public async Task Failed_creation_and_late_success_keep_new_edits_and_other_space_drafts()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var spaces = new SpacesViewModel(controller) { SelectedPanel = Panel("A") };
            var original = spaces.Draft!;
            original.Title = "First";
            original.Text = "Keep this text";
            api.CreatePanelItem = (_, _, _) => throw new IOException("Synthetic failure");
            await spaces.CreateItemCommand.ExecuteAsync();
            Assert.Equal("First", original.Title);
            Assert.Equal("Keep this text", original.Text);
            Assert.Contains("Synthetic failure", spaces.StatusText);

            var pending = new TaskCompletionSource<PanelDetail>();
            api.CreatePanelItem = (_, _, _) => pending.Task;
            var save = spaces.CreateItemCommand.ExecuteAsync();
            original.Text = "New draft";
            spaces.SelectedPanel = Panel("B");
            spaces.Draft!.Title = "Other space";
            pending.SetResult(Detail("A"));
            await save;
            Assert.Equal("Other space", spaces.Draft.Title);
            Assert.Empty(spaces.StatusText);
            spaces.SelectedPanel = Panel("A");
            Assert.Equal("New draft", spaces.Draft!.Text);
            api.CreatePanelItem = (id, _, _) => Task.FromResult(Detail(id));
            await spaces.CreateItemCommand.ExecuteAsync();
            Assert.Empty(spaces.Draft.Title);
            Assert.Empty(spaces.Draft.Text);
        }
    }
}
