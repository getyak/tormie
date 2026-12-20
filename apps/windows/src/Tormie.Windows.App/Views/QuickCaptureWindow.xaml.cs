using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Windows.Storage.Pickers;
using Windows.System;
using WinRT.Interop;

namespace Tormie.Windows.App.Views;

public sealed partial class QuickCaptureWindow : Window
{
    private readonly QuickCaptureViewModel _viewModel;
    private readonly IWorkspaceController _controller;
    private bool _capturing;
    private bool _closed;
    private bool _editingStarted;

    public QuickCaptureWindow(IWorkspaceController controller)
    {
        InitializeComponent();
        WindowSizer.SetSizeInDips(this, 520, 470);

        _controller = controller;
        _viewModel = new QuickCaptureViewModel(controller);
        _viewModel.Saved += (_, _) => Finish();
        RootGrid.DataContext = _viewModel;

        RootGrid.Loaded += async (_, _) =>
        {
            await _viewModel.LoadAsync();
            if (_closed || !_viewModel.CanEdit) return;
            _editingStarted = true;
            Editor.Focus(FocusState.Programmatic);
            Editor.SelectionStart = Editor.Text.Length;
        };

        AppWindow.Closing += (_, args) =>
        {
            if (_closed || !_editingStarted || _viewModel.Retired || !controller.State.SignedIn) return;
            args.Cancel = true;
            if (_capturing) return;
            if (_viewModel.CanEdit) DispatcherQueue.TryEnqueue(async () => await KeepAndCloseAsync());
        };

        Closed += async (_, _) =>
        {
            _closed = true;
            // The workspace can also close this window programmatically.
            if (_viewModel.CanEdit) await _viewModel.KeepDraftAsync();
        };

        var escape = new KeyboardAccelerator { Key = VirtualKey.Escape };
        escape.Invoked += async (_, args) =>
        {
            args.Handled = true;
            await KeepAndCloseAsync();
        };
        RootGrid.KeyboardAccelerators.Add(escape);
    }

    private void Finish()
    {
        if (_closed) return;
        _closed = true;
        Close();
    }

    internal async Task KeepAndCloseAsync()
    {
        if (!_capturing && (!_editingStarted || _viewModel.Retired || await _viewModel.KeepDraftAsync())) Finish();
    }

    private async void OnCancelClick(object sender, RoutedEventArgs e) => await KeepAndCloseAsync();

    private async void OnVoiceClick(object sender, RoutedEventArgs e)
    {
        if (_capturing || !_viewModel.CanEdit) return;
        if (_viewModel.Text.Length != 0 || _viewModel.Attachments.Count != 0)
        {
            _viewModel.StatusText = "Save the current draft first to start a voice note.";
            return;
        }
        _capturing = true;
        try
        {
            var asset = await VoiceCaptureDialog.RecordAsync(RootGrid, _controller);
            if (_closed || asset is null || !_viewModel.CanEdit) return;
            _viewModel.Attachments.Add(new QuickCaptureAttachment(asset));
            _viewModel.Text = asset.Voice?.FinalText ?? "";
            if (!await _viewModel.KeepDraftAsync()) return;
            await _viewModel.LoadAsync();
            if (_closed || !_viewModel.CanEdit) return;
            _viewModel.StatusText = "Review the recording and edit the words before saving.";
            Editor.Focus(FocusState.Programmatic);
        }
        catch (Exception) { _viewModel.StatusText = "Check microphone access and live text permission, or try Audio only."; }
        finally { _capturing = false; }
    }

    private async void OnAttachClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var picker = new FileOpenPicker();
            picker.FileTypeFilter.Add("*");
            InitializeWithWindow.Initialize(picker, WindowNative.GetWindowHandle(this));

            var file = await picker.PickSingleFileAsync();
            if (file is null || _closed) return;
            await _viewModel.AttachAsync(file.Path, file.Name, file.ContentType);
        }
        catch (Exception ex)
        {
            _viewModel.StatusText = "File could not be opened. " + ex.Message;
        }
    }

    private void OnRemoveClick(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: QuickCaptureAttachment item } && _viewModel.CanEdit)
        {
            _viewModel.Attachments.Remove(item);
            _viewModel.StatusText = "File removed from this draft.";
        }
    }
}
