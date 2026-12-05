using System.ComponentModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Windows.Storage.Pickers;
using WinRT.Interop;

namespace Tormie.Windows.App.Views;

public sealed partial class NotesPage : Page, IWorkspacePage
{
    private readonly NotesViewModel _viewModel;
    private readonly IWorkspaceController _controller;
    private bool _ready;
    private bool _syncingEditor;
    private bool _narrow;
    private bool _showingDetail;

    public NotesPage(IWorkspaceController controller)
    {
        InitializeComponent();

        _controller = controller;
        _viewModel = new NotesViewModel(controller);
        RootGrid.DataContext = _viewModel;
        _viewModel.PropertyChanged += OnViewModelPropertyChanged;

        _viewModel.RequestNavigateToChat += (_, _) => RequestNavigateToChat?.Invoke(this, EventArgs.Empty);
        _viewModel.EditorRequested += (_, _) => Editor.Focus(FocusState.Programmatic);
        _viewModel.ExportRequested = PickExportPath;
        _viewModel.RestoreReviewRequested = ReviewRestoreAsync;

        SearchBox.Text = _viewModel.SearchText;
        SortToggle.IsOn = _viewModel.NewestFirst;
        _ready = true;

        Loaded += async (_, _) => await _viewModel.LoadAsync();
        Unloaded += async (_, _) => await _viewModel.SaveDraftAsync();
    }

    /// <summary>Raised when the page asks the shell to show Chat.</summary>
    public event EventHandler? RequestNavigateToChat;

    /// <summary>Raised when the page asks the shell to open the quick capture window.</summary>
    public event EventHandler? RequestQuickCapture;

    public void FocusSearch()
    {
        SearchBox.Focus(FocusState.Programmatic);
        SearchBox.SelectAll();
    }

    public void CreateNew()
    {
        _viewModel.NewNoteCommand.Execute(null);
        Editor.Focus(FocusState.Programmatic);
    }

    public void Save()
    {
        _viewModel.SaveCommand.Execute(null);
    }

    /// <summary>Opens a cited source at its exact version.</summary>
    public async Task OpenSourceAsync(string recordId, int version)
    {
        var item = _viewModel.Notes.FirstOrDefault(n => n.RecordId == recordId);
        if (item is null)
        {
            await _viewModel.ReloadAsync();
            item = _viewModel.Notes.FirstOrDefault(n => n.RecordId == recordId);
        }

        if (item is not null)
        {
            _viewModel.SelectedItem = item;
        }

        for (var attempt = 0; attempt < 40 && _viewModel.SelectedNote is null; attempt++)
        {
            await Task.Delay(50);
        }

        _viewModel.SelectedVersion = version;
        _viewModel.OpenVersionCommand.Execute(null);
    }

    public void Dismiss()
    {
        if (SnapshotBorder.Visibility == Visibility.Visible)
        {
            SnapshotBorder.Visibility = Visibility.Collapsed;
            _viewModel.SnapshotText = null;
        }
    }

    private void OnViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        switch (e.PropertyName)
        {
            case nameof(NotesViewModel.EditorText):
                if (!string.Equals(Editor.Text, _viewModel.EditorText, StringComparison.Ordinal))
                {
                    _syncingEditor = true;
                    Editor.Text = _viewModel.EditorText;
                    Editor.SelectionStart = Editor.Text.Length;
                    Editor.SelectionLength = 0;
                    _syncingEditor = false;
                }

                break;
            case nameof(NotesViewModel.SaveStage):
                UpdateSaveBadge();
                break;
            case nameof(NotesViewModel.HasSnapshot):
                SnapshotBorder.Visibility = _viewModel.HasSnapshot ? Visibility.Visible : Visibility.Collapsed;
                break;
            case nameof(NotesViewModel.HasSelection):
                ApplyLayout();
                break;
        }
    }

    private void UpdateSaveBadge()
    {
        var (background, foreground) = _viewModel.SaveStage switch
        {
            SaveStage.SavedLocally => ("TormieWarningSurfaceBrush", "TormieWarningBrush"),
            SaveStage.PendingSync => ("TormieWarningSurfaceBrush", "TormieWarningBrush"),
            SaveStage.Acknowledged => ("TormieActionSurfaceBrush", "TormieActionBrush"),
            SaveStage.Failed => ("TormieErrorSurfaceBrush", "TormieErrorBrush"),
            _ => ("TormieActionSurfaceBrush", "TormieMutedBrush"),
        };

        var resources = Application.Current.Resources;
        SaveStateBadge.Background = (Microsoft.UI.Xaml.Media.Brush)resources[background];
        SaveStateText.Foreground = (Microsoft.UI.Xaml.Media.Brush)resources[foreground];
    }

    private void OnRootSizeChanged(object sender, SizeChangedEventArgs e)
    {
        _narrow = e.NewSize.Width < 900;
        ApplyLayout();
    }

    private void ApplyLayout()
    {
        var showDetail = _viewModel.HasSelection;
        if (_narrow)
        {
            _showingDetail = showDetail;
            ListColumn.Width = _showingDetail ? new GridLength(0) : new GridLength(1, GridUnitType.Star);
            DetailColumn.Width = _showingDetail ? new GridLength(1, GridUnitType.Star) : new GridLength(0);
            BackButton.Visibility = _showingDetail ? Visibility.Visible : Visibility.Collapsed;
        }
        else
        {
            ListColumn.Width = new GridLength(360);
            DetailColumn.Width = new GridLength(1, GridUnitType.Star);
            BackButton.Visibility = Visibility.Collapsed;
        }
    }

    private void OnBackClick(object sender, RoutedEventArgs e)
    {
        _showingDetail = false;
        ApplyLayout();
        NotesList.Focus(FocusState.Programmatic);
    }

    private void OnNewNoteClick(object sender, RoutedEventArgs e) => CreateNew();

    private void OnQuickCaptureClick(object sender, RoutedEventArgs e) => RequestQuickCapture?.Invoke(this, EventArgs.Empty);

    private void OnSaveClick(object sender, RoutedEventArgs e) => Save();

    private void OnHistoryClick(object sender, RoutedEventArgs e) => _viewModel.ToggleHistoryCommand.Execute(null);

    private void OnDeleteClick(object sender, RoutedEventArgs e) => _viewModel.DeleteCommand.Execute(null);

    private void OnUndoClick(object sender, RoutedEventArgs e) => _viewModel.UndoDeleteCommand.Execute(null);

    private void OnKeepMineClick(object sender, RoutedEventArgs e) => _viewModel.KeepMineCommand.Execute(null);

    private void OnConflictCloseClick(InfoBar sender, object args) => _viewModel.ConflictVisible = false;

    private void OnUndoCloseClick(InfoBar sender, object args) => _viewModel.UndoVisible = false;

    private void OnReferenceClick(object sender, RoutedEventArgs e) => _viewModel.ReferenceCommand.Execute(null);

    private void OnLoadMoreClick(object sender, RoutedEventArgs e) => _viewModel.LoadMoreCommand.Execute(null);

    private void OnLoadMoreVersionsClick(object sender, RoutedEventArgs e) => _viewModel.LoadMoreVersionsCommand.Execute(null);

    private void OnSnapshotCloseClick(object sender, RoutedEventArgs e) => Dismiss();

    private void OnSearchKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key == global::Windows.System.VirtualKey.Enter)
        {
            _viewModel.SearchText = SearchBox.Text;
            _viewModel.SearchCommand.Execute(null);
        }
    }

    private void OnSortToggled(object sender, RoutedEventArgs e)
    {
        if (!_ready)
        {
            return;
        }

        _viewModel.ToggleSortCommand.Execute(null);
    }

    private void OnEditorTextChanged(object sender, TextChangedEventArgs e)
    {
        if (_syncingEditor)
        {
            return;
        }

        _viewModel.EditorText = Editor.Text;
        _viewModel.NotifyEditorChanged();
    }

    private void OnEditorLostFocus(object sender, RoutedEventArgs e)
    {
        if (_viewModel.IsComposing)
        {
            _viewModel.NotifyCompositionEnded();
        }
    }

    private void OnVersionSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (VersionList.SelectedItem is int version)
        {
            _viewModel.SelectedVersion = version;
        }
    }

    private void OnOpenVersionClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is int version)
        {
            _viewModel.SelectedVersion = version;
            _viewModel.OpenVersionCommand.Execute(null);
        }
    }

    private void OnRestoreVersionClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is int version)
        {
            _viewModel.SelectedVersion = version;
            _viewModel.RestoreVersionCommand.Execute(null);
        }
    }

    private void OnAttachmentRemoveClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is AttachmentItem attachment)
        {
            _viewModel.SelectedAttachment = attachment;
            _viewModel.RemoveAttachmentCommand.Execute(null);
        }
    }

    private async void OnAttachmentExportClick(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement element || element.Tag is not AttachmentItem attachment)
        {
            return;
        }

        if (!attachment.CanExport)
        {
            _viewModel.StatusText = "This attachment was saved on the service. Downloading its bytes needs the service download endpoint, which the workspace controller does not expose yet.";
            return;
        }

        var picker = new FileSavePicker();
        picker.FileTypeChoices.Add(attachment.FileName, new[] { Path.GetExtension(attachment.FileName).TrimStart('.') is { Length: > 0 } ext ? "*." + ext : "*" });
        picker.SuggestedFileName = attachment.FileName;
        InitializeWithWindow.Initialize(picker, WindowNative.GetWindowHandle(this));

        var file = await picker.PickSaveFileAsync();
        if (file is null)
        {
            return;
        }

        try
        {
            using var source = File.OpenRead(attachment.LocalPath!);
            using var target = await file.OpenStreamForWriteAsync();
            await source.CopyToAsync(target);
            _viewModel.StatusText = "Exported " + attachment.FileName + " to " + file.Path;
        }
        catch (Exception ex)
        {
            _viewModel.StatusText = ex.Message;
        }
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
            await _viewModel.AddAttachmentAsync(staged);
        }
        catch (Exception ex)
        {
            _viewModel.StatusText = ex.Message;
        }
    }

    private async void OnExportClick(object sender, RoutedEventArgs e)
    {
        var note = _viewModel.SelectedNote;
        if (note is null)
        {
            return;
        }

        var picker = new FileSavePicker();
        picker.FileTypeChoices.Add("Text", new[] { ".txt" });
        picker.SuggestedFileName = "tormie-note-" + note.Id + ".txt";
        InitializeWithWindow.Initialize(picker, WindowNative.GetWindowHandle(this));

        var file = await picker.PickSaveFileAsync();
        if (file is null)
        {
            return;
        }

        _viewModel.ExportRequested = _ => file.Path;
        _viewModel.ExportCommand.Execute(null);
    }

    private string? PickExportPath(NoteRecord note) => null;

    private async Task<bool> ReviewRestoreAsync(int version, string text)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Restore version " + version + " as a new version?",
            Content = "The exact text of version " + version + " is saved as a new version of this note. Earlier versions stay unchanged.",
            PrimaryButtonText = "Restore as new version",
            CloseButtonText = "Keep the current text",
            DefaultButton = ContentDialogButton.Close,
        };

        var result = await dialog.ShowAsync();
        return result == ContentDialogResult.Primary;
    }
}
