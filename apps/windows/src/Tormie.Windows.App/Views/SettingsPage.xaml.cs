using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Views;

public sealed partial class SettingsPage : Page, IWorkspacePage
{
    private readonly SettingsViewModel _viewModel;

    public SettingsPage(IWorkspaceController controller, Func<Task> signOut)
    {
        InitializeComponent();

        _viewModel = new SettingsViewModel(controller, signOut);
        RootGrid.DataContext = _viewModel;
        _viewModel.SignedOut += (_, _) => SignedOut?.Invoke(this, EventArgs.Empty);

        Loaded += async (_, _) => await _viewModel.LoadAsync();
    }

    /// <summary>Raised when the account signed out of this workspace.</summary>
    public event EventHandler? SignedOut;

    public void FocusSearch()
    {
    }

    public void CreateNew()
    {
    }

    public void Save()
    {
    }

    public void Dismiss()
    {
    }

    private void OnDeviceSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (DeviceList.SelectedItem is DeviceItem device)
        {
            _viewModel.SelectedDevice = device;
        }
    }

    private void OnOutboxSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (OutboxList.SelectedItem is OutboxItem operation)
        {
            _viewModel.SelectedOperation = operation;
        }
    }

    private void OnRevokeDeviceClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is DeviceItem device)
        {
            _viewModel.SelectedDevice = device;
            _viewModel.RevokeDeviceCommand.Execute(null);
        }
    }

    private void OnRetryClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is OutboxItem operation)
        {
            _viewModel.SelectedOperation = operation;
            _viewModel.RetryOperationCommand.Execute(null);
        }
    }

    private void OnDiscardClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is OutboxItem operation)
        {
            _viewModel.SelectedOperation = operation;
            _viewModel.DiscardOperationCommand.Execute(null);
        }
    }

    private void OnSignOutOtherDevicesClick(object sender, RoutedEventArgs e) => _viewModel.SignOutOtherDevicesCommand.Execute(null);

    private void OnSyncNowClick(object sender, RoutedEventArgs e) => _viewModel.SyncNowCommand.Execute(null);

    private void OnSignOutClick(object sender, RoutedEventArgs e) => _viewModel.SignOutCommand.Execute(null);
}
