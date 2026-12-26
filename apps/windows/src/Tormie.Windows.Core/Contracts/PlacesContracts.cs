namespace Tormie.Windows.Core.Contracts;

public sealed record NotePlace(
    string Id,
    string Label,
    string Detail,
    IReadOnlyList<string> Aliases,
    double? Latitude,
    double? Longitude,
    string Precision,
    string Category,
    string? SelectionToken);

public sealed record PlaceNoteReference(string Id, string Title, DateTimeOffset? CapturedAt, string Kind, string? Role);

public sealed record PlaceGroup(NotePlace Place, IReadOnlyList<PlaceNoteReference> Notes);

public sealed record PlacesSnapshot(IReadOnlyList<PlaceGroup> Places, IReadOnlyList<PlaceNoteReference> Unlocated);

public sealed record PlaceSearchResult(IReadOnlyList<NotePlace> Places, bool DiscoveryAvailable, bool DiscoveryUnavailable = false);
