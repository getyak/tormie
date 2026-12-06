using System.Collections.ObjectModel;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

/// <summary>A request to open a cited source at its exact version.</summary>
public sealed record SourceRequest(string RecordId, int Version);

/// <summary>One cited source shown under a message.</summary>
public sealed record SourceItem(string RecordId, int Version, string Quote, string Label);

/// <summary>
/// One staged reference chip. <see cref="Quote"/> is the flattened label shown to
/// the reader; the citation payload stays in <see cref="Source"/>.
/// </summary>
public sealed record ReferenceChip(MessageSource Source, string RecordId, int Version, string Quote);

/// <summary>One message row.</summary>
public sealed class MessageItem
{
    public required string Id { get; init; }

    public required string Text { get; init; }

    public required string TimeText { get; init; }

    public required bool IsUser { get; init; }

    public required string RoleLabel { get; init; }

    public required IReadOnlyList<SourceItem> Sources { get; init; }

    public bool IsAssistant => !IsUser;
}

public sealed class ChatViewModel : ObservableObject
{
    private readonly IWorkspaceController _controller;
    private readonly DispatcherQueue _dispatcher;

    private Conversation? _selectedConversation;
    private string _composerText = string.Empty;
    private string _runStateText = "No run in this conversation.";
    private string _statusText = string.Empty;
    private bool _hasRun;
    private bool _canCancelRun;
    private bool _messageOnlyAvailable;
    private bool _isBusy;
    private RunInfo? _activeRun;
    private string? _pollingRunId;

    public ChatViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        _dispatcher = DispatcherQueue.GetForCurrentThread();

        NewConversationCommand = new AsyncRelayCommand(NewConversationAsync);
        SendCommand = new AsyncRelayCommand(() => SendAsync(messageOnly: false));
        SendOnlyCommand = new AsyncRelayCommand(() => SendAsync(messageOnly: true));
        RemoveReferenceCommand = new AsyncRelayCommand(RemoveReferenceAsync);
        CancelRunCommand = new AsyncRelayCommand(CancelRunAsync);
        OpenSourceCommand = new AsyncRelayCommand(OpenSourceAsync);

        _messageOnlyAvailable = controller.State.Capabilities.Has("message_only_chat");
        controller.StateChanged += OnStateChanged;
    }

    public ObservableCollection<Conversation> Conversations { get; } = new();

    public ObservableCollection<MessageItem> Messages { get; } = new();

    public ObservableCollection<ReferenceChip> References { get; } = new();

    public AsyncRelayCommand NewConversationCommand { get; }

    public AsyncRelayCommand SendCommand { get; }

    public AsyncRelayCommand SendOnlyCommand { get; }

    public AsyncRelayCommand RemoveReferenceCommand { get; }

    public AsyncRelayCommand CancelRunCommand { get; }

    public AsyncRelayCommand OpenSourceCommand { get; }

    /// <summary>Raised when a cited source should be opened at its exact version.</summary>
    public event EventHandler<SourceRequest>? RequestOpenSource;

    public string ComposerText
    {
        get => _composerText;
        set => SetProperty(ref _composerText, value);
    }

    public string RunStateText
    {
        get => _runStateText;
        private set => SetProperty(ref _runStateText, value);
    }

    public string StatusText
    {
        get => _statusText;
        private set => SetProperty(ref _statusText, value);
    }

    public bool HasRun
    {
        get => _hasRun;
        private set => SetProperty(ref _hasRun, value);
    }

    public bool CanCancelRun
    {
        get => _canCancelRun;
        private set => SetProperty(ref _canCancelRun, value);
    }

    public bool MessageOnlyAvailable
    {
        get => _messageOnlyAvailable;
        private set
        {
            if (SetProperty(ref _messageOnlyAvailable, value))
            {
                OnPropertyChanged(nameof(MessageOnlyVisibility));
            }
        }
    }

    public Visibility MessageOnlyVisibility => MessageOnlyAvailable ? Visibility.Visible : Visibility.Collapsed;

    public bool IsBusy
    {
        get => _isBusy;
        private set => SetProperty(ref _isBusy, value);
    }

    public Conversation? SelectedConversation
    {
        get => _selectedConversation;
        set
        {
            if (!SetProperty(ref _selectedConversation, value))
            {
                return;
            }

            _ = LoadMessagesAsync();
        }
    }

    public async Task LoadAsync()
    {
        IsBusy = true;
        try
        {
            var conversations = await _controller.LoadConversationsAsync();
            Conversations.Clear();
            foreach (var conversation in conversations)
            {
                Conversations.Add(conversation);
            }

            if (SelectedConversation is null && Conversations.Count > 0)
            {
                SelectedConversation = Conversations[0];
            }
            else
            {
                await LoadMessagesAsync();
            }

            RefreshReferences();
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

    public void RefreshReferences()
    {
        References.Clear();
        foreach (var reference in _controller.StagedReferences)
        {
            References.Add(new ReferenceChip(reference, reference.RecordId, reference.Version, SourceQuote.Label(reference.Quote)));
        }

        OnPropertyChanged(nameof(HasReferences));
    }

    public bool HasReferences => References.Count > 0;

    private async Task LoadMessagesAsync()
    {
        var conversation = SelectedConversation;
        if (conversation is null)
        {
            Messages.Clear();
            return;
        }

        try
        {
            var view = await _controller.LoadMessagesAsync(conversation.Id);
            Messages.Clear();
            foreach (var message in view.Messages)
            {
                Messages.Add(ToItem(message));
            }

            if (view.Runs.Count > 0)
            {
                // The service returns runs newest first. A run that is still working wins, so a
                // relaunch after a kill keeps watching the run the person is waiting for.
                var run = view.Runs.FirstOrDefault(candidate => candidate.Status is "pending" or "running")
                          ?? view.Runs[0];
                ApplyRun(run);
                if (run.Status is "pending" or "running") PollRun(run.Id);
            }
            else
            {
                HasRun = false;
                CanCancelRun = false;
                RunStateText = "No run in this conversation.";
            }
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private static MessageItem ToItem(ChatMessage message)
    {
        var sources = message.Sources
            .Select(s => new SourceItem(s.RecordId, s.Version, s.Quote ?? string.Empty, s.RecordId + " v" + s.Version))
            .ToArray();

        return new MessageItem
        {
            Id = message.Id,
            Text = message.Text,
            TimeText = message.CreatedAt.ToLocalTime().ToString("HH:mm"),
            IsUser = string.Equals(message.Role, "user", StringComparison.OrdinalIgnoreCase),
            RoleLabel = string.Equals(message.Role, "user", StringComparison.OrdinalIgnoreCase) ? "You" : "Tormie",
            Sources = sources,
        };
    }

    private async Task NewConversationAsync()
    {
        try
        {
            var outcome = await _controller.CreateConversationAsync(null);
            if (outcome.Conversation is { } conversation)
            {
                Conversations.Insert(0, conversation);
                SelectedConversation = conversation;
                StatusText = "New conversation created.";
            }
            else
            {
                StatusText = "The new conversation is queued until the service is reachable.";
            }
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task SendAsync(bool messageOnly)
    {
        var conversation = SelectedConversation;
        if (conversation is null)
        {
            StatusText = "Choose a conversation first.";
            return;
        }

        if (string.IsNullOrWhiteSpace(ComposerText))
        {
            StatusText = "Type a message first.";
            return;
        }

        var text = ComposerText;
        var references = References.Select(chip => chip.Source).ToArray();

        IsBusy = true;
        try
        {
            var outcome = await _controller.SendChatAsync(conversation.Id, text, references, messageOnly);
            ComposerText = string.Empty;
            _controller.ClearStagedReferences();
            RefreshReferences();
            StatusText = messageOnly
                ? "Message saved. No run was requested."
                : "Message sent.";

            if (outcome.Run is not null)
            {
                ApplyRun(outcome.Run);
                PollRun(outcome.Run.Id);
            }
            else
            {
                HasRun = false;
                CanCancelRun = false;
            }

            await LoadMessagesAsync();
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

    private void ApplyRun(RunInfo run)
    {
        _activeRun = run;
        HasRun = true;
        CanCancelRun = run.Status is "pending" or "running";
        RunStateText = run.Status switch
        {
            "pending" => "Run pending",
            "running" => "Run running",
            "complete" => "Run complete",
            "failed" => "Run failed: " + (run.Error ?? "no reason given"),
            "cancelled" => "Run cancelled",
            _ => "Run " + run.Status,
        };
    }

    private async void PollRun(string runId)
    {
        // One watcher per run: a reload must not start a second loop over the same run.
        if (_pollingRunId == runId) return;
        _pollingRunId = runId;
        try
        {
            await PollRunCoreAsync(runId);
        }
        finally
        {
            if (_pollingRunId == runId) _pollingRunId = null;
        }
    }

    private async Task PollRunCoreAsync(string runId)
    {
        for (var attempt = 0; attempt < 60; attempt++)
        {
            await Task.Delay(700);
            RunInfo? run;
            try
            {
                run = await _controller.RefreshRunAsync(runId);
            }
            catch (Exception)
            {
                return;
            }

            if (run is null)
            {
                return;
            }

            _dispatcher.TryEnqueue(() => ApplyRun(run));
            if (run.Status is not ("pending" or "running"))
            {
                _dispatcher.TryEnqueue(async () => await LoadMessagesAsync());
                return;
            }
        }
    }

    private async Task CancelRunAsync()
    {
        if (_activeRun is null)
        {
            return;
        }

        try
        {
            var run = await _controller.CancelRunAsync(_activeRun.Id);
            ApplyRun(run);
            StatusText = "The run was cancelled.";
        }
        catch (Exception ex)
        {
            StatusText = ex.Message;
        }
    }

    private async Task RemoveReferenceAsync()
    {
        if (SelectedReference is null)
        {
            return;
        }

        _controller.ClearStagedReferences();
        foreach (var chip in References.Where(r => !ReferenceEquals(r, SelectedReference)))
        {
            _controller.StageReference(chip.Source);
        }

        RefreshReferences();
        await Task.CompletedTask;
    }

    /// <summary>Set by the page when a reference chip is chosen.</summary>
    public ReferenceChip? SelectedReference { get; set; }

    private async Task OpenSourceAsync()
    {
        if (SelectedSource is null)
        {
            return;
        }

        RequestOpenSource?.Invoke(this, new SourceRequest(SelectedSource.RecordId, SelectedSource.Version));
        await Task.CompletedTask;
    }

    /// <summary>Set by the page when a cited source row is chosen.</summary>
    public SourceItem? SelectedSource { get; set; }

    private void OnStateChanged(object? sender, WorkspaceState state) =>
        _dispatcher.TryEnqueue(() => MessageOnlyAvailable = state.Capabilities.Has("message_only_chat"));
}
