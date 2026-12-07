using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

public sealed class MainViewModel : ObservableObject
{
    private readonly IWorkspaceController _controller;
    private readonly DispatcherQueue _dispatcher;

    private string _connectionText = "Offline";
    private string _pendingText = "No pending operations";
    private string _lastSyncText = "Not synced yet";
    private string _accountEmail = string.Empty;
    private string _origin = string.Empty;
    private bool _hasSpaces;
    private bool _hasMessageOnlyChat;
    private bool _isSyncing;

    public MainViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        _dispatcher = DispatcherQueue.GetForCurrentThread();
        SyncCommand = new AsyncRelayCommand(SyncAsync);
        controller.StateChanged += OnStateChanged;
        Apply(controller.State);
    }

    public AsyncRelayCommand SyncCommand { get; }

    public string ConnectionText
    {
        get => _connectionText;
        private set => SetProperty(ref _connectionText, value);
    }

    public string PendingText
    {
        get => _pendingText;
        private set => SetProperty(ref _pendingText, value);
    }

    public string LastSyncText
    {
        get => _lastSyncText;
        private set => SetProperty(ref _lastSyncText, value);
    }

    public string AccountEmail
    {
        get => _accountEmail;
        private set => SetProperty(ref _accountEmail, value);
    }

    public string Origin
    {
        get => _origin;
        private set => SetProperty(ref _origin, value);
    }

    public bool HasSpaces
    {
        get => _hasSpaces;
        private set => SetProperty(ref _hasSpaces, value);
    }

    public Visibility SpacesVisibility => HasSpaces ? Visibility.Visible : Visibility.Collapsed;
    public Visibility PlacesVisibility => _controller.State.Capabilities.Has("note_places") ? Visibility.Visible : Visibility.Collapsed;

    public bool HasMessageOnlyChat
    {
        get => _hasMessageOnlyChat;
        private set => SetProperty(ref _hasMessageOnlyChat, value);
    }

    public bool IsSyncing
    {
        get => _isSyncing;
        private set => SetProperty(ref _isSyncing, value);
    }

    private void OnStateChanged(object? sender, WorkspaceState state) => _dispatcher.TryEnqueue(() => Apply(state));

    private void Apply(WorkspaceState state)
    {
        ConnectionText = state.Connection switch
        {
            ConnectionState.Online => "Online",
            ConnectionState.Offline => "Offline",
            ConnectionState.Degraded => "Degraded",
            _ => "Connection unknown",
        };

        PendingText = state.PendingOperations == 0
            ? "No pending operations"
            : state.PendingOperations == 1
                ? "1 pending operation"
                : state.PendingOperations + " pending operations";

        LastSyncText = state.LastSyncAt is null
            ? "Not synced yet"
            : "Last sync " + state.LastSyncAt.Value.ToLocalTime().ToString("HH:mm");

        AccountEmail = state.User?.Email ?? "Not signed in";
        Origin = state.Origin ?? string.Empty;
        HasSpaces = state.Capabilities.Has("spaces_panel");
        OnPropertyChanged(nameof(SpacesVisibility));
        OnPropertyChanged(nameof(PlacesVisibility));
        HasMessageOnlyChat = state.Capabilities.Has("message_only_chat");
    }

    private async Task SyncAsync()
    {
        if (IsSyncing)
        {
            return;
        }

        IsSyncing = true;
        try
        {
            await _controller.SyncNowAsync();
        }
        catch (Exception)
        {
            // The controller reports the failure through WorkspaceState.LastError.
        }
        finally
        {
            IsSyncing = false;
        }
    }
}
