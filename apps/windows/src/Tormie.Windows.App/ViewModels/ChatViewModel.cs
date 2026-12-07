using System.Collections.ObjectModel;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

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

    private readonly Dictionary<string, (string Text, ReferenceChip[] References)> _drafts = new(StringComparer.Ordinal);
    private Conversation? _selectedConversation;
    private int _conversationGeneration;
    private int _messageRequest;
    private bool _sending;
    private string _composerText = string.Empty;
    private string _runStateText = "No run in this conversation.";
    private string _statusText = string.Empty;
    private bool _hasRun;
    private bool _canCancelRun;
    private bool _messageOnlyAvailable;
    private bool _isBusy;
    private RunInfo? _activeRun;
    private (string Id, int Generation)? _watchingRun;

    public ChatViewModel(IWorkspaceController controller)
    {
        _controller = controller;
        _dispatcher = DispatcherQueue.GetForCurrentThread();

        NewConversationCommand = new AsyncRelayCommand(NewConversationAsync);
        SendCommand = new AsyncRelayCommand(() => SendAsync(messageOnly: false));
        SendOnlyCommand = new AsyncRelayCommand(() => SendAsync(messageOnly: true));
        RemoveReferenceCommand = new AsyncRelayCommand(RemoveReferenceAsync);
        CancelRunCommand = new AsyncRelayCommand(CancelRunAsync);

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
            if (_selectedConversation?.Id == value?.Id)
            {
                SetProperty(ref _selectedConversation, value);
                return;
            }

            if (_selectedConversation is { } previous)
            {
                _drafts[previous.Id] = (ComposerText, References.ToArray());
            }

            _conversationGeneration++;
            Messages.Clear();
            _activeRun = null;
            HasRun = false;
            CanCancelRun = false;
            StatusText = string.Empty;
            References.Clear();
            var draft = value is not null && _drafts.TryGetValue(value.Id, out var saved) ? saved : default;
            ComposerText = draft.Text ?? string.Empty;
            foreach (var chip in draft.References ?? Array.Empty<ReferenceChip>())
            {
                References.Add(chip);
            }

            SetProperty(ref _selectedConversation, value);
            AcceptStagedReferences();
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

            AcceptStagedReferences();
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

    public void AcceptStagedReferences()
    {
        if (SelectedConversation is not null)
        {
            foreach (var source in _controller.StagedReferences)
            {
                if (!References.Any(chip => chip.RecordId == source.RecordId && chip.Version == source.Version))
                {
                    References.Add(new ReferenceChip(source, source.RecordId, source.Version, SourceQuote.Label(source.Quote)));
                }
            }

            _controller.ClearStagedReferences();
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

        var generation = _conversationGeneration;
        var request = ++_messageRequest;
        try
        {
            var view = await _controller.LoadMessagesAsync(conversation.Id);
            if (generation != _conversationGeneration || request != _messageRequest)
            {
                return;
            }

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
                _activeRun = null;
                HasRun = false;
                CanCancelRun = false;
                RunStateText = "No run in this conversation.";
            }
        }
        catch (Exception ex)
        {
            if (generation == _conversationGeneration && request == _messageRequest)
            {
                StatusText = ex.Message;
            }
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
        if (_sending)
        {
            return;
        }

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
        var chips = References.ToArray();
        var references = chips.Select(chip => chip.Source).ToArray();

        _sending = true;
        IsBusy = true;
        try
        {
            var outcome = await _controller.SendChatAsync(conversation.Id, text, references, messageOnly);
            if (SelectedConversation?.Id != conversation.Id)
            {
                if (_drafts.TryGetValue(conversation.Id, out var draft))
                {
                    _drafts[conversation.Id] = (draft.Text == text ? string.Empty : draft.Text,
                        draft.References.Except(chips).ToArray());
                }

                return;
            }

            if (ComposerText == text)
            {
                ComposerText = string.Empty;
            }
            foreach (var chip in chips)
            {
                References.Remove(chip);
            }
            OnPropertyChanged(nameof(HasReferences));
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
            if (SelectedConversation?.Id == conversation.Id)
            {
                StatusText = ex.Message;
            }
        }
        finally
        {
            _sending = false;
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
        var watch = (Id: runId, Generation: _conversationGeneration);
        if (_watchingRun == watch)
        {
            return;
        }

        _watchingRun = watch;
        try
        {
            for (var attempt = 0; attempt < 60; attempt++)
            {
                await Task.Delay(700);
                if (!IsActiveRun(watch))
                {
                    return;
                }

                var run = await _controller.RefreshRunAsync(runId);
                if (run is null || !IsActiveRun(watch))
                {
                    return;
                }

                ApplyRun(run);
                if (run.Status is not ("pending" or "running"))
                {
                    await LoadMessagesAsync();
                    return;
                }
            }
        }
        catch (Exception ex)
        {
            if (IsActiveRun(watch))
            {
                StatusText = ex.Message;
            }
        }
        finally
        {
            if (_watchingRun == watch)
            {
                _watchingRun = null;
            }
        }
    }

    private bool IsActiveRun((string Id, int Generation) watch) =>
        _conversationGeneration == watch.Generation && _activeRun?.Id == watch.Id;

    private async Task CancelRunAsync()
    {
        if (_activeRun is not { } active)
        {
            return;
        }

        var watch = (active.Id, _conversationGeneration);
        try
        {
            var run = await _controller.CancelRunAsync(active.Id);
            if (IsActiveRun(watch))
            {
                ApplyRun(run);
                StatusText = "The run was cancelled.";
            }
        }
        catch (Exception ex)
        {
            if (IsActiveRun(watch))
            {
                StatusText = ex.Message;
            }
        }
    }

    private Task RemoveReferenceAsync()
    {
        if (SelectedReference is { } chip && References.Remove(chip))
        {
            OnPropertyChanged(nameof(HasReferences));
        }

        return Task.CompletedTask;
    }

    public ReferenceChip? SelectedReference { get; set; }

    private void OnStateChanged(object? sender, WorkspaceState state) =>
        _dispatcher.TryEnqueue(() => MessageOnlyAvailable = state.Capabilities.Has("message_only_chat"));
}
