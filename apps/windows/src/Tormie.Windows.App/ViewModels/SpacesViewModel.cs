using System.Collections.ObjectModel;
using Microsoft.UI.Dispatching;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

public sealed class SpaceItem
{
    public required string Id { get; init; }

    public required string Title { get; init; }

    public required string Text { get; init; }

    public required string Status { get; init; }

    public required string UpdatedText { get; init; }

    public required long Revision { get; init; }
}

public sealed class SpacesViewModel : ObservableObject
{
    private readonly IWorkspaceController _controller;
    private readonly DispatcherQueue _dispatcher;

    private PanelSummary? _selectedPanel;
    private string _statusText = string.Empty;
    private string _newItemTitle = string.Empty;
    private string _newItemText = string.Empty;

    public SpacesViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        _dispatcher = DispatcherQueue.GetForCurrentThread();

        CreateItemCommand = new AsyncRelayCommand(CreateItemAsync);
        UpdateStatusCommand = new AsyncRelayCommand(UpdateStatusAsync);

        controller.StateChanged += OnStateChanged;
    }

    public ObservableCollection<PanelSummary> Panels { get; } = new();

    public ObservableCollection<SpaceItem> Items { get; } = new();

    public AsyncRelayCommand CreateItemCommand { get; }

    public AsyncRelayCommand UpdateStatusCommand { get; }

    public string StatusText
    {
        get => _statusText;
        private set => SetProperty(ref _statusText, value);
    }

    public string NewItemTitle
    {
        get => _newItemTitle;
        set => SetProperty(ref _newItemTitle, value);
    }

    public string NewItemText
    {
        get => _newItemText;
        set => SetProperty(ref _newItemText, value);
    }

    public PanelSummary? SelectedPanel
    {
        get => _selectedPanel;
        set
        {
            if (!SetProperty(ref _selectedPanel, value))
            {
                return;
            }

            _ = LoadItemsAsync();
        }
    }

    public bool IsAvailable => _controller.State.Capabilities.Has("spaces_panel");

    public async Task LoadAsync()
    {
        if (!IsAvailable)
        {
            StatusText = "This service does not advertise the spaces_panel capability, so no private space can be shown.";
            return;
        }

        try
        {
            var snapshot = await _controller.LoadPanelsAsync();
            Panels.Clear();
            foreach (var panel in snapshot.Panels)
            {
                Panels.Add(panel);
            }

            if (SelectedPanel is null && Panels.Count > 0)
            {
                SelectedPanel = Panels[0];
            }
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task LoadItemsAsync()
    {
        var panel = SelectedPanel;
        if (panel is null)
        {
            Items.Clear();
            return;
        }

        try
        {
            var detail = await _controller.LoadPanelAsync(panel.Id);
            Items.Clear();
            foreach (var item in detail.Items)
            {
                Items.Add(new SpaceItem
                {
                    Id = item.Id,
                    Title = item.Title,
                    Text = item.Text,
                    Status = item.Status,
                    UpdatedText = item.UpdatedAt.ToLocalTime().ToString("yyyy-MM-dd HH:mm"),
                    Revision = item.Revision,
                });
            }
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task CreateItemAsync()
    {
        var panel = SelectedPanel;
        if (panel is null)
        {
            StatusText = "Choose a space first.";
            return;
        }

        try
        {
            await _controller.CreatePanelItemAsync(panel.Id, NewItemTitle, NewItemText);
            StatusText = "The item was added to " + panel.Title + ".";
            NewItemTitle = string.Empty;
            NewItemText = string.Empty;
            await LoadItemsAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task UpdateStatusAsync()
    {
        var panel = SelectedPanel;
        if (panel is null || SelectedItem is null)
        {
            StatusText = "Choose an item first.";
            return;
        }

        try
        {
            await _controller.UpdatePanelItemStatusAsync(panel.Id, SelectedItem.Id, SelectedStatus, SelectedItem.Revision);
            StatusText = "The item status is now " + SelectedStatus + ".";
            await LoadItemsAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    /// <summary>Set by the page when a space item is chosen.</summary>
    public SpaceItem? SelectedItem { get; set; }

    /// <summary>
    /// The status the page asks the service to store. It starts at the state the status list
    /// shows, so saving without touching the list stores what the person can see.
    /// </summary>
    public string SelectedStatus { get; set; } = "open";

    private void OnStateChanged(object? sender, WorkspaceState state) => _dispatcher.TryEnqueue(() => OnPropertyChanged(nameof(IsAvailable)));
}
