using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.Core.Transport;

/// <summary>
/// Session-bound HTTP transport for the active Tormie API v1 surface.
/// Writes carry a stable Idempotency-Key supplied by the caller (the operation
/// journal), never a freshly generated one, so a replay after a lost
/// acknowledgement resolves to the original receipt.
/// </summary>
public sealed class TormieApiClient : ITormieApiClient, IDisposable
{
    public const string ClientHint = "windows";

    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private readonly HttpClient _http;
    private readonly bool _ownsHttp;
    private SessionInfo? _session;

    public TormieApiClient(string origin, HttpClient? http = null)
    {
        Origin = NormalizeOrigin(origin);
        if (http is null)
        {
            _http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            _ownsHttp = true;
        }
        else
        {
            _http = http;
            _ownsHttp = false;
        }
        _http.BaseAddress ??= new Uri(Origin + "/api/v1/");
        if (!_http.DefaultRequestHeaders.UserAgent.TryParseAdd("TormieWindows/0.1 (WinUI 3)")) { }
        _http.DefaultRequestHeaders.TryAddWithoutValidation("X-Tormie-Client", ClientHint);
    }

    public string Origin { get; }
    public SessionInfo? BoundSession => _session;

    public static string NormalizeOrigin(string origin)
    {
        var trimmed = (origin ?? string.Empty).Trim().TrimEnd('/');
        if (string.IsNullOrEmpty(trimmed)) throw new ArgumentException("A service origin is required.", nameof(origin));
        if (!trimmed.Contains("://", StringComparison.Ordinal)) trimmed = "http://" + trimmed;
        var uri = new Uri(trimmed, UriKind.Absolute);
        return uri.GetLeftPart(UriPartial.Authority) + uri.AbsolutePath.TrimEnd('/');
    }

    public void Bind(SessionInfo session)
    {
        _session = session ?? throw new ArgumentNullException(nameof(session));
    }

    public void Unbind() => _session = null;

    // ---------------------------------------------------------------- bootstrap

    public async Task<ServiceConfig> GetConfigAsync(CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "config", null, null, ct).ConfigureAwait(false);
        return Json.Config(json, Origin);
    }

    public async Task<SessionInfo> GetSessionAsync(CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "auth/session", null, null, ct).ConfigureAwait(false);
        return ReadSession(json, _session?.AccessToken);
    }

    public Task<SessionInfo> SignInAsync(string email, string password, CancellationToken ct = default) =>
        AuthenticateAsync("auth/email/login", email, password, ct);

    public Task<SessionInfo> RegisterAsync(string email, string password, CancellationToken ct = default) =>
        AuthenticateAsync("auth/email/register", email, password, ct);

    private async Task<SessionInfo> AuthenticateAsync(string path, string email, string password, CancellationToken ct)
    {
        var body = new Dictionary<string, object?>
        {
            ["email"] = email,
            ["password"] = password,
            ["client"] = "native"
        };
        var json = await SendAsync(HttpMethod.Post, path, body, null, ct).ConfigureAwait(false);
        return ReadSession(json, null);
    }

    public async Task SignOutAsync(CancellationToken ct = default)
    {
        await SendAsync(HttpMethod.Post, "auth/logout", new Dictionary<string, object?>(), null, ct).ConfigureAwait(false);
        _session = null;
    }

    private static SessionInfo ReadSession(JsonElement json, string? existingToken)
    {
        var user = json.Prop("user");
        SessionUser? sessionUser = user is null
            ? null
            : new SessionUser(
                user.Value.Str("id") ?? string.Empty,
                user.Value.Str("email") ?? string.Empty,
                user.Value.Strings("providers"));
        var session = json.Prop("session");
        var expires = session?.Time("expires_at") ?? json.Time("expires_at");
        var realm = session?.Str("realm");
        var token = json.Str("access_token") ?? existingToken;
        return new SessionInfo(sessionUser, expires, realm, token, json.NullableLong("sync_seq"));
    }

    // -------------------------------------------------------------------- notes

    public async Task<NotePage> ListNotesAsync(NoteListQuery query, CancellationToken ct = default)
    {
        var query2 = new List<string> { "limit=" + query.Limit.ToString(CultureInfo.InvariantCulture) };
        if (!string.IsNullOrEmpty(query.Cursor)) query2.Add("cursor=" + Uri.EscapeDataString(query.Cursor));
        if (!string.IsNullOrWhiteSpace(query.Query)) query2.Add("q=" + Uri.EscapeDataString(query.Query));
        if (!string.IsNullOrEmpty(query.Sort)) query2.Add("sort=" + Uri.EscapeDataString(query.Sort));
        if (!string.IsNullOrEmpty(query.Tag)) query2.Add("tag=" + Uri.EscapeDataString(query.Tag));
        if (!string.IsNullOrEmpty(query.CapturedFrom)) query2.Add("captured_from=" + Uri.EscapeDataString(query.CapturedFrom));
        if (!string.IsNullOrEmpty(query.CapturedBefore)) query2.Add("captured_before=" + Uri.EscapeDataString(query.CapturedBefore));
        if (!string.IsNullOrEmpty(query.IfRevision)) query2.Add("if_revision=" + Uri.EscapeDataString(query.IfRevision));
        if (query.MatchKeywords) query2.Add("match=keywords");

        var json = await SendAsync(HttpMethod.Get, "records?" + string.Join("&", query2), null, null, ct).ConfigureAwait(false);
        var records = new List<NoteRecord>();
        foreach (var item in json.Items("records")) records.Add(Json.Note(item));
        return new NotePage(
            records,
            json.Str("next_cursor"),
            json.Int("total", records.Count),
            json.Time("server_time", DateTimeOffset.UtcNow),
            json.Str("sort_scope"),
            json.Str("notes_revision"),
            json.Bool("unchanged"),
            json.Str("tag_scope"));
    }

    public async Task<(NoteRecord Record, IReadOnlyList<int> Versions)> GetNoteAsync(string id, CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "records/" + Uri.EscapeDataString(id), null, null, ct).ConfigureAwait(false);
        var record = json.Prop("record") is { } element ? Json.Note(element) : Json.Note(json);
        return (record, json.Ints("versions"));
    }

    public async Task<NoteVersionsPage> GetVersionsAsync(string id, int? beforeVersion = null, CancellationToken ct = default)
    {
        var path = "records/" + Uri.EscapeDataString(id) + "/versions";
        if (beforeVersion is not null) path += "?before_version=" + beforeVersion.Value.ToString(CultureInfo.InvariantCulture);
        var json = await SendAsync(HttpMethod.Get, path, null, null, ct).ConfigureAwait(false);
        var record = json.Prop("record") is { } element ? Json.Note(element) : Json.Note(json);
        return new NoteVersionsPage(record, json.Int("current_version", record.Version), json.Ints("versions"), json.NullableInt("next_before_version"));
    }

    public async Task<NoteVersionSnapshot> GetVersionAsync(string id, int version, CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "records/" + Uri.EscapeDataString(id) + "/versions/" + version.ToString(CultureInfo.InvariantCulture), null, null, ct).ConfigureAwait(false);
        var record = json.Prop("record") is { } element ? Json.Note(element) : Json.Note(json);
        var current = json.Prop("current");
        return new NoteVersionSnapshot(record, record.Version, current?.Str("coordinate"));
    }

    public async Task<IReadOnlyList<RelatedNote>> GetRelatedAsync(string id, int version, string coordinate, CancellationToken ct = default)
    {
        var path = "records/" + Uri.EscapeDataString(id) + "/related?version=" + version.ToString(CultureInfo.InvariantCulture) +
                   "&coordinate=" + Uri.EscapeDataString(coordinate);
        var json = await SendAsync(HttpMethod.Get, path, null, null, ct).ConfigureAwait(false);
        var list = new List<RelatedNote>();
        foreach (var item in json.Items("items"))
        {
            list.Add(new RelatedNote(
                item.Str("ref") ?? string.Empty,
                item.Time("captured_at", DateTimeOffset.UnixEpoch),
                item.Str("preview") ?? string.Empty,
                item.Strings("matched_terms")));
        }
        return list;
    }

    internal async Task RequestVoiceAsync(string id, string assetId, string key, CancellationToken ct)
    {
        var grant = await SendAsync(HttpMethod.Get, "privacy", null, null, ct).ConfigureAwait(false);
        if (grant.Str("user_id") != BoundSession?.User?.Id || !grant.Bool("voice_transcription"))
            throw new ApiException(403, "voice_consent_required", "Review transcription permission. Your audio is saved.", false, null);
        var body = new { expected_version = 1, asset_id = assetId };
        var reply = await SendAsync(HttpMethod.Post, "records/" + Uri.EscapeDataString(id) + "/transcription", body, Idempotency(key), ct).ConfigureAwait(false);
        if (reply.Prop("record")?.Str("id") != id || reply.Prop("job")?.Str("id") is null)
            throw new ApiException(502, "unconfirmed_transcription", "Transcription was not confirmed.", true, null);
    }

    public async Task<(NoteRecord Record, string FeedbackStatus)> CreateNoteAsync(NoteCreateInput input, string idempotencyKey, CancellationToken ct = default)
    {
        var meta = new Dictionary<string, object?>
        {
            ["source"] = input.Source,
            ["schema_version"] = 1
        };
        if (input.TranscriptAssetId is { } voiceId && input.AssetIds.Contains(voiceId))
        {
            meta["text_layer"] = "derived_transcript";
            meta["transcript"] = new { provider = input.TranscriptEdited ? "user-edited" : "doubao",
                derived = true, edited = input.TranscriptEdited, original_asset_id = voiceId, text = input.Text };
        }
        if (!string.IsNullOrEmpty(input.Timezone)) meta["timezone"] = input.Timezone;
        if (!string.IsNullOrEmpty(input.CaptureContextJson)) meta["capture_context"] = JsonDocument.Parse(input.CaptureContextJson).RootElement;

        var body = new Dictionary<string, object?>
        {
            ["text"] = input.Text,
            ["kind"] = input.Kind,
            ["tags"] = input.Tags,
            ["meta"] = meta
        };
        if (!string.IsNullOrEmpty(input.Id)) body["id"] = input.Id;
        if (input.CapturedAt is not null) body["captured_at"] = input.CapturedAt.Value.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture);
        if (input.AssetIds.Count > 0) body["assets"] = input.AssetIds;

        var json = await SendAsync(HttpMethod.Post, "records", body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        var record = json.Prop("record") is { } element ? Json.Note(element) : Json.Note(json);
        var feedback = json.Prop("feedback")?.Str("status") ?? "not_requested";
        return (record, feedback);
    }

    public async Task<NoteRecord> UpdateNoteAsync(string id, NoteUpdateInput input, string idempotencyKey, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?>
        {
            ["text"] = input.Text,
            ["expected_version"] = input.ExpectedVersion
        };
        if (input.MetadataTags is not null) body["metadata_tags"] = input.MetadataTags;
        else if (input.Tags is not null) body["tags"] = input.Tags;
        if (input.AppendAssetIds is { Count: > 0 }) body["append_asset_ids"] = input.AppendAssetIds;
        if (input.RemoveImageAssetIds is { Count: > 0 }) body["remove_image_asset_ids"] = input.RemoveImageAssetIds;

        var json = await SendAsync(HttpMethod.Patch, "records/" + Uri.EscapeDataString(id), body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        return json.Prop("record") is { } element ? Json.Note(element) : Json.Note(json);
    }

    public async Task<DeleteReceipt> DeleteNoteAsync(string id, int expectedVersion, string idempotencyKey, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?> { ["expected_version"] = expectedVersion };
        var json = await SendAsync(HttpMethod.Delete, "records/" + Uri.EscapeDataString(id), body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        return new DeleteReceipt(
            json.Str("record_id", id),
            json.Int("version", expectedVersion),
            json.Time("deleted_at", DateTimeOffset.UtcNow),
            json.Time("expires_at", DateTimeOffset.UtcNow),
            json.NullableLong("sync_seq"));
    }

    public async Task<RestoreReceipt> RestoreNoteAsync(string id, DateTimeOffset expectedDeletedAt, string idempotencyKey, CancellationToken ct = default)
    {
        // The service validates this token by string equality with its own toISOString() stamp.
        var body = new Dictionary<string, object?> { ["expected_deleted_at"] = ServiceTime.Format(expectedDeletedAt) };
        var json = await SendAsync(HttpMethod.Post, "records/" + Uri.EscapeDataString(id) + "/restore", body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        var record = json.Prop("record") is { } element ? Json.Note(element) : Json.Note(json);
        return new RestoreReceipt(record, json.NullableLong("sync_seq"));
    }

    public async Task<NoteRecord> RestoreTextAsync(string id, int fromVersion, int expectedVersion, string idempotencyKey, DateTimeOffset? expectedUpdatedAt = null, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?>
        {
            ["restore_text_from_version"] = fromVersion,
            ["expected_version"] = expectedVersion
        };
        if (expectedUpdatedAt is { } stamp) body["expected_updated_at"] = ServiceTime.Format(stamp);
        var json = await SendAsync(HttpMethod.Post, "records/" + Uri.EscapeDataString(id) + "/text-restoration", body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        return json.Prop("record") is { } element ? Json.Note(element) : Json.Note(json);
    }

    public async Task<NoteFeedbackResult> RequestFeedbackAsync(string id, int? expectedVersion, string idempotencyKey, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?>();
        if (expectedVersion is not null) body["expected_version"] = expectedVersion.Value;
        var json = await SendAsync(HttpMethod.Post, "records/" + Uri.EscapeDataString(id) + "/feedback", body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        var run = json.Prop("run") is { } element ? Json.Run(element) : Json.Run(json);
        return new NoteFeedbackResult(run);
    }

    // ------------------------------------------------------------------- assets

    public async Task<RecordAsset> UploadAssetAsync(AssetUpload upload, CancellationToken ct = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "assets");
        var content = new StreamContent(upload.Content);
        content.Headers.ContentType = new MediaTypeHeaderValue(string.IsNullOrWhiteSpace(upload.MimeType) ? "application/octet-stream" : upload.MimeType);
        request.Content = content;
        request.Headers.TryAddWithoutValidation("X-Filename", Uri.EscapeDataString(upload.FileName));
        request.Headers.TryAddWithoutValidation("X-Content-SHA256", upload.Sha256);
        if (!string.IsNullOrEmpty(upload.RecordId)) request.Headers.TryAddWithoutValidation("X-Record-ID", upload.RecordId);

        var json = await SendAsync(request, ct).ConfigureAwait(false);
        var asset = json.Prop("asset") is { } assetElement ? assetElement : json;
        return new RecordAsset(
            asset.Str("id") ?? string.Empty,
            asset.Str("sha256") ?? upload.Sha256,
            asset.Str("filename") ?? upload.FileName,
            asset.Str("mime_type", upload.MimeType),
            asset.NullableLong("size_bytes") ?? 0,
            asset.Str("url", string.Empty));
    }

    public async Task<Stream> DownloadAssetAsync(string assetId, CancellationToken ct = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "assets/" + Uri.EscapeDataString(assetId));
        ApplyHeaders(request);
        var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            response.Dispose();
            throw ToApiException(response.StatusCode, body);
        }
        return await response.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
    }

    // --------------------------------------------------------------------- chat

    public async Task<IReadOnlyList<Conversation>> ListConversationsAsync(CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "conversations", null, null, ct).ConfigureAwait(false);
        var list = new List<Conversation>();
        foreach (var item in json.Items("conversations")) list.Add(Json.Conversation(item));
        return list;
    }

    public async Task<Conversation> GetPrimaryConversationAsync(CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "conversation", null, null, ct).ConfigureAwait(false);
        return json.Prop("conversation") is { } element ? Json.Conversation(element) : Json.Conversation(json);
    }

    public async Task<Conversation> CreateConversationAsync(string? title, string idempotencyKey, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?>();
        if (!string.IsNullOrWhiteSpace(title)) body["title"] = title;
        var json = await SendAsync(HttpMethod.Post, "conversations", body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        return json.Prop("conversation") is { } element ? Json.Conversation(element) : Json.Conversation(json);
    }

    // Only the authenticated, current history page contains the resolved chat context.
    internal static bool SupportsCall(JsonElement page, string id) =>
        page.Prop("conversation") is { } chat && chat.Str("id") == id && chat.Str("agent_id") == "tormie"
        && chat.Str("kind") is ("daily" or "topic" or "card")
        && chat.Prop("archived_at") is null && !chat.Bool("is_note_research");

    public async Task<MessagePage> ListMessagesAsync(string conversationId, int limit, string? cursor, CancellationToken ct = default)
    {
        var query = new List<string>
        {
            "conversation_id=" + Uri.EscapeDataString(conversationId),
            "limit=" + limit.ToString(CultureInfo.InvariantCulture)
        };
        if (!string.IsNullOrEmpty(cursor)) query.Add("cursor=" + Uri.EscapeDataString(cursor));
        var json = await SendAsync(HttpMethod.Get, "messages?" + string.Join("&", query), null, null, ct).ConfigureAwait(false);
        var messages = new List<ChatMessage>();
        foreach (var item in json.Items("messages")) messages.Add(Json.Message(item));
        var runs = new List<RunInfo>();
        foreach (var item in json.Items("runs")) runs.Add(Json.Run(item));
        return new MessagePage(messages, json.Str("next_cursor"), runs, SupportsCall(json, conversationId));
    }

    public Task<SendMessageResult> SendMessageAsync(MessageSendInput input, string idempotencyKey, CancellationToken ct = default) =>
        SendCoreAsync("messages", input, idempotencyKey, ct);

    public Task<SendMessageResult> SendMessageOnlyAsync(MessageSendInput input, string idempotencyKey, CancellationToken ct = default) =>
        SendCoreAsync("messages/message-only", input, idempotencyKey, ct);

    private async Task<SendMessageResult> SendCoreAsync(string path, MessageSendInput input, string idempotencyKey, CancellationToken ct)
    {
        var body = new Dictionary<string, object?>
        {
            ["text"] = input.Text,
            ["request_ai"] = input.RequestAi
        };
        if (!string.IsNullOrEmpty(input.Id)) body["id"] = input.Id;
        if (!string.IsNullOrEmpty(input.ConversationId)) body["conversation_id"] = input.ConversationId;
        if (input.Sources.Count > 0)
        {
            var sources = new List<Dictionary<string, object?>>();
            foreach (var source in input.Sources)
            {
                var entry = new Dictionary<string, object?>
                {
                    ["record_id"] = source.RecordId,
                    ["version"] = source.Version
                };
                if (!string.IsNullOrEmpty(source.Quote)) entry["quote"] = source.Quote;
                if (!string.IsNullOrEmpty(source.Coordinate)) entry["coordinate"] = source.Coordinate;
                sources.Add(entry);
            }
            body["sources"] = sources;
        }
        if (input.AcceptWhileReplying) body["accept_while_replying"] = true;

        var json = await SendAsync(HttpMethod.Post, path, body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        var message = json.Prop("message") is { } messageElement ? Json.Message(messageElement) : Json.Message(json);
        var run = json.Prop("run") is { } runElement ? Json.Run(runElement) : null;
        return new SendMessageResult(message, run);
    }

    public async Task<RunInfo> GetRunAsync(string runId, CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "runs/" + Uri.EscapeDataString(runId), null, null, ct).ConfigureAwait(false);
        return json.Prop("run") is { } element ? Json.Run(element) : Json.Run(json);
    }

    public async Task<RunInfo> CancelRunAsync(string runId, CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Post, "runs/" + Uri.EscapeDataString(runId) + "/cancel", new Dictionary<string, object?>(), null, ct).ConfigureAwait(false);
        return json.Prop("run") is { } element ? Json.Run(element) : Json.Run(json);
    }

    public async Task<RunInfo> RetryRunAsync(string runId, CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Post, "runs/" + Uri.EscapeDataString(runId) + "/retry", new Dictionary<string, object?>(), null, ct).ConfigureAwait(false);
        if (json.Prop("run") is { } element) return Json.Run(element);
        if (json.Prop("runs") is { } runs && runs.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in runs.EnumerateArray()) return Json.Run(item);
        }
        return Json.Run(json);
    }

    // --------------------------------------------------------------------- sync

    public async Task<SyncPage> GetSyncAsync(string cursor, int limit, CancellationToken ct = default)
    {
        var path = "sync?cursor=" + Uri.EscapeDataString(cursor ?? "0") + "&limit=" + limit.ToString(CultureInfo.InvariantCulture);
        var json = await SendAsync(HttpMethod.Get, path, null, null, ct).ConfigureAwait(false);
        var changes = new List<SyncChange>();
        foreach (var item in json.Items("changes"))
        {
            changes.Add(new SyncChange(
                item.NullableLong("seq") ?? 0,
                item.Str("entity") ?? string.Empty,
                item.Str("id") ?? string.Empty,
                item.Str("operation") ?? "upsert",
                item.Prop("data")?.Clone() ?? default));
        }
        return new SyncPage(changes, json.Str("cursor", cursor ?? "0"), json.Bool("has_more"), json.Time("server_time", DateTimeOffset.UtcNow));
    }

    // ----------------------------------------------------------------- devices

    public async Task<DevicesSnapshot> GetDevicesAsync(CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "auth/devices", null, null, ct).ConfigureAwait(false);
        var devices = new List<DeviceEntry>();
        foreach (var item in json.Items("devices")) devices.Add(Json.Device(item));
        var recent = new List<DeviceEntry>();
        foreach (var item in json.Items("recent_sign_ins")) recent.Add(Json.Device(item));
        return new DevicesSnapshot(json.Str("user_id", string.Empty), json.Time("server_time", DateTimeOffset.UtcNow), devices, recent);
    }

    public async Task RevokeDeviceAsync(string deviceId, CancellationToken ct = default)
    {
        await SendAsync(HttpMethod.Delete, "auth/devices/" + Uri.EscapeDataString(deviceId), null, null, ct).ConfigureAwait(false);
    }

    public async Task<int> SignOutOtherDevicesAsync(CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Post, "auth/devices/sign-out-others", new Dictionary<string, object?>(), null, ct).ConfigureAwait(false);
        return json.Int("revoked");
    }

    // ------------------------------------------------------------------- places

    public async Task<PlacesSnapshot> GetPlacesAsync(string? recordId = null, CancellationToken ct = default)
    {
        var path = recordId is null ? "places" : "places?record_id=" + Uri.EscapeDataString(recordId);
        var json = await SendAsync(HttpMethod.Get, path, null, null, ct).ConfigureAwait(false);
        return ReadPlaces(json);
    }

    public async Task<PlaceSearchResult> SearchPlacesAsync(string query, string? recordId = null, bool discover = false, bool savedOnly = false, CancellationToken ct = default)
    {
        var path = "places/search?q=" + Uri.EscapeDataString(query);
        if (!string.IsNullOrEmpty(recordId) && !discover && !savedOnly) path += "&record_id=" + Uri.EscapeDataString(recordId);
        if (savedOnly) path += "&saved=1";
        else if (discover) path += "&discover=1";
        var json = await SendAsync(HttpMethod.Get, path, null, null, ct).ConfigureAwait(false);
        return new PlaceSearchResult(json.Items("places").Select(ReadPlace).ToArray(),
            json.Bool("discovery_available"), json.Bool("discovery_unavailable"));
    }

    public async Task<PlacesSnapshot> SetNotePlaceAsync(string recordId, string role, string? selectionToken, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?> { ["role"] = role, ["selection_token"] = selectionToken };
        var path = "records/" + Uri.EscapeDataString(recordId) + "/places";
        var json = await SendAsync(HttpMethod.Put, path, body, null, ct).ConfigureAwait(false);
        return ReadPlaces(json);
    }

    private static PlacesSnapshot ReadPlaces(JsonElement json) => new(
        json.Items("places").Select(item => new PlaceGroup(ReadPlace(item), item.Items("notes").Select(ReadPlaceNote).ToArray())).ToArray(),
        json.Items("unlocated").Select(ReadPlaceNote).ToArray());

    private static NotePlace ReadPlace(JsonElement item) => new(
        item.Str("id", string.Empty), item.Str("label", string.Empty), item.Str("detail", string.Empty), item.Strings("aliases"),
        ReadCoordinate(item, "latitude"), ReadCoordinate(item, "longitude"), item.Str("precision", "area"),
        item.Str("category", string.Empty), item.Str("selection_token"));

    private static double? ReadCoordinate(JsonElement item, string field) =>
        item.Prop(field) is { ValueKind: JsonValueKind.Number } property && property.TryGetDouble(out var value) ? value : null;

    private static PlaceNoteReference ReadPlaceNote(JsonElement item) => new(
        item.Str("id", string.Empty), item.Str("title", string.Empty), item.Time("captured_at"),
        item.Str("kind", "text"), item.Str("role"));

    // ------------------------------------------------------------------- panels

    public async Task<PanelsSnapshot> GetPanelsAsync(CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "panels", null, null, ct).ConfigureAwait(false);
        var panels = new List<PanelSummary>();
        foreach (var item in json.Items("panels")) panels.Add(Json.PanelSummary(item));
        return new PanelsSnapshot(panels, json.Prop("settings")?.Clone() ?? default, json.Prop("pending")?.Clone() ?? default);
    }

    public async Task<PanelDetail> GetPanelAsync(string panelId, CancellationToken ct = default)
    {
        var json = await SendAsync(HttpMethod.Get, "panels/" + Uri.EscapeDataString(panelId), null, null, ct).ConfigureAwait(false);
        return ReadPanelDetail(json, panelId);
    }

    public async Task<PanelDetail> CreatePanelItemAsync(string panelId, string title, string text, string idempotencyKey, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?> { ["title"] = title, ["text"] = text };
        var json = await SendAsync(HttpMethod.Post, "panels/" + Uri.EscapeDataString(panelId) + "/items", body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        return ReadPanelDetail(json, panelId);
    }

    public async Task<PanelDetail> UpdatePanelItemStatusAsync(string panelId, string itemId, string status, long expectedRevision, string idempotencyKey, CancellationToken ct = default)
    {
        var body = new Dictionary<string, object?> { ["status"] = status, ["expected_revision"] = expectedRevision };
        var path = "panels/" + Uri.EscapeDataString(panelId) + "/items/" + Uri.EscapeDataString(itemId);
        var json = await SendAsync(HttpMethod.Patch, path, body, Idempotency(idempotencyKey), ct).ConfigureAwait(false);
        return ReadPanelDetail(json, panelId);
    }

    private static PanelDetail ReadPanelDetail(JsonElement json, string panelId)
    {
        var panel = json.Prop("panel") is { } panelElement ? Json.PanelSummary(panelElement) : new PanelSummary(panelId, string.Empty, "board", DateTimeOffset.UtcNow);
        var items = new List<PanelItem>();
        foreach (var item in json.Items("items")) items.Add(Json.PanelItem(item));
        return new PanelDetail(panel, items);
    }

    // ------------------------------------------------------------------ plumbing

    private static Dictionary<string, string> Idempotency(string key)
    {
        if (string.IsNullOrWhiteSpace(key)) throw new ArgumentException("A stable Idempotency-Key is required.", nameof(key));
        return new Dictionary<string, string> { ["Idempotency-Key"] = key };
    }

    private void ApplyHeaders(HttpRequestMessage request)
    {
        if (_session?.AccessToken is { Length: > 0 } token)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
        if (_session?.User is { Id.Length: > 0 } user)
        {
            request.Headers.TryAddWithoutValidation("X-Tormie-User-ID", user.Id);
        }
    }

    private async Task<JsonElement> SendAsync(HttpMethod method, string path, object? body, IDictionary<string, string>? headers, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, path);
        if (body is not null)
        {
            var payload = JsonSerializer.Serialize(body, SerializerOptions);
            request.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        }
        if (headers is not null)
        {
            foreach (var header in headers) request.Headers.TryAddWithoutValidation(header.Key, header.Value);
        }
        return await SendAsync(request, ct).ConfigureAwait(false);
    }

    private async Task<JsonElement> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        ApplyHeaders(request);
        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException or IOException)
        {
            throw ApiException.Transport(error.Message, error);
        }

        using (response)
        {
            var body = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode) throw ToApiException(response.StatusCode, body);
            if (string.IsNullOrWhiteSpace(body)) return default;
            try
            {
                using var document = JsonDocument.Parse(body);
                return document.RootElement.Clone();
            }
            catch (JsonException error)
            {
                throw new ApiException((int)response.StatusCode, "invalid_response", "The service returned a response this client could not read.", false, null, error.Message);
            }
        }
    }

    private static ApiException ToApiException(HttpStatusCode status, string body)
    {
        string code = "http_" + (int)status;
        string message = string.IsNullOrWhiteSpace(body) ? status.ToString() : body;
        bool retryable = (int)status is >= 500 or 429 or 408;
        string? requestId = null;
        try
        {
            if (!string.IsNullOrWhiteSpace(body))
            {
                using var document = JsonDocument.Parse(body);
                var root = document.RootElement;
                if (root.Prop("error") is { } error)
                {
                    code = error.Str("code", code);
                    message = error.Str("message", message);
                    retryable = error.Bool("retryable", retryable);
                }
                requestId = root.Str("request_id");
            }
        }
        catch (JsonException)
        {
            // Keep the raw body as the message; the code stays the HTTP status.
        }
        return new ApiException((int)status, code, message, retryable, requestId, body);
    }

    public void Dispose()
    {
        if (_ownsHttp) _http.Dispose();
    }
}

public interface ITormieApiClientFactory
{
    ITormieApiClient Create(string origin);
}

public sealed class TormieApiClientFactory : ITormieApiClientFactory
{
    private readonly Func<string, HttpClient>? _httpFactory;

    public TormieApiClientFactory(Func<string, HttpClient>? httpFactory = null) => _httpFactory = httpFactory;

    public ITormieApiClient Create(string origin) =>
        new TormieApiClient(origin, _httpFactory?.Invoke(origin));
}
