using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Views;

public sealed partial class ChatPage : Page, IWorkspacePage
{
    private readonly ChatViewModel _viewModel;
    private bool _narrow;
    private bool _showingThread;

    public ChatPage(IWorkspaceController controller)
    {
        InitializeComponent();

        _viewModel = new ChatViewModel(controller);
        RootGrid.DataContext = _viewModel;
        _viewModel.RequestOpenSource += (_, request) => RequestOpenSource?.Invoke(this, request);

        Loaded += async (_, _) => await _viewModel.LoadAsync();
    }

    /// <summary>Raised when a cited source should be opened at its exact version.</summary>
    public event EventHandler<SourceRequest>? RequestOpenSource;

    public void FocusSearch() => Composer.Focus(FocusState.Programmatic);

    public void CreateNew() => _viewModel.NewConversationCommand.Execute(null);

    public void Save()
    {
    }

    public void Dismiss()
    {
    }

    private void OnRootSizeChanged(object sender, SizeChangedEventArgs e)
    {
        _narrow = e.NewSize.Width < 900;
        ApplyLayout();
    }

    private void ApplyLayout()
    {
        if (_narrow)
        {
            ListColumn.Width = _showingThread ? new GridLength(0) : new GridLength(1, GridUnitType.Star);
            ThreadColumn.Width = _showingThread ? new GridLength(1, GridUnitType.Star) : new GridLength(0);
            BackButton.Visibility = _showingThread ? Visibility.Visible : Visibility.Collapsed;
        }
        else
        {
            ListColumn.Width = new GridLength(280);
            ThreadColumn.Width = new GridLength(1, GridUnitType.Star);
            BackButton.Visibility = Visibility.Collapsed;
        }
    }

    private void OnBackClick(object sender, RoutedEventArgs e)
    {
        _showingThread = false;
        ApplyLayout();
    }

    private void OnConversationSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ConversationList.SelectedItem is not Conversation conversation)
        {
            return;
        }

        _viewModel.SelectedConversation = conversation;
        _showingThread = true;
        ApplyLayout();
    }

    private void OnNewConversationClick(object sender, RoutedEventArgs e) => _viewModel.NewConversationCommand.Execute(null);

    private void OnSendClick(object sender, RoutedEventArgs e) => _viewModel.SendCommand.Execute(null);

    private void OnSendOnlyClick(object sender, RoutedEventArgs e) => _viewModel.SendOnlyCommand.Execute(null);

    private void OnCancelRunClick(object sender, RoutedEventArgs e) => _viewModel.CancelRunCommand.Execute(null);

    private void OnComposerTextChanged(object sender, TextChangedEventArgs e) => _viewModel.ComposerText = Composer.Text;

    private void OnRemoveReferenceClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is MessageSource reference)
        {
            _viewModel.SelectedReference = reference;
            _viewModel.RemoveReferenceCommand.Execute(null);
        }
    }

    private void OnOpenSourceClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is SourceItem source)
        {
            _viewModel.SelectedSource = source;
            _viewModel.OpenSourceCommand.Execute(null);
        }
    }
}
