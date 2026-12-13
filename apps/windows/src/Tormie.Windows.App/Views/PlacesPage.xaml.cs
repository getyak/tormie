using System.Globalization;
using System.Text.Json;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Web.WebView2.Core;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Views;

public sealed partial class PlacesPage : Page
{
    private const string MapHostname = "tormie-places.invalid";
    private const string MapDocument = "https://" + MapHostname + "/index.html";
    private readonly IWorkspaceController _controller;
    private readonly Func<string, Task> _openNote;
    private CancellationTokenSource? _loading;
    private CancellationTokenSource? _searching;
    private PlaceGroupRow[]? _allGroups;
    private PlaceGroupRow[] _groups = [];
    private string? _selection;
    private WebView2? _map;
    private bool _mapReady;
    private bool _openingNote;

    public PlacesPage(IWorkspaceController controller, Func<string, Task> openNote)
    {
        _controller = controller;
        _openNote = openNote;
        InitializeComponent();
        Loaded += async (_, _) => await LoadAsync();
        Unloaded += (_, _) =>
        {
            _loading?.Cancel();
            _searching?.Cancel();
        };
        ActualThemeChanged += (_, _) => PostMapState();
    }

    private void OnLayoutChanged(object sender, SizeChangedEventArgs e)
    {
        var narrow = e.NewSize.Width < 620;
        GroupColumn.Width = new GridLength(narrow ? 1 : 2, GridUnitType.Star);
        NoteColumn.Width = new GridLength(narrow ? 0 : 3, GridUnitType.Star);
        SecondRow.Height = narrow ? new GridLength(1, GridUnitType.Star) : new GridLength(0);
        Grid.SetRow(NoteList, narrow ? 1 : 0);
        Grid.SetColumn(NoteList, narrow ? 0 : 1);
        MapHost.Height = Math.Clamp(e.NewSize.Height * 0.38, 96, 320);
    }

    private async void OnRefreshClick(object sender, RoutedEventArgs e) => await LoadAsync();

    private async Task LoadAsync()
    {
        _loading?.Cancel();
        using var operation = new CancellationTokenSource();
        _loading = operation;
        LoadStatus.Text = "Loading places…";
        try
        {
            var snapshot = await _controller.LoadPlacesAsync(ct: operation.Token);
            if (operation.IsCancellationRequested || !IsLoaded) return;
            var groups = snapshot.Places.Select(group => new PlaceGroupRow(group.Place, group.Notes)).ToList();
            if (snapshot.Unlocated.Count > 0) groups.Add(new PlaceGroupRow(null, snapshot.Unlocated));
            _allGroups = groups.ToArray();
            await FilterAsync(debounce: false);
        }
        catch (OperationCanceledException) { }
        catch (Exception)
        {
            if (operation.IsCancellationRequested) return;
            LoadStatus.Text = _allGroups is not null
                ? "Could not refresh. Showing places already loaded in this workspace."
                : "Places could not be loaded. Connect to your workspace and try Refresh.";
        }
        finally
        {
            if (ReferenceEquals(_loading, operation)) _loading = null;
        }
    }

    private async void OnSearchChanged(object sender, TextChangedEventArgs e)
    {
        if (_allGroups is not null) await FilterAsync(debounce: true);
    }

    private void OnMapStyleChanged(object sender, SelectionChangedEventArgs e) => PostMapState();

    private async Task FilterAsync(bool debounce)
    {
        _searching?.Cancel();
        using var operation = new CancellationTokenSource();
        _searching = operation;
        var all = _allGroups ?? [];
        var query = SavedSearch.Text.Trim();
        try
        {
            if (query.Length == 0)
            {
                ApplyGroups(all);
                LoadStatus.Text = all.Length == 0 ? "Open a note’s actions and choose Manage places to add a place." : string.Empty;
            }
            else
            {
                var comparison = CultureInfo.InvariantCulture.CompareInfo;
                const CompareOptions options = CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace | CompareOptions.IgnoreWidth;
                var local = all.Where(group => group.Place is { } place && place.Aliases.Prepend(place.Label).Append(place.Detail)
                    .Any(name => comparison.IndexOf(name, query, options) >= 0)).ToArray();
                ApplyGroups(local);
                LoadStatus.Text = local.Length == 0 ? "Searching saved places…" : string.Empty;
                if (debounce) await Task.Delay(280, operation.Token);
                var matches = await _controller.SearchPlacesAsync(query, savedOnly: true, ct: operation.Token);
                if (operation.IsCancellationRequested || !IsLoaded) return;
                var ids = matches.Places.Select(place => place.Id).Concat(local.Select(group => group.Place!.Id)).ToHashSet(StringComparer.Ordinal);
                ApplyGroups(all.Where(group => group.Place is { } place && ids.Contains(place.Id)).ToArray());
                LoadStatus.Text = _groups.Length == 0 ? "No saved places match this search." : string.Empty;
            }
            await UpdateMapAsync();
        }
        catch (OperationCanceledException) { }
        catch (Exception)
        {
            if (operation.IsCancellationRequested || !IsLoaded) return;
            var comparison = CultureInfo.InvariantCulture.CompareInfo;
            const CompareOptions options = CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace | CompareOptions.IgnoreWidth;
            ApplyGroups(all.Where(group => group.Place is { } place && place.Aliases.Prepend(place.Label).Append(place.Detail)
                .Any(name => comparison.IndexOf(name, query, options) >= 0)).ToArray());
            LoadStatus.Text = _groups.Length == 0 ? "No match among the places already loaded." : "Showing matches from places already loaded.";
            await UpdateMapAsync();
        }
        finally
        {
            if (ReferenceEquals(_searching, operation)) _searching = null;
        }
    }

    private void ApplyGroups(PlaceGroupRow[] groups)
    {
        var previous = GroupList.SelectedItem as PlaceGroupRow;
        _groups = groups;
        GroupList.ItemsSource = _groups;
        GroupList.SelectedItem = (previous is null ? null
            : _groups.FirstOrDefault(group => group.Place?.Id == previous.Place?.Id)) ?? _groups.FirstOrDefault();
    }

    private void OnGroupChanged(object sender, SelectionChangedEventArgs e)
    {
        var group = GroupList.SelectedItem as PlaceGroupRow;
        _selection = group?.Place?.Id;
        NoteList.ItemsSource = group?.Notes.GroupBy(note => note.Id, StringComparer.Ordinal).Select(notes => new PlaceNoteRow(notes)).ToArray();
        PostMapState();
    }

    private async void OnNoteClick(object sender, ItemClickEventArgs e)
    {
        if (_openingNote || e.ClickedItem is not PlaceNoteRow note) return;
        _openingNote = true;
        try { await _openNote(note.Id); }
        finally { _openingNote = false; }
    }

    private static bool HasCoordinates(NotePlace? place) => place?.Latitude is >= -90 and <= 90 && place.Longitude is >= -180 and <= 180;

    private async Task UpdateMapAsync()
    {
        if (!_groups.Any(group => HasCoordinates(group.Place)))
        {
            MapHost.Visibility = Visibility.Collapsed;
            MapStatus.Text = string.Empty;
            return;
        }

        if (_map is not null)
        {
            PostMapState();
            return;
        }

        var folder = Path.Combine(AppContext.BaseDirectory, "Assets", "Places");
        if (!File.Exists(Path.Combine(folder, "vendor", "maplibre-gl.mjs")))
        {
            ShowMapUnavailable();
            return;
        }

        var map = new WebView2 { MinHeight = 64 };
        _map = map;
        MapHost.Child = map;
        MapStatus.Text = "Loading map…";
        MapHost.Visibility = Visibility.Visible;
        try
        {
            await map.EnsureCoreWebView2Async();
            var browser = map.CoreWebView2;
            browser.SetVirtualHostNameToFolderMapping(MapHostname, folder, CoreWebView2HostResourceAccessKind.Deny);
            browser.Settings.AreHostObjectsAllowed = false;
            browser.Settings.AreDevToolsEnabled = false;
            browser.Settings.AreDefaultContextMenusEnabled = false;
            browser.NavigationStarting += async (_, args) =>
            {
                if (args.Uri == MapDocument) return;
                args.Cancel = true;
                if (args.IsUserInitiated) await OpenAttributionAsync(args.Uri);
            };
            browser.NewWindowRequested += async (_, args) =>
            {
                args.Handled = true;
                if (args.IsUserInitiated) await OpenAttributionAsync(args.Uri);
            };
            browser.NavigationCompleted += (_, args) => { if (!args.IsSuccess) ShowMapUnavailable(); };
            browser.ProcessFailed += (_, _) => ShowMapUnavailable();
            browser.WebMessageReceived += OnMapMessage;
            map.Source = new Uri(MapDocument);
        }
        catch (Exception) { ShowMapUnavailable(); }
    }

    private static async Task OpenAttributionAsync(string address)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            uri.Host is not ("openfreemap.org" or "www.openstreetmap.org" or "openmaptiles.org")) return;
        try { await global::Windows.System.Launcher.LaunchUriAsync(uri); }
        catch (Exception) { }
    }

    private void OnMapMessage(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (args.Source != MapDocument) return;
        var message = args.TryGetWebMessageAsString();
        switch (message)
        {
            case "ready":
                _mapReady = true;
                PostMapState();
                return;
            case "rendered":
                MapStatus.Text = string.Empty;
                return;
            case "unavailable":
                ShowMapUnavailable();
                return;
        }
        if (!message.StartsWith("select:", StringComparison.Ordinal)) return;
        var row = _groups.FirstOrDefault(group => group.Place?.Id == message[7..]);
        if (row is null) return;
        GroupList.SelectedItem = row;
        GroupList.ScrollIntoView(row);
    }

    private void PostMapState()
    {
        if (!_mapReady || _map?.CoreWebView2 is not { } browser || !IsLoaded) return;
        var points = _groups.Where(group => HasCoordinates(group.Place)).Select(group => new
        {
            id = group.Place!.Id,
            label = group.Place.Label,
            latitude = group.Place.Latitude,
            longitude = group.Place.Longitude,
            approximate = group.Place.Precision == "area",
        }).ToArray();
        MapHost.Visibility = points.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
        var dark = MapStyle.SelectedIndex switch
        {
            1 => false,
            2 => true,
            _ => ActualTheme == ElementTheme.Dark,
        };
        browser.PostWebMessageAsJson(JsonSerializer.Serialize(new { points, selected = _selection, dark }));
    }

    private void ShowMapUnavailable()
    {
        _mapReady = false;
        MapHost.Visibility = Visibility.Collapsed;
        MapHost.Child = null;
        _map?.Close();
        _map = null;
        MapStatus.Text = "Map unavailable. Open a place from the list below.";
    }
}

public sealed record PlaceGroupRow(NotePlace? Place, IReadOnlyList<PlaceNoteReference> Notes)
{
    public string Label => Place?.Label ?? "No place assigned";
    public string Description
    {
        get
        {
            var count = Notes.Select(note => note.Id).Distinct(StringComparer.Ordinal).Count();
            return string.Join(" · ", new[] { Place?.Detail, Place?.Precision == "area" ? "Approximate area" : null,
                count == 1 ? "1 note" : $"{count} notes" }.Where(part => !string.IsNullOrWhiteSpace(part)));
        }
    }
}

public sealed class PlaceNoteRow(IEnumerable<PlaceNoteReference> notes)
{
    private readonly PlaceNoteReference[] _notes = notes.ToArray();
    public string Id => _notes[0].Id;
    public string Title => string.IsNullOrWhiteSpace(_notes[0].Title) ? "Untitled note" : _notes[0].Title;
    public string Description => string.Join(" · ",
        new[] { _notes[0].CapturedAt?.ToLocalTime().ToString("yyyy-MM-dd HH:mm") }.Concat(
            _notes.Select(note => note.Role switch { "captured" => "Captured here", "mentioned" => "Mentioned in note", _ => null })
                .Where(role => role is not null).Distinct())
            .Where(value => !string.IsNullOrWhiteSpace(value)));
}
