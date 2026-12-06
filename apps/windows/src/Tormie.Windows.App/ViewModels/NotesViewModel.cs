using System.Collections.ObjectModel;
using Microsoft.UI.Dispatching;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

/// <summary>One attachment row shown in the note detail pane.</summary>
public sealed record AttachmentItem(string Id, string FileName, string MimeType, long SizeBytes, string? LocalPath)
{
    public string SizeText => SizeBytes >= 1024 * 1024
        ? (SizeBytes / (1024.0 * 1024.0)).ToString("0.0") + " MB"
        : Math.Max(1, SizeBytes / 1024) + " KB";

    public bool CanExport => !string.IsNullOrEmpty(LocalPath);
}

/// <summary>One note row in the notes list.</summary>
public sealed class NoteListItem
{
    public required string RecordId { get; init; }

    public required string Preview { get; init; }

    public required string DateText { get; init; }

    public required string MetaText { get; init; }

    public required int Version { get; init; }

    public required NoteRecord Record { get; init; }
}

public sealed class NotesViewModel : ObservableObject
{
    private readonly IWorkspaceController _controller;
    private readonly DispatcherQueue _dispatcher;

    private readonly List<NoteRecord> _loaded = new();
    private string? _cursor;
    private bool _hasMore;
    private NoteRecord? _selected;
    private NoteListItem? _selectedItem;
    private string _editorText = string.Empty;
    private string _tagsText = string.Empty;
    private SaveStage _saveStage = SaveStage.Editing;
    private string _saveStateText = "Editing";
    private string _searchText = string.Empty;
    private bool _newestFirst = true;
    private bool _historyVisible;
    private string _statusText = string.Empty;
    private string _undoText = string.Empty;
    private bool _undoVisible;
    private string _conflictText = string.Empty;
    private bool _conflictVisible;
    private bool _isComposing;
    private bool _isBusy;
    private string? _snapshotText;
    private int? _snapshotVersion;
    private DateTimeOffset? _deletedAt;
    private string? _selectedRecordId;
    private CancellationTokenSource? _undoTimer;
    private int _requestGeneration;
    private bool _mounted;
    private bool _filteredSinceSnapshot;
    private List<NoteRecord>? _unfilteredFeed;
    private string? _unfilteredCursor;
    private bool _unfilteredHasMore;
    private bool _unfilteredNewestFirst;

    public NotesViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        _dispatcher = DispatcherQueue.GetForCurrentThread();

        SearchCommand = new AsyncRelayCommand(SearchAsync);
        ToggleSortCommand = new AsyncRelayCommand(ToggleSortAsync);
        LoadMoreCommand = new AsyncRelayCommand(LoadMoreAsync);
        NewNoteCommand = new AsyncRelayCommand(NewNoteAsync);
        SaveCommand = new AsyncRelayCommand(SaveAsync);
        DeleteCommand = new AsyncRelayCommand(DeleteAsync);
        UndoDeleteCommand = new AsyncRelayCommand(UndoDeleteAsync);
        KeepMineCommand = new AsyncRelayCommand(KeepMineAsync);
        ExportCommand = new AsyncRelayCommand(ExportAsync);
        ReferenceCommand = new AsyncRelayCommand(StageReferenceAsync);
        ToggleHistoryCommand = new AsyncRelayCommand(ToggleHistoryAsync);
        LoadMoreVersionsCommand = new AsyncRelayCommand(LoadMoreVersionsAsync);
        OpenVersionCommand = new AsyncRelayCommand(OpenVersionAsync);
        RestoreVersionCommand = new AsyncRelayCommand(RestoreVersionAsync);
        RemoveAttachmentCommand = new AsyncRelayCommand(RemoveAttachmentAsync);
        LoadRelatedCommand = new AsyncRelayCommand(LoadRelatedAsync);
        DismissSnapshotCommand = new AsyncRelayCommand(DismissSnapshotAsync);

        _controller.StateChanged += OnStateChanged;
    }

    public ObservableCollection<NoteListItem> Notes { get; } = new();

    public ObservableCollection<AttachmentItem> Attachments { get; } = new();

    public ObservableCollection<RelatedNote> RelatedNotes { get; } = new();

    public ObservableCollection<int> Versions { get; } = new();

    public AsyncRelayCommand SearchCommand { get; }

    public AsyncRelayCommand ToggleSortCommand { get; }

    public AsyncRelayCommand LoadMoreCommand { get; }

    public AsyncRelayCommand NewNoteCommand { get; }

    public AsyncRelayCommand SaveCommand { get; }

    public AsyncRelayCommand DeleteCommand { get; }

    public AsyncRelayCommand UndoDeleteCommand { get; }

    public AsyncRelayCommand KeepMineCommand { get; }

    public AsyncRelayCommand ExportCommand { get; }

    public AsyncRelayCommand ReferenceCommand { get; }

    public AsyncRelayCommand ToggleHistoryCommand { get; }

    public AsyncRelayCommand LoadMoreVersionsCommand { get; }

    public AsyncRelayCommand OpenVersionCommand { get; }

    public AsyncRelayCommand RestoreVersionCommand { get; }

    public AsyncRelayCommand RemoveAttachmentCommand { get; }

    public AsyncRelayCommand LoadRelatedCommand { get; }

    public AsyncRelayCommand DismissSnapshotCommand { get; }

    /// <summary>Raised when the note pane asks the shell to show Chat.</summary>
    public event EventHandler? RequestNavigateToChat;

    public string SearchText
    {
        get => _searchText;
        set
        {
            if (SetProperty(ref _searchText, value))
            {
                OnPropertyChanged(nameof(SortText));
            }
        }
    }

    public string SortText => _newestFirst ? "Newest first" : "Oldest first";

    public bool NewestFirst
    {
        get => _newestFirst;
        private set => SetProperty(ref _newestFirst, value);
    }

    public bool HasMore
    {
        get => _hasMore;
        private set => SetProperty(ref _hasMore, value);
    }

    public string StatusText
    {
        get => _statusText;
        set => SetProperty(ref _statusText, value);
    }

    public string UndoText
    {
        get => _undoText;
        private set => SetProperty(ref _undoText, value);
    }

    public bool UndoVisible
    {
        get => _undoVisible;
        set => SetProperty(ref _undoVisible, value);
    }

    public string ConflictText
    {
        get => _conflictText;
        private set => SetProperty(ref _conflictText, value);
    }

    public bool ConflictVisible
    {
        get => _conflictVisible;
        set => SetProperty(ref _conflictVisible, value);
    }

    public bool IsBusy
    {
        get => _isBusy;
        private set => SetProperty(ref _isBusy, value);
    }

    public bool IsComposing
    {
        get => _isComposing;
        private set => SetProperty(ref _isComposing, value);
    }

    public NoteRecord? SelectedNote
    {
        get => _selected;
        set
        {
            if (!SetProperty(ref _selected, value))
            {
                return;
            }

            OnPropertyChanged(nameof(HasSelection));
            OnPropertyChanged(nameof(DetailTitle));

            var item = Notes.FirstOrDefault(n => n.RecordId == value?.Id);
            if (!ReferenceEquals(SelectedItem, item))
            {
                SelectedItem = item;
            }

            _ = OpenSelectedAsync();
        }
    }

    /// <summary>The row the user picked in the notes list.</summary>
    public NoteListItem? SelectedItem
    {
        get => _selectedItem;
        set
        {
            if (!SetProperty(ref _selectedItem, value))
            {
                return;
            }

            if (value is not null && !ReferenceEquals(SelectedNote, value.Record))
            {
                SelectedNote = value.Record;
            }
        }
    }

    public bool HasSelection => _selected is not null;

    public string DetailTitle => _selected is null
        ? "No note selected"
        : string.IsNullOrEmpty(_selected.Text) ? "Untitled note" : Preview(_selected.Text, 60);

    public string EditorText
    {
        get => _editorText;
        set => SetProperty(ref _editorText, value);
    }

    public string TagsText
    {
        get => _tagsText;
        private set => SetProperty(ref _tagsText, value);
    }

    public string SaveStateText
    {
        get => _saveStateText;
        private set => SetProperty(ref _saveStateText, value);
    }

    public SaveStage SaveStage
    {
        get => _saveStage;
        private set => SetProperty(ref _saveStage, value);
    }

    public bool HistoryVisible
    {
        get => _historyVisible;
        private set => SetProperty(ref _historyVisible, value);
    }

    public string? SnapshotText
    {
        get => _snapshotText;
        set
        {
            if (SetProperty(ref _snapshotText, value))
            {
                if (value is null)
                {
                    _snapshotVersion = null;
                }

                OnPropertyChanged(nameof(HasSnapshot));
                OnPropertyChanged(nameof(SnapshotTitle));
            }
        }
    }

    public bool HasSnapshot => SnapshotText is not null;

    public string SnapshotTitle => _snapshotVersion is null ? "Version" : "Version " + _snapshotVersion + " (read only)";

    public string TotalText => _loaded.Count + (_loaded.Count == 1 ? " note" : " notes") + (_hasMore ? " loaded so far" : string.Empty);

    private static NoteListItem ToItem(NoteRecord note)
    {
        var tags = note.Tags.Count > 0 ? string.Join(" ", note.Tags.Select(t => "#" + t)) : string.Empty;
        return new NoteListItem
        {
            RecordId = note.Id,
            Record = note,
            Preview = Preview(note.Text, 90),
            Version = note.Version,
            DateText = note.CapturedAt.ToLocalTime().ToString("yyyy-MM-dd HH:mm"),
            MetaText = string.Join("  ", new[] { "v" + note.Version, tags }.Where(s => !string.IsNullOrEmpty(s))),
        };
    }

    private static string Preview(string text, int length)
    {
        var flat = text.ReplaceLineEndings(" ").Trim();
        return flat.Length <= length ? flat : flat[..length] + "...";
    }

    /// <summary>
    /// Mounts the notes list. Pages that are already loaded are retained, so coming back to the
    /// list neither repeats a completed fetch nor throws away appended pages, the open note or
    /// the draft that has not been sent yet.
    /// </summary>
    public async Task LoadAsync()
    {
        if (_mounted)
        {
            return;
        }

        await ReloadAsync();
    }

    public async Task ReloadAsync()
    {
        var generation = ++_requestGeneration;
        IsBusy = true;
        try
        {
            var search = string.IsNullOrWhiteSpace(SearchText) ? null : SearchText.Trim();
            if (search is null && _filteredSinceSnapshot && _unfilteredFeed is not null && _unfilteredNewestFirst == _newestFirst)
            {
                // Clearing the search brings back the pages the reader had already loaded.
                _filteredSinceSnapshot = false;
                ApplyFeed(_unfilteredFeed, _unfilteredCursor, _unfilteredHasMore, "Showing the pages you had already loaded.");
                return;
            }

            var query = new NoteListQuery(25, null, search, _newestFirst ? "newest" : "oldest");
            var view = await _controller.LoadNotesAsync(query);
            if (generation != _requestGeneration)
            {
                // A newer scope owns the list now, so this late page stays retired.
                return;
            }

            ApplyFeed(
                view.Notes,
                view.NextCursor,
                !string.IsNullOrEmpty(view.NextCursor),
                view.FromCache
                    ? "Showing locally cached notes. The service could not be reached."
                    : view.Total + " notes on the service");

            if (search is null)
            {
                _unfilteredFeed = new List<NoteRecord>(_loaded);
                _unfilteredCursor = _cursor;
                _unfilteredHasMore = HasMore;
                _unfilteredNewestFirst = _newestFirst;
                _filteredSinceSnapshot = false;
            }
            else
            {
                _filteredSinceSnapshot = true;
            }
        }
        catch (Exception ex)
        {
            if (generation == _requestGeneration)
            {
                StatusText = ex.Message;
            }
        }
        finally
        {
            if (generation == _requestGeneration)
            {
                IsBusy = false;
            }
        }
    }

    private void ApplyFeed(IReadOnlyList<NoteRecord> notes, string? cursor, bool hasMore, string status)
    {
        _loaded.Clear();
        _loaded.AddRange(notes);
        _cursor = cursor;
        HasMore = hasMore;
        Notes.Clear();
        foreach (var note in notes)
        {
            Notes.Add(ToItem(note));
        }

        _mounted = true;
        StatusText = status;
        OnPropertyChanged(nameof(TotalText));

        // The open note keeps its place in the list. The highlight is restored without reopening
        // the note, so an unsent draft is never replaced by the version the service holds. It is
        // only restored while that note really is open: a row that looks selected while nothing is
        // open would swallow the next click, because selecting an already selected row changes
        // nothing and the note would never open.
        var restored = _selected is null || _selectedRecordId is null || !string.Equals(_selected.Id, _selectedRecordId, StringComparison.Ordinal)
            ? null
            : Notes.FirstOrDefault(n => n.RecordId == _selectedRecordId);
        if (!ReferenceEquals(_selectedItem, restored))
        {
            _selectedItem = restored;
            OnPropertyChanged(nameof(SelectedItem));
        }
    }

    private async Task SearchAsync()
    {
        await ReloadAsync();
    }

    private async Task ToggleSortAsync()
    {
        NewestFirst = !NewestFirst;
        OnPropertyChanged(nameof(SortText));
        await ReloadAsync();
    }

    private async Task LoadMoreAsync()
    {
        if (!HasMore)
        {
            return;
        }

        var generation = _requestGeneration;
        var cursor = _cursor;
        var search = string.IsNullOrWhiteSpace(SearchText) ? null : SearchText.Trim();
        IsBusy = true;
        try
        {
            var query = new NoteListQuery(25, cursor, search, _newestFirst ? "newest" : "oldest");
            var view = await _controller.LoadNotesAsync(query);
            if (generation != _requestGeneration || !string.Equals(cursor, _cursor, StringComparison.Ordinal))
            {
                // A newer scope or a newer continuation owns the feed, so this late page stays retired.
                return;
            }

            // The appended page extends the mounted pages: it never repeats a note the reader
            // already has, so the loaded set stays free of holes and duplicates.
            var seen = new HashSet<string>(_loaded.Select(n => n.Id), StringComparer.Ordinal);
            foreach (var note in view.Notes)
            {
                if (!seen.Add(note.Id))
                {
                    continue;
                }

                Notes.Add(ToItem(note));
                _loaded.Add(note);
            }

            _cursor = view.NextCursor;
            HasMore = !string.IsNullOrEmpty(view.NextCursor);
            StatusText = view.Total + " notes on the service";
            OnPropertyChanged(nameof(TotalText));

            if (search is null && _unfilteredFeed is not null && !_filteredSinceSnapshot)
            {
                _unfilteredFeed = new List<NoteRecord>(_loaded);
                _unfilteredCursor = _cursor;
                _unfilteredHasMore = HasMore;
            }
        }
        catch (Exception ex)
        {
            // The cursor is untouched, so the footer button is the retry for the page that failed.
            StatusText = "The next page could not be loaded, so the list is unchanged. Press Load more to retry. " + ex.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task NewNoteAsync()
    {
        var localId = "draft-" + Guid.NewGuid().ToString("N")[..8];
        await _controller.SaveDraftAsync(new Draft(localId, DraftKind.Note, string.Empty, Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
        StatusText = "New note ready. Type in the editor and press Ctrl+S to save.";
        SetSaveStage(SaveStage.Editing);
        EditorText = string.Empty;
        TagsText = string.Empty;
        _selectedRecordId = null;
        _selected = null;
        OnPropertyChanged(nameof(HasSelection));
        OnPropertyChanged(nameof(DetailTitle));
        Attachments.Clear();
        RelatedNotes.Clear();
        Versions.Clear();
        EditorRequested?.Invoke(this, EventArgs.Empty);
    }

    /// <summary>Raised when the editor should take focus for a new note.</summary>
    public event EventHandler? EditorRequested;

    private async Task OpenSelectedAsync()
    {
        var note = SelectedNote;
        if (note is null)
        {
            return;
        }

        await SaveDraftForOpenAsync();

        _selectedRecordId = note.Id;
        SnapshotText = null;
        EditorText = note.Text;
        TagsText = string.Join(", ", note.Tags);
        Attachments.Clear();
        foreach (var asset in note.Assets)
        {
            Attachments.Add(new AttachmentItem(asset.Id, asset.Filename, asset.MimeType, asset.SizeBytes, LocalPathFor(asset.Id)));
        }

        await RefreshStageAsync();
        await LoadVersionsAsync();
        await LoadRelatedAsync();
    }

    private string? LocalPathFor(string assetId)
    {
        foreach (var staged in _stagedAssets)
        {
            if (staged.UploadedAssetId == assetId || staged.LocalId == assetId)
            {
                return staged.LocalPath;
            }
        }

        return null;
    }

    private readonly List<StagedAsset> _stagedAssets = new();

    private async Task RefreshStageAsync()
    {
        if (_selectedRecordId is null)
        {
            SetSaveStage(SaveStage.Editing);
            return;
        }

        try
        {
            var detail = await _controller.OpenNoteAsync(_selectedRecordId);
            SetSaveStage(detail.Stage);
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private void SetSaveStage(SaveStage stage)
    {
        SaveStage = stage;
        SaveStateText = stage switch
        {
            SaveStage.Editing => "Editing",
            SaveStage.SavedLocally => "Saved locally",
            SaveStage.PendingSync => "Pending sync",
            SaveStage.Acknowledged => "Acknowledged",
            SaveStage.Failed => "Failed",
            _ => "Editing",
        };
    }

    public void NotifyCompositionStarted()
    {
        IsComposing = true;
        StatusText = "Composition in progress. Saving is paused until the composition ends.";
    }

    public void NotifyCompositionEnded()
    {
        IsComposing = false;
        StatusText = "Composition finished. Nothing was saved; press Ctrl+S to save the note.";
        SetSaveStage(SaveStage.Editing);
    }

    public void NotifyEditorChanged()
    {
        if (IsComposing)
        {
            return;
        }

        if (SaveStage != SaveStage.Editing)
        {
            SetSaveStage(SaveStage.Editing);
        }
    }

    private async Task SaveDraftForOpenAsync()
    {
        if (_selectedRecordId is null)
        {
            return;
        }

        var draft = new Draft(
            "note:" + _selectedRecordId,
            DraftKind.Note,
            EditorText,
            _stagedAssets.ToArray(),
            _selectedRecordId,
            _selected?.Version,
            DateTimeOffset.UtcNow,
            Array.Empty<MessageSource>());

        try
        {
            await _controller.SaveDraftAsync(draft);
        }
        catch (Exception)
        {
            // Draft persistence is best effort.
        }
    }

    public async Task SaveDraftAsync()
    {
        if (_selectedRecordId is null)
        {
            return;
        }

        await SaveDraftForOpenAsync();
    }

    private async Task SaveAsync()
    {
        if (IsComposing)
        {
            StatusText = "An input method composition may still be running, so the note was not saved. Press Ctrl+S again to save the composed text.";
            IsComposing = false;
            return;
        }

        if (_selectedRecordId is null)
        {
            await CommitNewNoteAsync();
            return;
        }

        var note = SelectedNote;
        if (note is null)
        {
            return;
        }

        IsBusy = true;
        try
        {
            var result = await _controller.UpdateNoteAsync(note.Id, EditorText, note.Version, _stagedAssets.Count > 0 ? _stagedAssets.ToArray() : null, null);
            _stagedAssets.Clear();
            SetSaveStage(result.Stage);
            StatusText = SaveMessage(result);
            if (IsVersionConflict(result))
            {
                // The author's text stays exactly where it is. Reloading the list would replace the
                // open note with the other version and quietly drop what this person wrote.
                ConflictText = "This note changed elsewhere. Your text is kept here and is not on the service yet.";
                ConflictVisible = true;
                await RefreshStageAsync();
                return;
            }
            await ReloadAsync();
            await RefreshStageAsync();
        }
        catch (Exception ex)
        {
            SetSaveStage(SaveStage.Failed);
            StatusText = ex.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task CommitNewNoteAsync()
    {
        IsBusy = true;
        try
        {
            var contextKey = "note:new:" + Guid.NewGuid().ToString("N")[..8];
            var draft = new Draft(contextKey, DraftKind.Note, EditorText, _stagedAssets.ToArray(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
            var result = await _controller.CommitNoteAsync(draft);
            _stagedAssets.Clear();
            SetSaveStage(result.Stage);
            StatusText = SaveMessage(result);
            _selectedRecordId = result.RecordId;
            await ReloadAsync();
            await RefreshStageAsync();
        }
        catch (Exception ex)
        {
            SetSaveStage(SaveStage.Failed);
            StatusText = ex.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private static string SaveMessage(CommitResult result) => result.Stage switch
    {
        SaveStage.Acknowledged => "Saved. The service acknowledged this version.",
        SaveStage.Failed => "The service rejected this change, so it exists on this device only." +
                            (string.IsNullOrWhiteSpace(result.Operation?.LastError) ? string.Empty : " " + result.Operation!.LastError),
        _ => "Saved locally. The service has not acknowledged it yet."
    };

    private static bool IsVersionConflict(CommitResult result) =>
        result.Stage == SaveStage.Failed &&
        result.Operation?.LastError is { Length: > 0 } error &&
        error.StartsWith("version_conflict", StringComparison.Ordinal);

    /// <summary>Publishes the author's text on top of the version the service holds now.</summary>
    private async Task KeepMineAsync()
    {
        var note = SelectedNote;
        if (note is null)
        {
            return;
        }

        IsBusy = true;
        try
        {
            var result = await _controller.RebaseNoteAsync(note.Id, EditorText);
            SetSaveStage(result.Stage);
            StatusText = SaveMessage(result);
            ConflictVisible = IsVersionConflict(result);
            await ReloadAsync();
            await RefreshStageAsync();
        }
        catch (Exception ex)
        {
            SetSaveStage(SaveStage.Failed);
            StatusText = ex.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task DeleteAsync()
    {
        var note = SelectedNote;
        if (note is null)
        {
            return;
        }

        IsBusy = true;
        try
        {
            var receipt = await _controller.DeleteNoteAsync(note.Id, note.Version);
            _deletedAt = receipt.CanRestore ? receipt.DeletedAt : null;
            var message = receipt.CanRestore
                ? "Deleted. Recover from Trash within 7 days."
                : "Deleted. This note was never synced, so there is nothing in Trash to restore.";
            UndoText = message;
            UndoVisible = receipt.CanRestore;
            StatusText = message;
            if (receipt.CanRestore) StartUndoTimer();
            await ReloadAsync();
            SelectedNote = null;
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private void StartUndoTimer()
    {
        _undoTimer?.Cancel();
        _undoTimer = new CancellationTokenSource();
        var token = _undoTimer.Token;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(6), token);
                _dispatcher.TryEnqueue(() => UndoVisible = false);
            }
            catch (TaskCanceledException)
            {
                // The timer was replaced by a newer deletion.
            }
        });
    }

    private async Task UndoDeleteAsync()
    {
        var noteId = _selectedRecordId;
        if (noteId is null || _deletedAt is null)
        {
            return;
        }

        IsBusy = true;
        try
        {
            await _controller.RestoreNoteAsync(noteId, _deletedAt.Value);
            UndoVisible = false;
            StatusText = "The note was restored.";
            await ReloadAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task ExportAsync()
    {
        var note = SelectedNote;
        if (note is null)
        {
            return;
        }

        var path = ExportRequested?.Invoke(note);
        if (string.IsNullOrEmpty(path))
        {
            return;
        }

        try
        {
            var written = await _controller.ExportNoteAsync(note.Id, path);
            StatusText = "Exported to " + written;
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    /// <summary>Raised when the user should choose a destination file for the note export.</summary>
    public Func<NoteRecord, string?>? ExportRequested;

    private Task StageReferenceAsync()
    {
        var note = SelectedNote;
        if (note is null)
        {
            return Task.CompletedTask;
        }

        // A reference names the exact version the reader is looking at. When a version
        // snapshot is open, that snapshot is cited rather than the current version.
        var version = _snapshotVersion ?? note.Version;

        // The service requires the quote to be an exact substring of the cited
        // version's saved text, so the excerpt is taken verbatim from that text and
        // never from unsaved editor content. Without a provable excerpt the quote is
        // omitted and the service quotes the cited version itself.
        var quote = _snapshotVersion is not null
            ? SourceQuote.Excerpt(SnapshotText)
            : string.Equals(EditorText, note.Text, StringComparison.Ordinal)
                ? SourceQuote.Excerpt(note.Text)
                : null;
        _controller.StageReference(new MessageSource(note.Id, version, quote, "original_text"));
        StatusText = "Reference staged for Chat at version " + version + ". Nothing was sent.";
        RequestNavigateToChat?.Invoke(this, EventArgs.Empty);
        return Task.CompletedTask;
    }

    private async Task ToggleHistoryAsync()
    {
        HistoryVisible = !HistoryVisible;
        if (HistoryVisible)
        {
            await LoadVersionsAsync();
        }
    }

    private int? _versionCursor;

    private async Task LoadVersionsAsync()
    {
        if (_selectedRecordId is null)
        {
            return;
        }

        try
        {
            var page = await _controller.LoadVersionsAsync(_selectedRecordId, _versionCursor);
            Versions.Clear();
            foreach (var version in page.Versions)
            {
                Versions.Add(version);
            }

            _versionCursor = page.NextBeforeVersion;
            OnPropertyChanged(nameof(HasMoreVersions));
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    public bool HasMoreVersions => _versionCursor is not null;

    private async Task LoadMoreVersionsAsync()
    {
        await LoadVersionsAsync();
    }

    private async Task OpenVersionAsync()
    {
        if (_selectedRecordId is null || SelectedVersion is null)
        {
            return;
        }

        try
        {
            var snapshot = await _controller.OpenVersionAsync(_selectedRecordId, SelectedVersion.Value);
            SnapshotText = snapshot.Record.Text;
            _snapshotVersion = snapshot.Version;
            OnPropertyChanged(nameof(SnapshotTitle));
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    /// <summary>Set by the page when a version row is chosen.</summary>
    public int? SelectedVersion { get; set; }

    /// <summary>Raised when a restore needs an explicit review decision.</summary>
    public Func<int, string, Task<bool>>? RestoreReviewRequested;

    private async Task RestoreVersionAsync()
    {
        if (_selectedRecordId is null || SelectedVersion is null)
        {
            return;
        }

        var note = SelectedNote;
        if (note is null)
        {
            return;
        }

        var review = RestoreReviewRequested;
        if (review is not null)
        {
            var approved = await review(SelectedVersion.Value, SnapshotText ?? string.Empty);
            if (!approved)
            {
                StatusText = "Restore was not applied.";
                return;
            }
        }

        try
        {
            var updated = await _controller.RestoreVersionTextAsync(_selectedRecordId, SelectedVersion.Value, note.Version);
            EditorText = updated.Text;
            SnapshotText = null;
            SetSaveStage(SaveStage.Editing);
            StatusText = "The text of version " + SelectedVersion.Value + " was restored as version " + updated.Version + ". Save to keep it.";
            await ReloadAsync();
            await LoadVersionsAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task RemoveAttachmentAsync()
    {
        var note = SelectedNote;
        var attachment = SelectedAttachment;
        if (note is null || attachment is null)
        {
            return;
        }

        try
        {
            await _controller.UpdateNoteAsync(note.Id, EditorText, note.Version, null, new[] { attachment.Id });
            StatusText = "Removed " + attachment.FileName + ". Save to keep the change.";
            SetSaveStage(SaveStage.SavedLocally);
            await ReloadAsync();
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    /// <summary>Set by the page when an attachment row is chosen.</summary>
    public AttachmentItem? SelectedAttachment { get; set; }

    /// <summary>Raised when the user should pick a file to attach.</summary>
    public Func<Task<StagedAsset?>>? AttachFileRequested;

    private async Task LoadRelatedAsync()
    {
        if (_selectedRecordId is null)
        {
            return;
        }

        try
        {
            var related = await _controller.LoadRelatedAsync(_selectedRecordId, SelectedNote?.Version ?? 1, "original_text");
            RelatedNotes.Clear();
            foreach (var item in related)
            {
                RelatedNotes.Add(item);
            }
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task DismissSnapshotAsync()
    {
        SnapshotText = null;
        await Task.CompletedTask;
    }

    /// <summary>Stages an asset that the page picked with the Windows file picker.</summary>
    public Task AddAttachmentAsync(StagedAsset staged)
    {
        _stagedAssets.Add(staged);
        Attachments.Add(new AttachmentItem(staged.LocalId, staged.FileName, staged.MimeType, staged.SizeBytes, staged.LocalPath));
        StatusText = staged.FileName + " is attached to this note. Save to keep it.";
        return Task.CompletedTask;
    }

    private void OnStateChanged(object? sender, WorkspaceState state) => _dispatcher.TryEnqueue(async () => await RefreshStageAsync());
}
