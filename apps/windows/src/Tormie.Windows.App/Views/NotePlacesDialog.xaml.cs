using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Views;

public sealed partial class NotePlacesDialog : ContentDialog
{
    private readonly IWorkspaceController _controller;
    private readonly string _recordId;
    private readonly CancellationTokenSource _lifetime = new();
    private CancellationTokenSource? _search;
    private PlacesSnapshot? _assignments;
    // These candidates carry session-bound tokens. Keep them only for this dialog.
    private readonly Dictionary<string, PlaceCandidate> _known = new(StringComparer.Ordinal);
    private bool _discoverAvailable;
    private bool _loaded;
    private bool _saving;
    private bool _saved;

    public NotePlacesDialog(IWorkspaceController controller, string recordId, XamlRoot root)
    {
        _controller = controller;
        _recordId = recordId;
        InitializeComponent();
        XamlRoot = root;
        RolePicker.SelectedIndex = 0;
        Loaded += OnLoaded;
        Closing += (_, args) => args.Cancel = _saving;
        Closed += (_, _) => _lifetime.Cancel();
    }

    private string Role => (RolePicker.SelectedItem as ComboBoxItem)?.Tag as string ?? "captured";

    private NotePlace? CurrentPlace => _assignments?.Places.FirstOrDefault(group =>
        group.Notes.Any(note => note.Id == _recordId && note.Role == Role))?.Place;

    public async Task<bool> ShowEditorAsync()
    {
        try
        {
            await ShowAsync();
            return _saved;
        }
        finally
        {
            _lifetime.Cancel();
            _lifetime.Dispose();
        }
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        if (_loaded) return;
        _loaded = true;
        _ = SearchAsync(discover: false, debounce: false);
        try
        {
            _assignments = await _controller.LoadPlacesAsync(_recordId, _lifetime.Token);
            if (_lifetime.IsCancellationRequested) return;
            UpdateCurrentPlace();
        }
        catch (OperationCanceledException) { }
        catch (Exception)
        {
            if (!_lifetime.IsCancellationRequested) CurrentPlaceText.Text = "Could not load the current place. Reopen to retry.";
        }
    }

    private void OnRoleChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loaded && _assignments is not null) UpdateCurrentPlace();
    }

    private void UpdateCurrentPlace()
    {
        CurrentPlaceText.Text = CurrentPlace is { } place
            ? "Current place: " + place.Label + (place.Detail.Length > 0 ? " · " + place.Detail : string.Empty)
            : "No place assigned";
        UpdateButtons();
    }

    private void UpdateButtons()
    {
        IsPrimaryButtonEnabled = !_saving && _assignments is not null && Candidates.SelectedItem is PlaceCandidate;
        IsSecondaryButtonEnabled = !_saving && CurrentPlace is not null;
        DiscoverButton.IsEnabled = !_saving && _discoverAvailable && PlaceQuery.Text.Trim().Length >= 2;
        RolePicker.IsEnabled = !_saving;
        PlaceQuery.IsEnabled = !_saving;
        Candidates.IsEnabled = !_saving;
    }

    private async void OnQueryChanged(object sender, TextChangedEventArgs e)
    {
        if (_loaded) await SearchAsync(discover: false, debounce: true);
    }

    private async void OnDiscoverClick(object sender, RoutedEventArgs e) => await SearchAsync(discover: true, debounce: false);

    private void OnCandidateChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loaded) UpdateButtons();
    }

    private async Task SearchAsync(bool discover, bool debounce)
    {
        _search?.Cancel();
        var search = CancellationTokenSource.CreateLinkedTokenSource(_lifetime.Token);
        _search = search;
        var ct = search.Token;
        var query = PlaceQuery.Text.Trim();
        var previousResults = Candidates.ItemsSource;
        var local = _known.Values.Where(candidate => query.Length > 0 &&
            candidate.Place.Aliases.Prepend(candidate.Label).Append(candidate.Place.Detail)
                .Any(name => name.Contains(query, StringComparison.CurrentCultureIgnoreCase))).Take(12).ToArray();
        Candidates.ItemsSource = discover ? previousResults : local;
        SearchStatus.Text = query.Length == 0 ? "Finding suggestions…" : local.Length > 0 ? "" : "Searching…";
        UpdateButtons();
        try
        {
            if (debounce) await Task.Delay(280, ct);
            var result = await _controller.SearchPlacesAsync(query, query.Length == 0 ? _recordId : null, discover, ct: ct);
            if (ct.IsCancellationRequested) return;
            var candidates = result.Places.Where(place => !string.IsNullOrWhiteSpace(place.SelectionToken))
                .Select(place => new PlaceCandidate(place)).ToArray();
            var selectedId = (Candidates.SelectedItem as PlaceCandidate)?.Place.Id;
            if (!discover)
            {
                foreach (var candidate in candidates)
                {
                    if (_known.Count < 100 || _known.ContainsKey(candidate.Place.Id))
                        _known[candidate.Place.Id] = candidate;
                }
                candidates = candidates.Concat(local).DistinctBy(candidate => candidate.Place.Id).ToArray();
            }
            Candidates.ItemsSource = candidates;
            if (selectedId is not null)
                Candidates.SelectedItem = candidates.FirstOrDefault(candidate => candidate.Place.Id == selectedId);
            _discoverAvailable = result.DiscoveryAvailable;
            DiscoverButton.Visibility = _discoverAvailable ? Visibility.Visible : Visibility.Collapsed;
            SearchStatus.Text = result.DiscoveryUnavailable
                ? "Map search is unavailable. Saved matches are shown when available."
                : candidates.Length > 0
                    ? query.Length == 0 ? "Suggested from your workspace" : "Select a place to save it."
                    : query.Length == 0 ? "Type a place name to look up a saved place." : "No matching places.";
        }
        catch (OperationCanceledException) { }
        catch (Exception)
        {
            if (!ct.IsCancellationRequested)
            {
                SearchStatus.Text = local.Length > 0 && !discover
                    ? "Showing places already loaded." : "Place search is unavailable. Try again when connected.";
            }
        }
        finally
        {
            if (ReferenceEquals(_search, search))
            {
                _search = null;
                if (!ct.IsCancellationRequested) UpdateButtons();
            }
            search.Dispose();
        }
    }

    private async void OnSaveClick(ContentDialog sender, ContentDialogButtonClickEventArgs args)
    {
        if (Candidates.SelectedItem is not PlaceCandidate { Place.SelectionToken: { Length: > 0 } token })
        {
            args.Cancel = true;
            return;
        }
        await ApplyAsync(args, token);
    }

    private async void OnRemoveClick(ContentDialog sender, ContentDialogButtonClickEventArgs args) => await ApplyAsync(args, null);

    private async Task ApplyAsync(ContentDialogButtonClickEventArgs args, string? token)
    {
        var deferral = args.GetDeferral();
        _saving = true;
        _search?.Cancel();
        SearchStatus.Text = "Saving this place…";
        UpdateButtons();
        try
        {
            await _controller.SetNotePlaceAsync(_recordId, Role, token, _lifetime.Token);
            _saved = true;
        }
        catch (Exception)
        {
            args.Cancel = true;
            SearchStatus.Text = "The change could not be confirmed. Try again or search for a fresh match.";
        }
        finally
        {
            _saving = false;
            UpdateButtons();
            deferral.Complete();
        }
    }
}

public sealed record PlaceCandidate(NotePlace Place)
{
    public string Label => Place.Label;
    public string Description => string.Join(" · ", new[] { Place.Detail, Place.Category, Place.Precision == "area" ? "Approximate area" : "" }
        .Where(part => !string.IsNullOrWhiteSpace(part)).Distinct(StringComparer.OrdinalIgnoreCase));
}
