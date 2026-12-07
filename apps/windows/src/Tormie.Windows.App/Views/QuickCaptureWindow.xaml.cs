using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Windows.Storage.Pickers;
using WinRT.Interop;

namespace Tormie.Windows.App.Views;

public sealed partial class QuickCaptureWindow : Window
{
    private readonly QuickCaptureViewModel _viewModel;
    private readonly IWorkspaceController _controller;

    public QuickCaptureWindow(IWorkspaceController controller)
    {
        InitializeComponent();
        WindowSizer.SetSizeInDips(this, 520, 470);

        _controller = controller;
        _viewModel = new QuickCaptureViewModel(controller);
        _viewModel.Saved += (_, _) => Close();
        RootGrid.DataContext = _viewModel;

        RootGrid.Loaded += async (_, _) =>
        {
            await _viewModel.LoadAsync();
            Editor.Focus(FocusState.Programmatic);
        };

        Closed += async (_, _) => await _viewModel.SaveDraftAsync();

        var escape = new KeyboardAccelerator { Key = global::Windows.System.VirtualKey.Escape };
        escape.Invoked += (_, _) => Close();
        RootGrid.KeyboardAccelerators.Add(escape);
    }

    private void OnTextChanged(object sender, TextChangedEventArgs e) => _viewModel.Text = Editor.Text;

    private async void OnSaveClick(object sender, RoutedEventArgs e) => await _viewModel.SaveCommand.ExecuteAsync();

    private async void OnCancelClick(object sender, RoutedEventArgs e)
    {
        await _viewModel.SaveDraftAsync();
        Close();
    }

    private async void OnAttachClick(object sender, RoutedEventArgs e)
    {
        var picker = new FileOpenPicker();
        picker.FileTypeFilter.Add("*");
        InitializeWithWindow.Initialize(picker, WindowNative.GetWindowHandle(this));

        var file = await picker.PickSingleFileAsync();
        if (file is null)
        {
            return;
        }

        try
        {
            var staged = await _controller.StageAssetAsync(file.Path, file.Name, file.ContentType);
            _viewModel.AddAttachment(staged);
        }
        catch (Exception ex)
        {
            _viewModel.StatusText = ex.Message;
        }
    }

    private void OnVoiceClick(object sender, RoutedEventArgs e)
    {
        if (!_viewModel.VoiceAvailable)
        {
            _viewModel.StatusText = _viewModel.VoiceReason;
            return;
        }

        _viewModel.StatusText = "Voice capture is an explicit action and is not started from this window yet.";
    }
}
