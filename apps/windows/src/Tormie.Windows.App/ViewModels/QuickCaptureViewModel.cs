using System.Collections.ObjectModel;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;
using Windows.Devices.Enumeration;

namespace Tormie.Windows.App.ViewModels;

public sealed class QuickCaptureAttachment
{
    public required string FileName { get; init; }

    public required string SizeText { get; init; }
}

public sealed class QuickCaptureViewModel : ObservableObject
{
    private const string ContextKey = "quick-capture";

    private readonly IWorkspaceController _controller;

    private string _text = string.Empty;
    private string _statusText = "Write a note and save it.";
    private bool _voiceAvailable;
    private string _voiceReason = "Checking for an audio capture device...";

    public QuickCaptureViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        SaveCommand = new AsyncRelayCommand(SaveAsync);
    }

    public ObservableCollection<QuickCaptureAttachment> Attachments { get; } = new();

    public AsyncRelayCommand SaveCommand { get; }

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

    public bool VoiceAvailable
    {
        get => _voiceAvailable;
        private set => SetProperty(ref _voiceAvailable, value);
    }

    public string VoiceReason
    {
        get => _voiceReason;
        private set => SetProperty(ref _voiceReason, value);
    }

    public async Task LoadAsync()
    {
        try
        {
            var draft = await _controller.GetDraftAsync(ContextKey, DraftKind.Note);
            _text = draft.Text;
            OnPropertyChanged(nameof(Text));
            Attachments.Clear();
            foreach (var asset in draft.Assets)
            {
                Attachments.Add(new QuickCaptureAttachment
                {
                    FileName = asset.FileName,
                    SizeText = asset.SizeBytes >= 1024 ? (asset.SizeBytes / 1024.0).ToString("0") + " KB" : asset.SizeBytes + " B",
                });
            }
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }

        await DetectVoiceAsync();
    }

    /// <summary>Looks for a usable audio capture device without asking for microphone access.</summary>
    public async Task DetectVoiceAsync()
    {
        try
        {
            var devices = await DeviceInformation.FindAllAsync(DeviceClass.AudioCapture);
            if (devices.Count > 0)
            {
                VoiceAvailable = true;
                VoiceReason = "A voice recording device is available. Recording is an explicit action.";
            }
            else
            {
                VoiceAvailable = false;
                VoiceReason = "No audio capture device is available on this machine, so voice capture is disabled. Text capture still works.";
            }
        }
        catch (Exception ex)
        {
            VoiceAvailable = false;
            VoiceReason = "No audio capture device could be checked (" + ex.Message + "), so voice capture is disabled.";
        }
    }

    public async Task SaveDraftAsync()
    {
        await _controller.SaveDraftAsync(new Draft(ContextKey, DraftKind.Note, Text, Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
    }

    private async Task SaveAsync()
    {
        if (string.IsNullOrWhiteSpace(Text))
        {
            StatusText = "Write something before saving.";
            return;
        }

        try
        {
            var draft = new Draft(ContextKey, DraftKind.Note, Text, Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
            var result = await _controller.CommitNoteAsync(draft);
            StatusText = "Saved locally. The service has not acknowledged it yet.";
            Saved?.Invoke(this, result);
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    /// <summary>Raised when the capture was saved.</summary>
    public event EventHandler<CommitResult>? Saved;

    public void AddAttachment(StagedAsset staged)
    {
        Attachments.Add(new QuickCaptureAttachment
        {
            FileName = staged.FileName,
            SizeText = staged.SizeBytes >= 1024 ? (staged.SizeBytes / 1024.0).ToString("0") + " KB" : staged.SizeBytes + " B",
        });

        StatusText = staged.FileName + " is attached to this capture.";
    }
}
