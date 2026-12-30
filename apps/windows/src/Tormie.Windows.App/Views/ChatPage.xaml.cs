using Microsoft.UI.Input;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml;
using Windows.System;
using Windows.UI.Core;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Automation;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Workspace;

namespace Tormie.Windows.App.Views;

public sealed partial class ChatPage : Page, IWorkspacePage
{
    private readonly ChatViewModel _viewModel;
    private readonly IWorkspaceController _controller;
    private bool _openingSource;
    private bool _inCall;
    private bool _composing;
    private bool _narrow;
    private bool _showingThread;

    public ChatPage(IWorkspaceController controller)
    {
        InitializeComponent();

        _controller = controller;
        _viewModel = new ChatViewModel(controller);
        RootGrid.DataContext = _viewModel;
        _viewModel.PropertyChanged += (_, args) =>
        {
            if (args.PropertyName is nameof(ChatViewModel.CallEligible) or nameof(ChatViewModel.IsBusy)
                or nameof(ChatViewModel.CanCancelRun) or nameof(ChatViewModel.SelectedConversation))
                UpdateCallButton();
            if (args.PropertyName == nameof(ChatViewModel.SelectedConversation))
            {
                ConversationList.SelectedItem = _viewModel.SelectedConversation;
                _showingThread = _viewModel.SelectedConversation is not null;
                ApplyLayout();
            }
        };

        Loaded += async (_, _) =>
        {
            await _viewModel.LoadAsync();
            UpdateCallButton();
        };
    }

    public void AcceptStagedReferences() => _viewModel.AcceptStagedReferences();

    public void FocusSearch() => Composer.Focus(FocusState.Programmatic);

    public void CreateNew() => _viewModel.NewConversationCommand.Execute(null);

    public void Save()
    {
    }

    public void Dismiss()
    {
        if (_narrow && _showingThread && !_openingSource)
        {
            ShowConversationList();
        }
    }

    private void OnRootSizeChanged(object sender, SizeChangedEventArgs e)
    {
        _narrow = e.NewSize.Width < 800;
        ApplyLayout();
    }

    private void ApplyLayout()
    {
        ConversationPane.Visibility = _narrow && _showingThread ? Visibility.Collapsed : Visibility.Visible;
        ThreadPane.Visibility = _narrow && !_showingThread ? Visibility.Collapsed : Visibility.Visible;
        ThreadStatus.Visibility = _narrow && _showingThread ? Visibility.Visible : Visibility.Collapsed;
        if (_narrow)
        {
            ListColumn.Width = _showingThread ? new GridLength(0) : new GridLength(1, GridUnitType.Star);
            ThreadColumn.Width = _showingThread ? new GridLength(1, GridUnitType.Star) : new GridLength(0);
            BackButton.Visibility = _showingThread ? Visibility.Visible : Visibility.Collapsed;
        }
        else
        {
            ListColumn.Width = new GridLength(264);
            ThreadColumn.Width = new GridLength(1, GridUnitType.Star);
            BackButton.Visibility = Visibility.Collapsed;
        }
    }

    private void UpdateCallButton()
    {
        CallButton.Visibility = _controller is ICallWorkspace && (_controller.State.Capabilities.Has("live_calls") || _controller.State.Capabilities.Has("live_seeduplex"))
            && _viewModel.SelectedConversation is not null && _viewModel.CallEligible
            ? Visibility.Visible : Visibility.Collapsed;
        CallButton.IsEnabled = !_inCall && !_viewModel.IsBusy && !_viewModel.CanCancelRun;
    }

    private async void OnCallClick(object sender, RoutedEventArgs e)
    {
        if (_controller is not ICallWorkspace calls || _viewModel.SelectedConversation is not { } chat
            || CallButton.Visibility != Visibility.Visible || !CallButton.IsEnabled) return;
        var owner = _controller.State;
        bool Current() => IsLoaded && _controller.State.SignedIn && owner.User?.Id == _controller.State.User?.Id
            && owner.Origin == _controller.State.Origin && _viewModel.SelectedConversation?.Id == chat.Id;
        _inCall = true;
        UpdateCallButton();
        try
        {
            if (await VoiceCallDialog.ShowAsync(this, calls, chat.Id, Current,
                _controller.State.Capabilities.Has("live_calls"), _controller.State.Capabilities.Has("live_seeduplex")) && Current())
                await _viewModel.LoadAsync();
        }
        catch { if (Current()) CallButton.Content = "Try calling again"; }
        finally { _inCall = false; UpdateCallButton(); }
    }

    private void OnBackClick(object sender, RoutedEventArgs e) => ShowConversationList();

    private void ShowConversationList()
    {
        _showingThread = false;
        ConversationList.SelectedItem = null;
        ApplyLayout();
        ConversationList.Focus(FocusState.Programmatic);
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

    private void OnCompositionStarted(TextBox sender, TextCompositionStartedEventArgs args) => _composing = true;

    private void OnCompositionEnded(TextBox sender, TextCompositionEndedEventArgs args) => _composing = false;

    private void OnComposerLostFocus(object sender, RoutedEventArgs e) => _composing = false;

    private void OnComposerKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Handled || _composing || e.Key != VirtualKey.Enter ||
            InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Shift).HasFlag(CoreVirtualKeyStates.Down))
        {
            return;
        }

        e.Handled = true;
        if (!e.KeyStatus.WasKeyDown && !string.IsNullOrWhiteSpace(Composer.Text) && _viewModel.SendCommand.CanExecute(null))
        {
            _viewModel.SendCommand.Execute(null);
        }
    }

    private void OnSendClick(object sender, RoutedEventArgs e) => _viewModel.SendCommand.Execute(null);

    private void OnSendOnlyClick(object sender, RoutedEventArgs e) => _viewModel.SendOnlyCommand.Execute(null);

    private void OnCancelRunClick(object sender, RoutedEventArgs e) => _viewModel.CancelRunCommand.Execute(null);

    private void OnRemoveReferenceClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is ReferenceChip reference)
        {
            _viewModel.SelectedReference = reference;
            _viewModel.RemoveReferenceCommand.Execute(null);
        }
    }

    private async void OnOpenSourceClick(object sender, RoutedEventArgs e)
    {
        if (_openingSource || sender is not FrameworkElement { Tag: SourceItem source })
        {
            return;
        }

        _openingSource = true;
        using var request = new CancellationTokenSource();
        var root = XamlRoot;
        RoutedEventHandler cancel = (_, _) => request.Cancel();
        Unloaded += cancel;
        try
        {
            var snapshot = await _controller.OpenVersionAsync(source.RecordId, source.Version, request.Token);
            if (request.IsCancellationRequested || root is null)
            {
                return;
            }

            if (snapshot.Record.Id != source.RecordId || snapshot.Version != source.Version)
            {
                throw new InvalidOperationException("The service returned a different note version.");
            }

            await ShowSourceDialogAsync(root, "Note version " + source.Version, snapshot.Record.Text);
        }
        catch (Exception) when (request.IsCancellationRequested)
        {
            // Leaving the conversation dismisses the pending reader.
        }
        catch (Exception)
        {
            if (root is not null)
            {
                await ShowSourceDialogAsync(root, "Source unavailable", "This saved version could not be opened. Try again when the service is reachable.");
            }
        }
        finally
        {
            Unloaded -= cancel;
            _openingSource = false;
            if (sender is Control { IsLoaded: true } control)
            {
                control.Focus(FocusState.Programmatic);
            }
        }
    }

    private static async Task ShowSourceDialogAsync(XamlRoot root, string title, string text)
    {
        var original = new TextBlock
        {
            Text = text,
            IsTextSelectionEnabled = true,
            Style = (Style)Application.Current.Resources["TormieBodyText"],
        };
        AutomationProperties.SetAutomationId(original, "Tormie.Chat.SourceOriginal");
        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = title,
            Content = new ScrollViewer { MaxHeight = 420, Content = original },
            CloseButtonText = "Back to chat",
            DefaultButton = ContentDialogButton.Close,
        };
        await dialog.ShowAsync();
    }
}
