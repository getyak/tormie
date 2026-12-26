using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.Core.Workspace;

public sealed partial class WorkspaceController
{
    public Task<PlacesSnapshot> LoadPlacesAsync(string? recordId = null, CancellationToken ct = default) =>
        SendPlaceRequestAsync(api => api.GetPlacesAsync(recordId, ct));

    public Task<PlaceSearchResult> SearchPlacesAsync(string query, string? recordId = null, bool discover = false, bool savedOnly = false, CancellationToken ct = default) =>
        SendPlaceRequestAsync(api => api.SearchPlacesAsync(query, recordId, discover, savedOnly, ct));

    public Task<PlacesSnapshot> SetNotePlaceAsync(string recordId, string role, string? selectionToken, CancellationToken ct = default) =>
        SendPlaceRequestAsync(api => api.SetNotePlaceAsync(recordId, role, selectionToken, ct));

    private async Task<T> SendPlaceRequestAsync<T>(Func<ITormieApiClient, Task<T>> request)
    {
        var generation = CurrentGeneration;
        var result = await request(RequireApi()).ConfigureAwait(false);
        if (!IsCurrent(generation)) throw new OperationCanceledException("The workspace changed.");
        return result;
    }

    public async Task<Stream> DownloadOriginalAsync(string assetId, CancellationToken ct = default)
    {
        var generation = CurrentGeneration;
        var result = await RequireApi().DownloadAssetAsync(assetId, ct).ConfigureAwait(false);
        if (IsCurrent(generation)) return result;
        await result.DisposeAsync().ConfigureAwait(false);
        throw new OperationCanceledException("The workspace changed.");
    }
}
