using System.Collections.ObjectModel;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

public sealed record QuickCaptureAttachment(StagedAsset Asset)
{
    public string FileName => Asset.FileName;
    public string RemoveLabel => "Remove " + FileName;
    public string SizeText => Asset.SizeBytes >= 1024
        ? (Asset.SizeBytes / 1024.0).ToString("0") + " KB"
        : Asset.SizeBytes + " B";
}

public sealed class QuickCaptureViewModel : ObservableObject
{
    private const string ContextKey = "quick-capture";

    private readonly IWorkspaceController _controller;
    private readonly string? _origin;
    private readonly string? _userId;
    private string _text = string.Empty;
    private string _statusText = "Opening draft…";
    private bool _canEdit;

    public QuickCaptureViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        var state = controller.State;
        _origin = state.Origin;
        _userId = state.User?.Id;
        SaveCommand = new AsyncRelayCommand(SaveAsync, () => CanEdit);
    }

    public ObservableCollection<QuickCaptureAttachment> Attachments { get; } = new();

    public AsyncRelayCommand SaveCommand { get; }

    public bool CanEdit
    {
        get => _canEdit;
        private set
        {
            if (SetProperty(ref _canEdit, value))
            {
                SaveCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public string Text
    {
        get => _text;
        set => SetProperty(ref _text, value);
    }

    public string StatusText
    {
        get => _statusText;
        set => SetProperty(ref _statusText, value);
    }

    public bool Retired { get; private set; }

    private bool OwnsDraft()
    {
        var state = _controller.State;
        if (state.SignedIn && _origin is not null && _userId is not null &&
            state.Origin == _origin && state.User?.Id == _userId) return true;

        Retired = true;
        CanEdit = false;
        Attachments.Clear();
        Text = string.Empty;
        StatusText = "The workspace changed. Reopen Quick capture.";
        return false;
    }

    public async Task LoadAsync()
    {
        try
        {
            if (!OwnsDraft()) return;
            var draft = await _controller.GetDraftAsync(ContextKey, DraftKind.Note);
            if (!OwnsDraft()) return;
            Text = draft.Text;
            Attachments.Clear();
            foreach (var asset in draft.Assets)
            {
                Attachments.Add(new QuickCaptureAttachment(asset));
            }

            StatusText = Text.Length > 0 || Attachments.Count > 0
                ? "Draft restored. Save to add it to Notes."
                : "Esc keeps a draft on this device.";
            CanEdit = true;
        }
        catch (Exception ex)
        {
            StatusText = "Could not open this draft. Reopen Quick capture to retry. " + ex.Message;
        }
    }

    private Draft Snapshot() => new(ContextKey, DraftKind.Note, Text,
        Attachments.Select(item => item.Asset).ToArray(), null, null,
        DateTimeOffset.UtcNow, Array.Empty<MessageSource>());

    public async Task<bool> KeepDraftAsync()
    {
        // A successful commit already retired the draft in the same transaction.
        // Closing the window must never recreate it or overwrite an unread draft.
        if (!CanEdit || !OwnsDraft()) return false;
        CanEdit = false;
        try
        {
            await _controller.SaveDraftAsync(Snapshot());
            return true;
        }
        catch (Exception ex)
        {
            if (!OwnsDraft()) return false;
            StatusText = "Could not keep this draft. " + ex.Message;
            CanEdit = true;
            return false;
        }
    }

    private async Task SaveAsync()
    {
        if (!OwnsDraft()) return;
        if (string.IsNullOrWhiteSpace(Text) && !Attachments.Any(a => a.Asset.Voice != null))
        {
            StatusText = "Write something before saving.";
            return;
        }

        CanEdit = false;
        StatusText = "Saving…";
        try
        {
            var result = await _controller.CommitNoteAsync(Snapshot());
            if (!OwnsDraft()) return;
            if (result.Stage is not (SaveStage.SavedLocally or SaveStage.PendingSync or SaveStage.Acknowledged))
            {
                StatusText = result.Operation?.LastError ?? "Save could not be confirmed. Check Notes before retrying.";
                CanEdit = true;
                return;
            }

            StatusText = result.Stage == SaveStage.Acknowledged ? "Saved." : "Saved on this device. Sync pending.";
            Saved?.Invoke(this, result);
        }
        catch (Exception ex)
        {
            if (!OwnsDraft()) return;
            StatusText = "Save could not be confirmed. Check Notes before retrying. " + ex.Message;
            CanEdit = true;
        }
    }

    public event EventHandler<CommitResult>? Saved;

    public async Task AttachAsync(string path, string name, string mimeType)
    {
        if (!CanEdit || !OwnsDraft()) return;
        CanEdit = false;
        try
        {
            var asset = await _controller.StageAssetAsync(path, name, mimeType);
            if (!OwnsDraft()) return;
            Attachments.Add(new QuickCaptureAttachment(asset));
            StatusText = "Save to include the attached files in Notes.";
        }
        catch (Exception ex)
        {
            StatusText = "File could not be attached. " + ex.Message;
        }
        finally
        {
            CanEdit = OwnsDraft();
        }
    }
}
