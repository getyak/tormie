using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Views;

public sealed partial class SignInWindow : Window
{
    public InterfaceCopy Copy { get; } = new();
    private readonly SignInViewModel _viewModel;

    public SignInWindow(IWorkspaceController controller)
    {
        InitializeComponent();
        WindowSizer.SetSizeInDips(this, 470, 640);

        _viewModel = new SignInViewModel(controller, new LocalSettings());
        _viewModel.Succeeded += (_, outcome) => Completed?.Invoke(this, outcome);
        RootGrid.DataContext = _viewModel;

        OriginBox.Text = _viewModel.Origin;
        EmailBox.Text = _viewModel.Email;
    }

    public event EventHandler<AuthOutcome>? Completed;

    private void OnOriginChanged(object sender, TextChangedEventArgs e) => _viewModel.Origin = OriginBox.Text;

    private void OnEmailChanged(object sender, TextChangedEventArgs e) => _viewModel.Email = EmailBox.Text;

    private void OnPasswordChanged(object sender, Microsoft.UI.Xaml.RoutedEventArgs e) => _viewModel.Password = PasswordBox.Password;
}
