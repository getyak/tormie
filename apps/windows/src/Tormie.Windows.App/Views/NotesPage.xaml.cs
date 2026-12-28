using System.ComponentModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media.Imaging;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage.Pickers;
using WinRT.Interop;

namespace Tormie.Windows.App.Views;

public sealed partial class NotesPage : Page, IWorkspacePage
{
    private readonly NotesViewModel _viewModel;
    private readonly IWorkspaceController _controller;
    private readonly IntPtr _ownerHandle;
    private bool _ready;
    private bool _recording;
    private bool _syncingEditor;
    private bool _narrow;
    private bool _showingDetail;

    public NotesPage(IWorkspaceController controller, IntPtr ownerHandle)
    {
        InitializeComponent();

        _controller = controller;
        _ownerHandle = ownerHandle;
        _viewModel = new NotesViewModel(controller);
        RootGrid.DataContext = _viewModel;
        _viewModel.PropertyChanged += OnViewModelPropertyChanged;

        _viewModel.RequestNavigateToChat += (_, _) => RequestNavigateToChat?.Invoke(this, EventArgs.Empty);
        _viewModel.EditorRequested += (_, _) =>
        {
            _showingDetail = true;
            ApplyLayout();
            DispatcherQueue.TryEnqueue(() => Editor.Focus(FocusState.Programmatic));
        };
        _viewModel.SaveCommand.CanExecuteChanged += (_, _) => UpdateEditorAvailability();
        _viewModel.KeepMineCommand.CanExecuteChanged += (_, _) => UpdateEditorAvailability();
        _viewModel.RestoreVersionCommand.CanExecuteChanged += (_, _) => UpdateEditorAvailability();
        _viewModel.DeleteCommand.CanExecuteChanged += (_, _) => UpdateEditorAvailability();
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
        _showingDetail = false;
        ApplyLayout();
        DispatcherQueue.TryEnqueue(() =>
        {
            SearchBox.Focus(FocusState.Programmatic);
            SearchBox.SelectAll();
        });
    }

    public void CreateNew()
    {
        _viewModel.NewNoteCommand.Execute(null);
    }

    public Task OpenFromPlacesAsync(string recordId) => _viewModel.OpenFromPlacesAsync(recordId);

    public void Save()
    {
        _viewModel.SaveCommand.Execute(null);
    }

    public void Dismiss()
    {
        if (_viewModel.IsComposing)
        {
            return;
        }

        if (SnapshotBorder.Visibility == Visibility.Visible)
        {
            SnapshotBorder.Visibility = Visibility.Collapsed;
            _viewModel.SnapshotText = null;
        }
        else if (_narrow && _showingDetail)
        {
            ShowList();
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
            case nameof(NotesViewModel.EditorReady):
                UpdateEditorAvailability();
                break;
            case nameof(NotesViewModel.HasSnapshot):
                SnapshotBorder.Visibility = _viewModel.HasSnapshot ? Visibility.Visible : Visibility.Collapsed;
                break;
            case nameof(NotesViewModel.HasSelection):
                ApplyLayout();
                break;
        }
    }

    private void UpdateEditorAvailability() => Editor.IsReadOnly = !_viewModel.CanChangeNote;

    private void OnRootSizeChanged(object sender, SizeChangedEventArgs e)
    {
        _narrow = e.NewSize.Width < 800;
        ApplyLayout();
    }

    private void ApplyLayout()
    {
        ListPane.Visibility = _narrow && _showingDetail ? Visibility.Collapsed : Visibility.Visible;
        DetailPane.Visibility = _narrow && !_showingDetail ? Visibility.Collapsed : Visibility.Visible;
        ListColumn.Width = _narrow
            ? new GridLength(_showingDetail ? 0 : 1, GridUnitType.Star)
            : new GridLength(316);
        DetailColumn.Width = new GridLength(_narrow && !_showingDetail ? 0 : 1, GridUnitType.Star);
        BackButton.Visibility = _narrow && _showingDetail ? Visibility.Visible : Visibility.Collapsed;
    }

    private void ShowList()
    {
        _showingDetail = false;
        NotesList.SelectedItem = null;
        ApplyLayout();
        NotesList.Focus(FocusState.Programmatic);
    }

    private void OnBackClick(object sender, RoutedEventArgs e) => ShowList();

    private void OnNoteItemClick(object sender, ItemClickEventArgs e)
    {
        if (_narrow && e.ClickedItem is NoteListItem row && row.RecordId == _viewModel.SelectedNote?.Id)
        {
            _showingDetail = true;
            ApplyLayout();
        }
    }

    private void OnNewNoteClick(object sender, RoutedEventArgs e) => CreateNew();

    private void OnQuickCaptureClick(object sender, RoutedEventArgs e) => RequestQuickCapture?.Invoke(this, EventArgs.Empty);

    private void OnSaveClick(object sender, RoutedEventArgs e) => Save();

    private void OnHistoryClick(object sender, RoutedEventArgs e) => _viewModel.ToggleHistoryCommand.Execute(null);

    private async void OnManagePlacesClick(object sender, RoutedEventArgs e)
    {
        if (_viewModel.SelectedNote is not { } note || !_viewModel.CanChangeNote) return;
        if (_viewModel.SaveStage == SaveStage.PendingSync)
        {
            _viewModel.StatusText = "Wait for this note to sync before managing its places.";
            return;
        }

        var editor = new NotePlacesDialog(_controller, note.Id, XamlRoot);
        if (await editor.ShowEditorAsync()) _viewModel.StatusText = "Places updated.";
    }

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

    private async void OnVoiceClick(object sender, RoutedEventArgs e)
    {
        if (_recording || !_viewModel.CanChangeNote || _viewModel.IsComposing) return;
        if (_viewModel.SelectedNote != null || _viewModel.EditorText.Length != 0 || _viewModel.Attachments.Count != 0)
        {
            _viewModel.StatusText = "Start a new note to record voice.";
            return;
        }
        var generation = _viewModel.EditorGeneration;
        _recording = true;
        try
        {
            var asset = await VoiceCaptureDialog.RecordAsync(RootGrid, _controller);
            if (asset == null || generation != _viewModel.EditorGeneration || !_viewModel.CanChangeNote) return;
            await _viewModel.AddAttachmentAsync(asset);
            _viewModel.EditorText = asset.Voice?.FinalText ?? "";
            _viewModel.NotifyEditorChanged();
            await _viewModel.SaveDraftAsync();
            Editor.Focus(FocusState.Programmatic);
        }
        catch (Exception) { _viewModel.StatusText = "Check microphone access and live text permission, or try Audio only."; }
        finally { _recording = false; }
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

    private void OnEditorCompositionStarted(TextBox sender, TextCompositionStartedEventArgs args) =>
        _viewModel.NotifyCompositionStarted();

    private void OnEditorCompositionEnded(TextBox sender, TextCompositionEndedEventArgs args) =>
        _viewModel.NotifyCompositionEnded();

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

        var picker = new FileSavePicker();
        picker.FileTypeChoices.Add(attachment.FileName, new[] { Path.GetExtension(attachment.FileName).TrimStart('.') is { Length: > 0 } ext ? "*." + ext : "*" });
        picker.SuggestedFileName = attachment.FileName;
        InitializeWithWindow.Initialize(picker, _ownerHandle);

        var file = await picker.PickSaveFileAsync();
        if (file is null)
        {
            return;
        }

        try
        {
            using var source = await OpenAttachmentAsync(attachment);
            using var target = await file.OpenStreamForWriteAsync();
            target.SetLength(0);
            await source.CopyToAsync(target);
            _viewModel.StatusText = "Exported " + attachment.FileName + " to " + file.Path;
        }
        catch (Exception ex)
        {
            _viewModel.StatusText = ex.Message;
        }
    }

    private Task<Stream> OpenAttachmentAsync(AttachmentItem attachment) => attachment.LocalPath is { Length: > 0 } path
        ? Task.FromResult<Stream>(File.OpenRead(path))
        : _controller.DownloadOriginalAsync(attachment.Id);

    private async void OnAttachmentPreviewClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: AttachmentItem { CanPreview: true } attachment } button) return;
        var generation = _viewModel.EditorGeneration;
        button.IsEnabled = false;
        try
        {
            using var source = await OpenAttachmentAsync(attachment);
            using var buffer = new MemoryStream();
            var chunk = new byte[81920];
            int received;
            while ((received = await source.ReadAsync(chunk)) > 0)
            {
                if (buffer.Length + received > 32 * 1024 * 1024)
                {
                    _viewModel.StatusText = "This original is too large to preview. Use Export to save it.";
                    return;
                }
                await buffer.WriteAsync(chunk.AsMemory(0, received));
            }
            if (!IsLoaded || generation != _viewModel.EditorGeneration) return;

            buffer.Position = 0;
            using var stream = buffer.AsRandomAccessStream();
            var dialog = new ContentDialog { XamlRoot = XamlRoot, Title = attachment.FileName, CloseButtonText = "Close" };
            if (attachment.MimeType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
            {
                var image = new BitmapImage();
                await image.SetSourceAsync(stream);
                dialog.Content = new Image { Source = image, MaxHeight = 430 };
                if (IsLoaded && generation == _viewModel.EditorGeneration) await dialog.ShowAsync();
                return;
            }

            using var media = MediaSource.CreateFromStream(stream, attachment.MimeType);
            if (attachment.MimeType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase))
            {
                if (IsLoaded && generation == _viewModel.EditorGeneration) await VoicePreview.ShowAsync(dialog, media);
                return;
            }

            using var player = new MediaPlayer();
            var element = new MediaPlayerElement { AreTransportControlsEnabled = true, Height = 280 };
            player.MediaFailed += (_, _) => DispatcherQueue.TryEnqueue(() =>
            {
                dialog.Content = new TextBlock { Text = "This original cannot be played here. Use Export to save it.", TextWrapping = TextWrapping.Wrap };
            });
            element.SetMediaPlayer(player);
            element.AutoPlay = false;
            element.Source = media;
            dialog.Content = element;
            if (IsLoaded && generation == _viewModel.EditorGeneration) await dialog.ShowAsync();
        }
        catch (Exception)
        {
            _viewModel.StatusText = "This attachment preview could not be opened. Use Export to save the original.";
        }
        finally
        {
            button.IsEnabled = true;
        }
    }

    private async void OnAttachClick(object sender, RoutedEventArgs e)
    {
        var generation = _viewModel.EditorGeneration;
        var picker = new FileOpenPicker();
        picker.FileTypeFilter.Add("*");
        InitializeWithWindow.Initialize(picker, _ownerHandle);

        var file = await picker.PickSingleFileAsync();
        if (file is null)
        {
            return;
        }

        try
        {
            var staged = await _controller.StageAssetAsync(file.Path, file.Name, file.ContentType);
            if (_viewModel.EditorGeneration == generation && _viewModel.CanChangeNote && IsLoaded)
            {
                await _viewModel.AddAttachmentAsync(staged);
            }
            else
            {
                _viewModel.StatusText = "The editor changed. Reopen the note to attach this file.";
            }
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
        InitializeWithWindow.Initialize(picker, _ownerHandle);

        var file = await picker.PickSaveFileAsync();
        if (file is null)
        {
            return;
        }

        await _viewModel.ExportAsync(note.Id, file.Path);
    }

    private async Task<bool> ReviewRestoreAsync(int version, string text)
    {
        var content = new StackPanel { Spacing = 10 };
        void Add(string value, bool heading = false)
        {
            var block = new TextBlock { Text = value, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = !heading };
            if (heading) block.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
            content.Children.Add(block);
        }
        Add("Only the written text will change. Attachments, recordings and earlier versions stay available.");
        Add("Current text", true);
        Add(_viewModel.EditorText.Length > 0 ? _viewModel.EditorText : "No written text");
        Add("Text from version " + version, true);
        Add(text.Length > 0 ? text : "No written text");
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Restore earlier text?",
            Content = new ScrollViewer { Content = content, MaxHeight = 360, HorizontalScrollMode = ScrollMode.Disabled },
            PrimaryButtonText = "Restore as new version",
            CloseButtonText = "Keep the current text",
            DefaultButton = ContentDialogButton.Close,
        };

        var result = await dialog.ShowAsync();
        return result == ContentDialogResult.Primary;
    }
}
