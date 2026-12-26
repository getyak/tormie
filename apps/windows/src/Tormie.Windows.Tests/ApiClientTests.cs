using System;
using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Transport;
using Xunit;

namespace Tormie.Windows.Tests;

public sealed class ApiClientTests
{
    private static TormieApiClient Client(Func<HttpRequestMessage, HttpResponseMessage> respond, out StubHandler handler)
    {
        handler = new StubHandler(respond);
        return new TormieApiClient("http://127.0.0.1:4173", new HttpClient(handler));
    }

    [Fact]
    public async Task Config_tolerates_unknown_additive_fields()
    {
        var client = Client(_ => StubHandler.Json(HttpStatusCode.OK, """
        {"product":"Tormie","auth":{"mode":"server","providers":{"email":true},"identity_linking":true,"identity_policy":"email-scoped-v1"},
         "capabilities":{"sync":true,"exact_record_versions":true,"future_flag":true},"limits":{"record_page":100,"message_page":100,"trash_retention_days":7},
         "api_version":"1","unknown_top_level":{"nested":true}}
        """), out _);

        var config = await client.GetConfigAsync();

        Assert.Equal("Tormie", config.Product);
        Assert.True(config.Capabilities.Has("exact_record_versions"));
        Assert.True(config.Capabilities.Has("future_flag"));
        Assert.False(config.Capabilities.Has("spaces_panel"));
        Assert.Equal(100, config.Limits.RecordPage);
        Assert.Equal(7, config.Limits.TrashRetentionDays);
    }

    [Fact]
    public async Task Session_binds_the_expected_owner_and_bearer()
    {
        var client = Client(request =>
        {
            Assert.Equal("Bearer token-1", request.Headers.Authorization?.ToString());
            Assert.Equal("11111111-1111-4111-8111-111111111111", string.Join(",", request.Headers.GetValues("X-Tormie-User-ID")));
            return StubHandler.Json(HttpStatusCode.OK, """{"records":[],"next_cursor":null,"total":0,"server_time":"2026-12-05T10:00:00.000Z","sort_scope":"newest"}""");
        }, out var handler);

        client.Bind(new SessionInfo(new SessionUser("11111111-1111-4111-8111-111111111111", "a@example.test", new[] { "email" }), DateTimeOffset.UtcNow.AddDays(1), "http://127.0.0.1:4173", "token-1", 0));

        await client.ListNotesAsync(new NoteListQuery(60, null, "hello"));
        Assert.Single(handler.Requests);
    }

    [Fact]
    public async Task Version_conflict_is_typed_and_not_retryable()
    {
        var client = Client(_ => StubHandler.Json(HttpStatusCode.Conflict, """
        {"error":{"code":"version_conflict","message":"This note changed elsewhere.","retryable":false},"request_id":"req-9"}
        """), out _);

        var failure = await Assert.ThrowsAsync<ApiException>(() => client.UpdateNoteAsync("record-1", new NoteUpdateInput("text", 1, null, null, null, null), "key-1"));

        Assert.True(failure.IsConflict);
        Assert.True(failure.IsVersionConflict);
        Assert.False(failure.Retryable);
        Assert.Equal("req-9", failure.RequestId);
    }

    [Fact]
    public async Task Unauthorized_is_typed()
    {
        var client = Client(_ => StubHandler.Json(HttpStatusCode.Unauthorized, """
        {"error":{"code":"unauthorized","message":"Sign in to continue.","retryable":false}}
        """), out _);

        var failure = await Assert.ThrowsAsync<ApiException>(() => client.GetSessionAsync());
        Assert.True(failure.IsUnauthorized);
        Assert.True(failure.IsTerminal);
    }

    [Fact]
    public async Task Clearing_a_place_sends_an_explicit_null_and_keeps_the_other_role()
    {
        var client = Client(request =>
        {
            Assert.Equal(HttpMethod.Put, request.Method);
            Assert.Equal("/api/v1/records/sample-note/places", request.RequestUri?.AbsolutePath);
            using var body = request.Content!.ReadAsStream();
            using var payload = JsonDocument.Parse(body);
            Assert.Equal("captured", payload.RootElement.GetProperty("role").GetString());
            Assert.Equal(JsonValueKind.Null, payload.RootElement.GetProperty("selection_token").ValueKind);
            return StubHandler.Json(HttpStatusCode.OK, """
            {"places":[{"id":"area","label":"Sample district","detail":"Sample city","category":"District","precision":"area",
             "aliases":["District"],"latitude":0,"longitude":1,"notes":[{"id":"sample-note","title":"Sample","role":"mentioned"}]}],"unlocated":[]}
            """);
        }, out _);

        var group = Assert.Single((await client.SetNotePlaceAsync("sample-note", "captured", null)).Places);

        Assert.Equal(0d, group.Place.Latitude);
        Assert.Equal("mentioned", Assert.Single(group.Notes).Role);
    }

    [Fact]
    public async Task Discovering_a_place_sends_only_the_typed_query()
    {
        var client = Client(request =>
        {
            Assert.Equal("/api/v1/places/search?q=O%27Fallon&discover=1", request.RequestUri?.PathAndQuery);
            return StubHandler.Json(HttpStatusCode.OK, """{"places":[],"discovery_available":true,"discovery_unavailable":true}""");
        }, out _);

        var result = await client.SearchPlacesAsync("O'Fallon", "private-note-id", discover: true);

        Assert.True(result.DiscoveryAvailable);
        Assert.True(result.DiscoveryUnavailable);
    }

    [Fact]
    public async Task Writes_send_a_stable_idempotency_key()
    {
        var client = Client(_ => StubHandler.Json(HttpStatusCode.OK, """{"record":{"id":"r1","version":1,"text":"t","kind":"text","created_at":"2026-12-05T10:00:00.000Z","updated_at":"2026-12-05T10:00:00.000Z","captured_at":"2026-12-05T10:00:00.000Z","tags":[],"assets":[],"meta":{"schema_version":1}},"feedback":{"status":"not_requested"}}"""), out var handler);

        await client.CreateNoteAsync(new NoteCreateInput("r1", "t", "text", DateTimeOffset.UtcNow, Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null), "note.create:r1");

        Assert.Equal("note.create:r1", string.Join(",", handler.Requests[0].Headers.GetValues("Idempotency-Key")));
    }

    [Fact]
    public async Task Voice_note_saves_corrected_text_and_original_in_a_single_write()
    {
        var client = Client(request =>
        {
            using var json = JsonDocument.Parse(request.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            var body = json.RootElement;
            Assert.Equal("a1", body.GetProperty("assets")[0].GetString());
            var meta = body.GetProperty("meta");
            Assert.Equal("derived_transcript", meta.GetProperty("text_layer").GetString());
            var transcript = meta.GetProperty("transcript");
            Assert.Equal("a1", transcript.GetProperty("original_asset_id").GetString());
            Assert.Equal("corrected", transcript.GetProperty("text").GetString());
            Assert.True(transcript.GetProperty("edited").GetBoolean());
            return StubHandler.Json(HttpStatusCode.OK, """{"record":{"id":"r1","version":1,"text":"corrected","kind":"audio","created_at":"2026-12-05T10:00:00.000Z","updated_at":"2026-12-05T10:00:00.000Z","captured_at":"2026-12-05T10:00:00.000Z","tags":[],"assets":[],"meta":{"schema_version":1}}}""");
        }, out var handler);
        await client.CreateNoteAsync(new NoteCreateInput("r1", "corrected", "audio", DateTimeOffset.UtcNow,
            Array.Empty<string>(), new[] { "a1" }, "windows", "UTC", null, "a1", true), "note.create:r1");
        Assert.Single(handler.Requests);
    }

    [Fact]
    public async Task Record_shape_is_read_including_deleted_state()
    {
        var client = Client(_ => StubHandler.Json(HttpStatusCode.OK, """
        {"record":{"id":"r2","user_id":"u","text":"原文","kind":"text","created_at":"2026-12-05T10:00:00.000Z","updated_at":"2026-12-05T11:00:00.000Z",
         "captured_at":"2026-12-05T09:00:00.000Z","version":4,"tags":["#Work/Project"],
         "assets":[{"id":"a1","sha256":"abc","filename":"图.png","mime_type":"image/png","size_bytes":12,"url":"/api/v1/assets/a1"}],
         "meta":{"schema_version":1,"source":"web","source_hash":"sha","timezone":"Asia/Shanghai"},"deleted_at":"2026-12-05T12:00:00.000Z"},"versions":[4,3,2]}
        """), out _);

        var (record, versions) = await client.GetNoteAsync("r2");

        Assert.Equal("原文", record.Text);
        Assert.Equal(4, record.Version);
        Assert.Equal(new[] { "#Work/Project" }, record.Tags);
        Assert.Single(record.Assets);
        Assert.Equal("图.png", record.Assets[0].Filename);
        Assert.True(record.IsDeleted);
        Assert.Equal(new[] { 4, 3, 2 }, versions);
        Assert.Equal("Asia/Shanghai", record.Meta.Timezone);
    }

    [Fact]
    public async Task Historical_restore_sends_only_the_reviewed_timestamp_and_preserves_legacy_retries()
    {
        string? body = null;
        var client = Client(request =>
        {
            body = request.Content!.ReadAsStringAsync().GetAwaiter().GetResult();
            return StubHandler.Json(HttpStatusCode.OK, """{"record":{"id":"r2","version":3,"text":"first","kind":"text","tags":[],"assets":[],"meta":{"schema_version":1}}}""");
        }, out _);
        var stamp = DateTimeOffset.Parse("2026-12-05T17:45:01.211Z", CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);
        await client.RestoreTextAsync("r2", 1, 2, "restore-stamped", stamp);
        using var current = JsonDocument.Parse(body!);
        Assert.Equal("2026-12-05T17:45:01.211Z", current.RootElement.GetProperty("expected_updated_at").GetString());
        Assert.Equal(1, current.RootElement.GetProperty("restore_text_from_version").GetInt32());
        Assert.Equal(2, current.RootElement.GetProperty("expected_version").GetInt32());
        await client.RestoreTextAsync("r2", 1, 2, "restore-legacy");
        using var legacy = JsonDocument.Parse(body!);
        Assert.False(legacy.RootElement.TryGetProperty("expected_updated_at", out _));
    }

    [Fact]
    public async Task Restore_sends_the_deletion_token_in_the_service_spelling()
    {
        string? body = null;
        var client = Client(request =>
        {
            body = request.Content!.ReadAsStringAsync().GetAwaiter().GetResult();
            return StubHandler.Json(HttpStatusCode.OK, """{"restored":true,"record":{"id":"r2","version":3,"text":"t","kind":"text","created_at":"2026-12-05T10:00:00.000Z","updated_at":"2026-12-05T11:00:00.000Z","captured_at":"2026-12-05T09:00:00.000Z","tags":[],"assets":[],"meta":{"schema_version":1}},"sync_seq":9}""");
        }, out _);

        // A local clock carries ticks the service never stored; the token must still match its stamp.
        var deletedAt = DateTimeOffset.Parse("2026-12-05T17:45:01.211Z", CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind).AddTicks(4213);
        await client.RestoreNoteAsync("r2", deletedAt, "note.restore:r2");

        Assert.NotNull(body);
        using var document = JsonDocument.Parse(body!);
        var token = document.RootElement.GetProperty("expected_deleted_at").GetString();
        Assert.Equal("2026-12-05T17:45:01.211Z", token);
        // The service only accepts a token whose own toISOString() round-trips to itself.
        Assert.Matches(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$", token);
    }

    [Fact]
    public async Task Transport_failure_is_retryable_and_not_terminal()
    {
        var client = Client(_ => throw new HttpRequestException("connection refused"), out _);
        var failure = await Assert.ThrowsAsync<ApiException>(() => client.GetConfigAsync());
        Assert.Equal(0, failure.Status);
        Assert.True(failure.Retryable);
        Assert.False(failure.IsTerminal);
    }
}
