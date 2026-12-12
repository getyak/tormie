using System.Collections.ObjectModel;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

public sealed class SpaceItem : ObservableObject
{
    public required string Id { get; init; }
    public required string PanelId { get; init; }
    public required string Title { get; init; }
    public required string Text { get; init; }
    public required string Status { get; init; }
    public required string UpdatedText { get; init; }
    public required long Revision { get; init; }

    private bool _canEditStatus = true;
    public bool CanEditStatus
    {
        get => _canEditStatus;
        set => SetProperty(ref _canEditStatus, value);
    }

    private string? _pendingStatus;
    public string PendingStatus
    {
        get => _pendingStatus ?? Status;
        set
        {
            if (value is "open" or "working" or "verify" or "done")
                SetProperty(ref _pendingStatus, value);
        }
    }
}

public sealed class SpaceDraft : ObservableObject
{
    private string _title = string.Empty;
    private string _text = string.Empty;
    public int Version { get; private set; }

    public string Title
    {
        get => _title;
        set { if (SetProperty(ref _title, value)) Version++; }
    }

    public string Text
    {
        get => _text;
        set { if (SetProperty(ref _text, value)) Version++; }
    }
}

public sealed class SpacesViewModel : ObservableObject
{
    private readonly IWorkspaceController _controller;
    private readonly Dictionary<string, SpaceDraft> _drafts = new();
    private readonly string? _origin;
    private readonly string? _userId;
    private PanelSummary? _selectedPanel;
    private string _statusText = string.Empty;
    private int _panelGeneration;
    private int _loadGeneration;

    public SpacesViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        var state = controller.State;
        _origin = state.Origin;
        _userId = state.User?.Id;
        CreateItemCommand = new AsyncRelayCommand(CreateItemAsync);
    }

    public ObservableCollection<PanelSummary> Panels { get; } = new();
    public ObservableCollection<SpaceItem> Items { get; } = new();
    public AsyncRelayCommand CreateItemCommand { get; }

    public string StatusText
    {
        get => _statusText;
        private set => SetProperty(ref _statusText, value);
    }

    public SpaceDraft? Draft { get; private set; }
    public bool HasPanel => SelectedPanel is not null;

    public PanelSummary? SelectedPanel
    {
        get => _selectedPanel;
        set
        {
            if (!SetProperty(ref _selectedPanel, value)) return;
            Items.Clear();
            StatusText = string.Empty;
            Draft = null;
            if (value is not null)
            {
                if (!_drafts.TryGetValue(value.Id, out var draft))
                    _drafts[value.Id] = draft = new SpaceDraft();
                Draft = draft;
            }
            OnPropertyChanged(nameof(Draft));
            OnPropertyChanged(nameof(HasPanel));
            _ = LoadItemsAsync();
        }
    }

    private bool CurrentWorkspace()
    {
        var state = _controller.State;
        return state.SignedIn && _origin is not null && state.Origin == _origin &&
            _userId is not null && state.User?.Id == _userId;
    }

    public async Task LoadAsync()
    {
        var generation = ++_panelGeneration;
        if (!CurrentWorkspace() || !_controller.State.Capabilities.Has("spaces_panel"))
        {
            StatusText = "Spaces are unavailable in this workspace.";
            return;
        }

        try
        {
            var snapshot = await _controller.LoadPanelsAsync();
            if (generation != _panelGeneration || !CurrentWorkspace()) return;
            var selected = snapshot.Panels.FirstOrDefault(panel => panel.Id == SelectedPanel?.Id)
                ?? snapshot.Panels.FirstOrDefault();
            Panels.Clear();
            foreach (var panel in snapshot.Panels) Panels.Add(panel);
            if (selected == SelectedPanel)
            {
                OnPropertyChanged(nameof(SelectedPanel));
                await LoadItemsAsync();
            }
            else SelectedPanel = selected;
        }
        catch (Exception ex)
        {
            if (generation == _panelGeneration && CurrentWorkspace()) StatusText = ex.Message;
        }
    }

    private async Task LoadItemsAsync()
    {
        var generation = ++_loadGeneration;
        var panel = SelectedPanel;
        if (panel is null || !CurrentWorkspace()) return;

        try
        {
            var detail = await _controller.LoadPanelAsync(panel.Id);
            if (generation != _loadGeneration || !CurrentWorkspace() || detail.Panel.Id != panel.Id) return;
            var existing = Items.ToDictionary(item => item.Id);
            Items.Clear();
            foreach (var item in detail.Items)
            {
                // A refresh for another row must not reset a pending selection.
                if (existing.TryGetValue(item.Id, out var previous) && previous.Revision == item.Revision && previous.Status == item.Status)
                {
                    Items.Add(previous);
                    continue;
                }
                Items.Add(new SpaceItem
                {
                    Id = item.Id,
                    PanelId = panel.Id,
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
            if (generation == _loadGeneration && CurrentWorkspace()) StatusText = ex.Message;
        }
    }

    private async Task CreateItemAsync()
    {
        var panel = SelectedPanel;
        var draft = Draft;
        if (panel is null || draft is null || !CurrentWorkspace()) return;
        var version = draft.Version;
        try
        {
            var result = await _controller.CreatePanelItemAsync(panel.Id, draft.Title, draft.Text);
            if (!CurrentWorkspace() || result.Panel.Id != panel.Id) return;
            if (draft.Version == version)
            {
                draft.Title = string.Empty;
                draft.Text = string.Empty;
            }
            if (SelectedPanel?.Id != panel.Id) return;
            StatusText = "The item was added to " + panel.Title + ".";
            await LoadItemsAsync();
        }
        catch (Exception ex)
        {
            if (CurrentWorkspace() && SelectedPanel?.Id == panel.Id) StatusText = ex.Message;
        }
    }

    public async Task UpdateStatusAsync(SpaceItem item)
    {
        if (!item.CanEditStatus || !CurrentWorkspace() || item.PanelId != SelectedPanel?.Id || !Items.Contains(item)) return;
        var status = item.PendingStatus;
        if (status == item.Status) return;
        item.CanEditStatus = false;
        try
        {
            var result = await _controller.UpdatePanelItemStatusAsync(item.PanelId, item.Id, status, item.Revision);
            if (!CurrentWorkspace() || SelectedPanel?.Id != item.PanelId || result.Panel.Id != item.PanelId) return;
            StatusText = "The item status is now " + status + ".";
            await LoadItemsAsync();
        }
        catch (Exception ex)
        {
            if (CurrentWorkspace() && SelectedPanel?.Id == item.PanelId) StatusText = ex.Message;
        }
        finally
        {
            item.CanEditStatus = true;
        }
    }
}
