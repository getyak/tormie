using System.Collections.ObjectModel;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

/// <summary>One attachment row shown in the note detail pane.</summary>
public sealed record AttachmentItem(string Id, string FileName, string MimeType, long SizeBytes, string? LocalPath)
{
    public string SizeText => SizeBytes >= 1024 * 1024
        ? (SizeBytes / (1024.0 * 1024.0)).ToString("0.0") + " MB"
        : Math.Max(1, SizeBytes / 1024) + " KB";

    public bool CanPreview => SizeBytes <= 32 * 1024 * 1024 &&
        (MimeType.StartsWith("image/", StringComparison.OrdinalIgnoreCase) ||
         MimeType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) ||
         MimeType.StartsWith("video/", StringComparison.OrdinalIgnoreCase));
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
    private string? _deletedId;
    private string? _selectedRecordId;
    private CancellationTokenSource? _undoTimer;
    private int _requestGeneration;
    private bool _mounted;
    private bool _applyingFeed;
    private bool _refreshingStage;
    private bool _deliveryPending;
    private int _editorGeneration;
    private int? _baseVersion;
    private bool _hasDraft;
    private bool _editorOpening;

    public bool EditorReady => !_editorOpening;
    public int EditorGeneration => _editorGeneration;
    public bool CanChangeNote => EditorReady && !SaveCommand.IsRunning && !KeepMineCommand.IsRunning &&
        !DeleteCommand.IsRunning && !RestoreVersionCommand.IsRunning;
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
        NewNoteCommand = new AsyncRelayCommand(NewNoteAsync, () => CanChangeNote);
        SaveCommand = new AsyncRelayCommand(SaveAsync, () => CanChangeNote);
        DeleteCommand = new AsyncRelayCommand(DeleteAsync, () => CanChangeNote);
        UndoDeleteCommand = new AsyncRelayCommand(UndoDeleteAsync);
        KeepMineCommand = new AsyncRelayCommand(KeepMineAsync, () => CanChangeNote);
        ReferenceCommand = new AsyncRelayCommand(StageReferenceAsync);
        ToggleHistoryCommand = new AsyncRelayCommand(ToggleHistoryAsync);
        LoadMoreVersionsCommand = new AsyncRelayCommand(LoadMoreVersionsAsync);
        OpenVersionCommand = new AsyncRelayCommand(OpenVersionAsync);
        RestoreVersionCommand = new AsyncRelayCommand(RestoreVersionAsync, () => CanChangeNote);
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

    public NoteRecord? SelectedNote => _selected;

    public NoteListItem? SelectedItem
    {
        get => _selectedItem;
        set
        {
            if (_applyingFeed || ReferenceEquals(_selectedItem, value))
            {
                return;
            }

            if (value is not null && !CanChangeNote)
            {
                _dispatcher.TryEnqueue(() => OnPropertyChanged(nameof(SelectedItem)));
                return;
            }

            SetProperty(ref _selectedItem, value);
            if (value is not null)
            {
                if (value.RecordId != _selectedRecordId)
                {
                    _ = ChangeEditorAsync(value.RecordId);
                }

                EditorRequested?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    private void SetSelectedNote(NoteRecord? note)
    {
        _selected = note;
        _selectedRecordId = note?.Id;
        _baseVersion = note?.Version;
        OnPropertyChanged(nameof(HasSelection));
        OnPropertyChanged(nameof(ManagePlacesVisibility));
        OnPropertyChanged(nameof(DetailTitle));
    }

    public bool HasSelection => _selected is not null;

    public Visibility ManagePlacesVisibility => HasSelection && _controller.State.Capabilities.Has("note_places")
        ? Visibility.Visible : Visibility.Collapsed;

    public string DetailTitle => _selected is null
        ? "New note"
        : string.IsNullOrWhiteSpace(_selected.Text) ? "Untitled note" : Preview(_selected.Text, 60);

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
        if (_mounted || _editorOpening)
        {
            return;
        }

        await ChangeEditorAsync(null);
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
        _applyingFeed = true;
        try
        {
            Notes.Clear();
            foreach (var note in notes)
            {
                Notes.Add(ToItem(note));
            }

            // A refreshed row can be highlighted without rebinding the editor to its version.
            _selectedItem = Notes.FirstOrDefault(row => row.RecordId == _selectedRecordId);
            OnPropertyChanged(nameof(SelectedItem));
        }
        finally
        {
            _applyingFeed = false;
        }

        _mounted = true;
        StatusText = status;
        OnPropertyChanged(nameof(TotalText));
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
        SetProperty(ref _selectedItem, null, nameof(SelectedItem));
        if (_selected is not null)
        {
            await ChangeEditorAsync(null);
        }

        EditorRequested?.Invoke(this, EventArgs.Empty);
    }

    public event EventHandler? EditorRequested;

    private const string NewNoteContext = "note:new";

    public async Task OpenFromPlacesAsync(string recordId)
    {
        if (!CanChangeNote)
        {
            StatusText = "Wait for the current note operation before opening another note.";
            return;
        }

        SetProperty(ref _selectedItem, Notes.FirstOrDefault(row => row.RecordId == recordId), nameof(SelectedItem));
        if (_selectedRecordId != recordId)
        {
            await ChangeEditorAsync(recordId, preferLocal: false);
        }

        if (_selectedRecordId == recordId) EditorRequested?.Invoke(this, EventArgs.Empty);
    }

    private async Task ChangeEditorAsync(string? recordId, bool preferLocal = true)
    {
        var previous = CaptureDraft();
        var generation = ++_editorGeneration;
        _editorOpening = true;
        OnPropertyChanged(nameof(EditorReady));
        try
        {
            if (previous is not null)
            {
                await _controller.SaveDraftAsync(previous);
            }

            var draft = await _controller.GetDraftAsync(DraftContext(recordId), DraftKind.Note);
            var detail = recordId is null ? null : await _controller.OpenNoteAsync(recordId, preferLocal: preferLocal);
            var note = detail?.Note;
            SetSelectedNote(note);
            SnapshotText = null;
            SelectedVersion = null;
            _versionCursor = null;
            HistoryVisible = false;
            _hasDraft = draft.BaseRecordId == note?.Id &&
                (draft.BaseVersion.HasValue || draft.Text.Length > 0 || draft.Assets.Count > 0);
            _baseVersion = _hasDraft ? draft.BaseVersion ?? note?.Version : note?.Version;
            EditorText = _hasDraft ? draft.Text : note?.Text ?? string.Empty;
            TagsText = note is null ? string.Empty : string.Join(", ", note.Tags);
            SetEditorAttachments(note, _hasDraft ? draft.Assets : detail?.StagedAssets);

            RelatedNotes.Clear();
            Versions.Clear();
            _deliveryPending = detail?.Stage == SaveStage.PendingSync;
            SetConflictVisible(detail?.HasVersionConflict == true);
            SetSaveStage(_hasDraft && !ConflictVisible ? SaveStage.Editing : detail?.Stage ?? SaveStage.Editing);
        }
        catch (Exception ex)
        {
            _selectedItem = Notes.FirstOrDefault(row => row.RecordId == _selectedRecordId);
            OnPropertyChanged(nameof(SelectedItem));
            StatusText = ex.Message;
        }
        finally
        {
            _editorOpening = false;
            OnPropertyChanged(nameof(EditorReady));
        }

        if (generation == _editorGeneration)
        {
            await LoadRelatedAsync();
        }
    }

    private static string DraftContext(string? id) => id is null ? NewNoteContext : "note:" + id;

    private readonly List<StagedAsset> _stagedAssets = new();

    private void SetEditorAttachments(NoteRecord? note, IReadOnlyList<StagedAsset>? staged)
    {
        _stagedAssets.Clear();
        Attachments.Clear();
        foreach (var asset in note?.Assets ?? Array.Empty<RecordAsset>())
        {
            Attachments.Add(new AttachmentItem(asset.Id, asset.Filename, asset.MimeType, asset.SizeBytes, null));
        }

        if (staged is not null)
        {
            _stagedAssets.AddRange(staged);
            foreach (var asset in staged)
            {
                Attachments.Add(new AttachmentItem(asset.LocalId, asset.FileName, asset.MimeType, asset.SizeBytes, asset.LocalPath));
            }
        }
    }

    private async Task RefreshStageAsync()
    {
        if (_selectedRecordId is not { } id || _refreshingStage)
        {
            return;
        }

        _refreshingStage = true;
        var generation = _editorGeneration;
        try
        {
            var detail = await _controller.OpenNoteAsync(id, preferLocal: true);
            if (generation != _editorGeneration || id != _selectedRecordId || !EditorReady)
            {
                return;
            }

            _deliveryPending = detail.Stage == SaveStage.PendingSync;
            SetConflictVisible(detail.HasVersionConflict);
            if (!_hasDraft && !IsComposing)
            {
                SetSelectedNote(detail.Note);
                EditorText = detail.Note.Text;
                TagsText = string.Join(", ", detail.Note.Tags);
                SetEditorAttachments(detail.Note, detail.StagedAssets);
                SetSaveStage(detail.Stage);
            }
            else if (detail.Stage == SaveStage.Acknowledged && detail.Note.Text == _selected?.Text)
            {
                // Advance past this device's acknowledged save, keeping the subsequent draft.
                var accepted = detail.Note.Assets.Select(asset => (asset.Sha256, asset.Filename)).ToHashSet();
                var staged = _stagedAssets.Where(asset => !accepted.Contains((asset.Sha256, asset.FileName))).ToArray();
                SetSelectedNote(detail.Note);
                SetEditorAttachments(detail.Note, staged);
            }
            else if (detail.HasVersionConflict)
            {
                SetSaveStage(SaveStage.Failed);
            }
        }
        catch (Exception ex)
        {
            if (generation == _editorGeneration)
            {
                StatusText = ex.Message;
            }
        }
        finally
        {
            _refreshingStage = false;
        }
    }

    private void SetConflictVisible(bool conflict)
    {
        if (conflict)
        {
            ConflictText = "This note changed elsewhere. Your text is kept here and is not on the service yet.";
        }

        ConflictVisible = conflict;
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
        NotifyEditorChanged();
        StatusText = string.Empty;
    }

    public void NotifyEditorChanged()
    {
        if (IsComposing)
        {
            return;
        }

        _hasDraft = true;
        if (SaveStage != SaveStage.Editing)
        {
            SetSaveStage(SaveStage.Editing);
        }
    }

    private Draft? CaptureDraft() => !_hasDraft ? null : new Draft(
        DraftContext(_selectedRecordId), DraftKind.Note, EditorText, _stagedAssets.ToArray(),
        _selectedRecordId, _baseVersion, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());

    public async Task SaveDraftAsync()
    {
        if (CaptureDraft() is not { } draft)
        {
            return;
        }

        try
        {
            await _controller.SaveDraftAsync(draft);
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task SaveAsync()
    {
        if (IsComposing)
        {
            StatusText = "Finish composing the text before saving.";
            return;
        }

        if (_deliveryPending)
        {
            await RefreshStageAsync();
            if (_deliveryPending)
            {
                StatusText = "The previous save is still syncing. Your current draft is kept here.";
                await SaveDraftAsync();
                return;
            }
        }

        if (!_hasDraft && _selectedRecordId is not null)
        {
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
            var result = await _controller.UpdateNoteAsync(note.Id, EditorText, _baseVersion ?? note.Version, _stagedAssets.Count > 0 ? _stagedAssets.ToArray() : null, null);
            SetSaveStage(result.Stage);
            StatusText = SaveMessage(result);
            if (IsVersionConflict(result))
            {
                // The author's text stays exactly where it is. Reloading the list would replace the
                // open note with the other version and quietly drop what this person wrote.
                SetConflictVisible(true);
                await SaveDraftAsync();
                return;
            }

            await AcceptUpdateAsync(note, result);
            await ReloadAsync();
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
            var draft = new Draft(NewNoteContext, DraftKind.Note, EditorText, _stagedAssets.ToArray(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
            var result = await _controller.CommitNoteAsync(draft);
            _hasDraft = false;
            _deliveryPending = result.Stage == SaveStage.PendingSync;
            SetSaveStage(result.Stage);
            if (result.RecordId is { } id)
            {
                var detail = await _controller.OpenNoteAsync(id, preferLocal: true);
                SetSelectedNote(detail.Note);
                _deliveryPending = detail.Stage == SaveStage.PendingSync;
                SetSaveStage(detail.Stage);
                SetEditorAttachments(detail.Note, detail.StagedAssets);
            }

            await ReloadAsync();
            StatusText = SaveMessage(result);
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

    private async Task AcceptUpdateAsync(NoteRecord note, CommitResult result)
    {
        if (result.Stage == SaveStage.Failed)
        {
            await SaveDraftAsync();
            return;
        }

        var version = result.Operation?.ExpectedVersion ?? _baseVersion ?? note.Version;
        NoteRecord? confirmed = null;
        if (result.Stage == SaveStage.Acknowledged)
        {
            var generation = _editorGeneration;
            var savedText = EditorText;
            var latest = await _controller.OpenNoteAsync(note.Id, preferLocal: true);
            if (generation != _editorGeneration || _selectedRecordId != note.Id || EditorText != savedText) return;
            if (latest.Note.Version != version + 1 || latest.Note.Text != savedText || latest.Note.IsDeleted ||
                latest.Stage != SaveStage.Acknowledged || latest.Note.UserId != note.UserId)
            {
                await SaveDraftAsync();
                return;
            }
            confirmed = latest.Note;
        }

        _hasDraft = false;
        _deliveryPending = result.Stage == SaveStage.PendingSync;
        if (!_deliveryPending)
        {
            _stagedAssets.Clear();
        }

        SetSelectedNote(confirmed ?? (note with { Text = EditorText, Version = version }));
        await _controller.SaveDraftAsync(new Draft(DraftContext(note.Id), DraftKind.Note, string.Empty,
            Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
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
            var result = await _controller.RebaseNoteAsync(note.Id, EditorText, newAssets: _stagedAssets.ToArray());
            SetSaveStage(result.Stage);
            StatusText = SaveMessage(result);
            ConflictVisible = IsVersionConflict(result);
            await AcceptUpdateAsync(note, result);
            await ReloadAsync();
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
            _deletedId = receipt.CanRestore ? note.Id : null;
            var message = receipt.CanRestore
                ? "Deleted. Recover from Trash within 7 days."
                : "Deleted. This note was never synced, so there is nothing in Trash to restore.";
            UndoText = message;
            UndoVisible = receipt.CanRestore;
            StatusText = message;
            if (receipt.CanRestore) StartUndoTimer();
            await ReloadAsync();
            _hasDraft = false;
            await ChangeEditorAsync(null);
            SetProperty(ref _selectedItem, null, nameof(SelectedItem));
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
        var noteId = _deletedId;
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

    public async Task ExportAsync(string recordId, string path)
    {
        try
        {
            var written = await _controller.ExportNoteAsync(recordId, path);
            StatusText = "Exported to " + written;
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task StageReferenceAsync()
    {
        if (SelectedNote is not { } note)
        {
            return;
        }

        var generation = _editorGeneration;
        var version = _snapshotVersion ?? note.Version;
        var text = SnapshotText;
        if (text is null && (_deliveryPending || SaveStage == SaveStage.Failed))
        {
            StatusText = "Sync this edit or open a saved version from version history before referencing it.";
            return;
        }

        try
        {
            if (text is null)
            {
                var snapshot = await _controller.OpenVersionAsync(note.Id, version);
                if (snapshot.Record.Id != note.Id || snapshot.Version != version)
                {
                    throw new InvalidOperationException("The service returned a different version.");
                }

                text = snapshot.Record.Text;
            }

            if (generation != _editorGeneration)
            {
                return;
            }

            _controller.StageReference(new MessageSource(note.Id, version, SourceQuote.Excerpt(text), "original_text"));
            StatusText = "Version " + version + " added to the Chat draft.";
            RequestNavigateToChat?.Invoke(this, EventArgs.Empty);
        }
        catch (Exception)
        {
            if (generation == _editorGeneration)
            {
                StatusText = "This saved version is unavailable. Sync the note and try again.";
            }
        }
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
            var generation = _editorGeneration;
            var page = await _controller.LoadVersionsAsync(_selectedRecordId, _versionCursor);
            if (generation != _editorGeneration)
            {
                return;
            }

            if (_versionCursor is null)
            {
                Versions.Clear();
            }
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
            var generation = _editorGeneration;
            var snapshot = await _controller.OpenVersionAsync(_selectedRecordId, SelectedVersion.Value);
            if (generation != _editorGeneration)
            {
                return;
            }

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
        var from = SelectedVersion.Value;
        var generation = _editorGeneration;
        if (review is null || from >= note.Version || note.Id != _selectedRecordId) return;
        bool SameEditor() => _editorGeneration == generation && SelectedNote == note &&
            !_hasDraft && !_deliveryPending && !ConflictVisible && EditorText == note.Text;
        if (!SameEditor())
        {
            StatusText = "Save or resolve your local edits before restoring earlier text.";
            return;
        }

        try
        {
            var snapshot = await _controller.OpenVersionAsync(note.Id, from);
            if (!SameEditor() || SelectedVersion != from || snapshot.Record.Id != note.Id || snapshot.Version != from ||
                snapshot.Record.Version != from || snapshot.Record.UserId != note.UserId) return;
            if (snapshot.Record.Text == note.Text)
            {
                StatusText = "The note already has these words.";
                return;
            }
            var approved = await review(from, snapshot.Record.Text);
            if (!SameEditor() || SelectedVersion != from) return;
            if (!approved)
            {
                StatusText = "Restore was not applied.";
                return;
            }
            var updated = await _controller.RestoreVersionTextAsync(note.Id, from, note.Version, note.UpdatedAt);
            if (generation != _editorGeneration || _selectedRecordId != note.Id) return;
            if (updated is null)
            {
                _deliveryPending = true;
                SetSaveStage(SaveStage.PendingSync);
                StatusText = "Restoration is waiting for confirmation. Your draft stays on this device.";
                await SaveDraftAsync();
                return;
            }
            if (!SameEditor()) return;
            if (updated.Text != snapshot.Record.Text || updated.UserId != note.UserId)
            {
                StatusText = "The note changed again. Reopen it to review the current version.";
                return;
            }
            EditorText = updated.Text;
            SetSelectedNote(updated);
            SnapshotText = null;
            SetSaveStage(SaveStage.Acknowledged);
            StatusText = "Version " + from + " was restored as version " + updated.Version + ".";
            await ReloadAsync();
            if (_editorGeneration == generation) await LoadVersionsAsync();
        }
        catch (Exception ex)
        {
            if (_editorGeneration == generation) StatusText = ex.Message;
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
            var generation = _editorGeneration;
            var related = await _controller.LoadRelatedAsync(_selectedRecordId, SelectedNote?.Version ?? 1, "original_text");
            if (generation != _editorGeneration)
            {
                return;
            }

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
        _hasDraft = true;
        _stagedAssets.Add(staged);
        Attachments.Add(new AttachmentItem(staged.LocalId, staged.FileName, staged.MimeType, staged.SizeBytes, staged.LocalPath));
        StatusText = staged.FileName + " is attached to this note. Save to keep it.";
        return Task.CompletedTask;
    }

    private void OnStateChanged(object? sender, WorkspaceState state) => _dispatcher.TryEnqueue(async () =>
    {
        OnPropertyChanged(nameof(ManagePlacesVisibility));
        if (_deliveryPending && CanChangeNote)
        {
            await RefreshStageAsync();
        }
    });
}
