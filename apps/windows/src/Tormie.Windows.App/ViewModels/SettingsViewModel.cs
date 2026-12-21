using System.Collections.ObjectModel;
using Microsoft.UI.Dispatching;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

public sealed class DeviceItem
{
    public required string Id { get; init; }

    public required string Client { get; init; }

    public required string Platform { get; init; }

    public required string Status { get; init; }

    public required string LastSeenText { get; init; }

    public required bool IsCurrent { get; init; }

    public required string SignInMethod { get; init; }
}

public sealed class OutboxItem
{
    public required string Id { get; init; }

    public required string Kind { get; init; }

    public required string StateText { get; init; }

    public required string AttemptsText { get; init; }

    public required string DetailText { get; init; }

    public required bool CanRetry { get; init; }

    public required bool CanDiscard { get; init; }
}

public sealed class SettingsViewModel : ObservableObject
{
    private readonly IWorkspaceController _controller;
    private readonly Func<Task> _signOut;
    private readonly DispatcherQueue _dispatcher;

    private string _accountEmail = "Not signed in";
    private string _accountId = string.Empty;
    private string _origin = string.Empty;
    private string _capabilitiesText = "The service did not advertise any capability.";
    private string _statusText = string.Empty;
    private string _outboxSummary = string.Empty;

    public SettingsViewModel(IWorkspaceController controller, Func<Task> signOut)
    {
        _controller = controller;
        _signOut = signOut;
        _dispatcher = DispatcherQueue.GetForCurrentThread();

        RevokeDeviceCommand = new AsyncRelayCommand(RevokeDeviceAsync);
        SignOutOtherDevicesCommand = new AsyncRelayCommand(SignOutOtherDevicesAsync);
        RetryOperationCommand = new AsyncRelayCommand(RetryOperationAsync);
        DiscardOperationCommand = new AsyncRelayCommand(DiscardOperationAsync);
        SyncNowCommand = new AsyncRelayCommand(SyncNowAsync);
        SignOutCommand = new AsyncRelayCommand(SignOutAsync);

        controller.StateChanged += OnStateChanged;
        Apply(controller.State);
    }

    public ObservableCollection<DeviceItem> Devices { get; } = new();

    public ObservableCollection<OutboxItem> Outbox { get; } = new();

    public AsyncRelayCommand RevokeDeviceCommand { get; }

    public AsyncRelayCommand SignOutOtherDevicesCommand { get; }

    public AsyncRelayCommand RetryOperationCommand { get; }

    public AsyncRelayCommand DiscardOperationCommand { get; }

    public AsyncRelayCommand SyncNowCommand { get; }

    public AsyncRelayCommand SignOutCommand { get; }

    /// <summary>Raised when the account signed out.</summary>
    public event EventHandler? SignedOut;

    public string AccountEmail
    {
        get => _accountEmail;
        private set => SetProperty(ref _accountEmail, value);
    }

    public string AccountId
    {
        get => _accountId;
        private set => SetProperty(ref _accountId, value);
    }

    public string Origin
    {
        get => _origin;
        private set => SetProperty(ref _origin, value);
    }

    private Microsoft.UI.Xaml.Visibility _showWebAutomations = Microsoft.UI.Xaml.Visibility.Collapsed;

    public Microsoft.UI.Xaml.Visibility ShowWebAutomations
    {
        get => _showWebAutomations;
        private set => SetProperty(ref _showWebAutomations, value);
    }

    public string CapabilitiesText
    {
        get => _capabilitiesText;
        private set => SetProperty(ref _capabilitiesText, value);
    }

    public string StatusText
    {
        get => _statusText;
        private set => SetProperty(ref _statusText, value);
    }

    public string OutboxSummary
    {
        get => _outboxSummary;
        private set => SetProperty(ref _outboxSummary, value);
    }

    public async Task LoadAsync()
    {
        await LoadDevicesAsync();
        await LoadOutboxAsync();
    }

    private async Task LoadDevicesAsync()
    {
        try
        {
            var snapshot = await _controller.LoadDevicesAsync();
            Devices.Clear();
            foreach (var device in snapshot.Devices)
            {
                Devices.Add(new DeviceItem
                {
                    Id = device.Id,
                    Client = device.Client,
                    Platform = device.Platform ?? "Unknown platform",
                    Status = device.Current ? "This device" : device.Status,
                    LastSeenText = device.LastSeenAt is null ? "Never seen" : "Last seen " + device.LastSeenAt.Value.ToLocalTime().ToString("yyyy-MM-dd HH:mm"),
                    IsCurrent = device.Current,
                    SignInMethod = device.SignInMethod,
                });
            }
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task LoadOutboxAsync()
    {
        try
        {
            var view = await _controller.LoadOutboxAsync();
            Outbox.Clear();
            foreach (var operation in view.Operations)
            {
                Outbox.Add(new OutboxItem
                {
                    Id = operation.Id,
                    Kind = operation.Kind.ToString(),
                    StateText = operation.State switch
                    {
                        OutboxState.Pending => "Pending",
                        OutboxState.InFlight => "In flight",
                        OutboxState.Completed => "Completed",
                        OutboxState.FailedRetryable => "Failed, retryable",
                        OutboxState.FailedTerminal => "Failed, terminal",
                        _ => operation.State.ToString(),
                    },
                    AttemptsText = operation.Attempts == 0 ? "No attempt yet" : operation.Attempts + (operation.Attempts == 1 ? " attempt" : " attempts"),
                    DetailText = operation.LastError ?? "No error recorded",
                    CanRetry = operation.State == OutboxState.FailedRetryable,
                    CanDiscard = operation.State is OutboxState.FailedTerminal or OutboxState.FailedRetryable or OutboxState.Pending,
                });
            }

            OutboxSummary = view.Pending + " pending, " + view.FailedRetryable + " retryable failed, " + view.FailedTerminal + " terminal failed";
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task RevokeDeviceAsync()
    {
        if (SelectedDevice is null)
        {
            return;
        }

        try
        {
            await _controller.RevokeDeviceAsync(SelectedDevice.Id);
            StatusText = "The device session was revoked.";
            await LoadDevicesAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    /// <summary>Set by the page when a device row is chosen.</summary>
    public DeviceItem? SelectedDevice { get; set; }

    private async Task SignOutOtherDevicesAsync()
    {
        try
        {
            var count = await _controller.SignOutOtherDevicesAsync();
            StatusText = count + " other device sessions were signed out.";
            await LoadDevicesAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task RetryOperationAsync()
    {
        if (SelectedOperation is null)
        {
            return;
        }

        try
        {
            await _controller.RetryOperationAsync(SelectedOperation.Id);
            StatusText = "The operation is queued again.";
            await LoadOutboxAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task DiscardOperationAsync()
    {
        if (SelectedOperation is null)
        {
            return;
        }

        try
        {
            await _controller.DiscardOperationAsync(SelectedOperation.Id);
            StatusText = "The operation was discarded.";
            await LoadOutboxAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    /// <summary>Set by the page when an outbox row is chosen.</summary>
    public OutboxItem? SelectedOperation { get; set; }

    private async Task SyncNowAsync()
    {
        try
        {
            var outcome = await _controller.SyncNowAsync();
            StatusText = outcome.Applied
                ? "Sync applied " + outcome.ChangesApplied + " changes."
                : "Sync did not reach the service. " + (outcome.Error ?? string.Empty);
            await LoadOutboxAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task SignOutAsync()
    {
        try
        {
            await _signOut();
            SignedOut?.Invoke(this, EventArgs.Empty);
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private void OnStateChanged(object? sender, WorkspaceState state) => _dispatcher.TryEnqueue(() => Apply(state));

    private void Apply(WorkspaceState state)
    {
        AccountEmail = state.User?.Email ?? "Not signed in";
        AccountId = state.User?.Id ?? string.Empty;
        Origin = state.Origin ?? string.Empty;

        ShowWebAutomations = state.User != null &&
            string.Equals(Origin.TrimEnd('/'), "https://api.tormie.com", StringComparison.OrdinalIgnoreCase)
            ? Microsoft.UI.Xaml.Visibility.Visible : Microsoft.UI.Xaml.Visibility.Collapsed;

        var flags = state.Config?.Capabilities.Flags;
        if (flags is null || flags.Count == 0)
        {
            CapabilitiesText = "The service did not advertise any capability.";
        }
        else
        {
            CapabilitiesText = string.Join("  ", flags.OrderBy(f => f.Key, StringComparer.Ordinal).Select(f => f.Key + (f.Value ? " on" : " off")));
        }
    }
}
