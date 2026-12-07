using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Storage;
using Tormie.Windows.Core.Transport;
using Tormie.Windows.Core.Workspace;
using Xunit;

namespace Tormie.Windows.Tests;

/// <summary>
/// Contract lane: the real client transport and controller against the real
/// account service started by apps/windows/eval/start-fixture.mjs. These tests
/// are skipped when no fixture data root is configured.
/// </summary>
public sealed class ServiceContractTests
{
    private static readonly string? DataRoot = Environment.GetEnvironmentVariable("TORMIE_EVAL_DATA_DIR");

    private static bool Available(out Fixture fixture)
    {
        fixture = default!;
        var root = DataRoot ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "tormie-win-eval", "fixture-acceptance");
        var credentials = Path.Combine(root, "fixture-credentials.json");
        if (!File.Exists(credentials)) return false;
        fixture = Fixture.Load(root, credentials);
        return true;
    }

    public sealed record FixtureAccount(string Alias, string Email, string Password, string UserId, string Origin, string AccessToken);

    public sealed class Fixture
    {
        public required string Root { get; init; }
        public required string ControlOrigin { get; init; }
        public required string ControlToken { get; init; }
        public required IReadOnlyList<FixtureAccount> Accounts { get; init; }
        public required string PrimaryOrigin { get; init; }

        public FixtureAccount A => Accounts.First(account => account.Alias == "A");
        public FixtureAccount B => Accounts.First(account => account.Alias == "B");

        public static Fixture Load(string root, string credentialsPath)
        {
            using var document = JsonDocument.Parse(File.ReadAllText(credentialsPath));
            var rootElement = document.RootElement;
            var control = rootElement.GetProperty("control");
            var accounts = new List<FixtureAccount>();
            foreach (var account in rootElement.GetProperty("accounts").EnumerateArray())
            {
                accounts.Add(new FixtureAccount(
                    account.GetProperty("alias").GetString()!,
                    account.GetProperty("email").GetString()!,
                    account.GetProperty("password").GetString()!,
                    account.GetProperty("user_id").GetString()!,
                    account.GetProperty("origin").GetString()!,
                    account.GetProperty("access_token").GetString()!));
            }
            return new Fixture
            {
                Root = root,
                ControlOrigin = control.GetProperty("origin").GetString()!,
                ControlToken = control.GetProperty("token").GetString()!,
                Accounts = accounts,
                PrimaryOrigin = accounts.First(account => account.Alias == "A").Origin
            };
        }

        public async Task<JsonElement> ControlAsync(HttpMethod method, string path, object? body = null)
        {
            using var http = new HttpClient();
            using var request = new HttpRequestMessage(method, ControlOrigin + path);
            request.Headers.TryAddWithoutValidation("X-Fixture-Token", ControlToken);
            if (body is not null)
            {
                request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
            }
            using var response = await http.SendAsync(request);
            var text = await response.Content.ReadAsStringAsync();
            return string.IsNullOrWhiteSpace(text) ? default : JsonDocument.Parse(text).RootElement.Clone();
        }

        public TormieApiClient Client() => new(PrimaryOrigin);

        public async Task<TormieApiClient> SignedInClientAsync(FixtureAccount account)
        {
            var client = new TormieApiClient(account.Origin);
            var session = await client.SignInAsync(account.Email, account.Password);
            client.Bind(session);
            return client;
        }
    }

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly Dictionary<string, TormieApiClient> SharedClients = new(StringComparer.Ordinal);

    /// <summary>
    /// One verified session per alias for the whole run. Re-signing in for every
    /// case would trip the service's sign-in rate limit instead of testing the client.
    /// </summary>
    private static async Task<TormieApiClient> SharedClientAsync(string alias)
    {
        await Gate.WaitAsync();
        try
        {
            if (SharedClients.TryGetValue(alias, out var existing)) return existing;
            if (!Available(out var fixture)) throw new InvalidOperationException("No fixture is configured.");
            var account = fixture.Accounts.First(item => item.Alias == alias);
            var client = new TormieApiClient(account.Origin);
            var session = await client.SignInAsync(account.Email, account.Password);
            client.Bind(session);
            SharedClients[alias] = client;
            return client;
        }
        finally
        {
            Gate.Release();
        }
    }

    private static string UniqueText(string prefix) =>
        prefix + " " + Guid.NewGuid().ToString("N") + " 中文 🙂 e\u0301";

    [Fact]
    public async Task Config_advertises_the_capabilities_the_client_relies_on()
    {
        if (!Available(out var fixture)) return;
        var config = await fixture.Client().GetConfigAsync();
        Assert.Equal("Tormie", config.Product);
        Assert.True(config.Capabilities.Has("sync"));
        Assert.True(config.Capabilities.Has("exact_record_versions"));
        Assert.True(config.Capabilities.Has("message_only_chat"));
        Assert.Equal(fixture.PrimaryOrigin, config.Origin);
        Assert.True(config.Auth.Providers.TryGetValue("email", out var email) && email);
        Assert.Equal("email-scoped-v1", config.Auth.IdentityPolicy);
    }

    [Fact]
    public async Task Native_sign_in_returns_a_verified_session_and_discovery_agrees()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        Assert.NotNull(client.BoundSession);
        Assert.Equal(fixture.A.UserId, client.BoundSession!.User!.Id);
        Assert.False(string.IsNullOrEmpty(client.BoundSession.AccessToken));

        var discovered = await client.GetSessionAsync();
        Assert.Equal(fixture.A.UserId, discovered.User!.Id);
    }

    [Fact]
    public async Task Wrong_password_is_rejected_without_opening_a_session()
    {
        if (!Available(out var fixture)) return;
        var client = fixture.Client();
        var unknownEmail = "nobody-" + Guid.NewGuid().ToString("N") + "@fixture.invalid";
        var failure = await Assert.ThrowsAsync<ApiException>(() => client.SignInAsync(unknownEmail, "not-the-password"));
        Assert.True(failure.Status is 400 or 401 or 403 or 404, "unexpected status " + failure.Status);
        Assert.Null(client.BoundSession);
    }

    [Fact]
    public async Task Create_note_preserves_the_exact_original_and_replays_to_one_record()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var text = UniqueText("contract-original");
        var key = "contract.create:" + Guid.NewGuid().ToString("N");
        var id = Guid.NewGuid().ToString();
        var capturedAt = new DateTimeOffset(2026, 12, 5, 8, 30, 0, TimeSpan.Zero);
        var input = new NoteCreateInput(id, text, "text", capturedAt, Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null);

        var (created, feedback) = await client.CreateNoteAsync(input, key);
        Assert.Equal(id, created.Id);
        Assert.Equal(text, created.Text);
        Assert.Equal("not_requested", feedback);

        // A replay must be byte-identical: the service binds the key to the payload.
        var (replayed, _) = await client.CreateNoteAsync(input, key);
        Assert.Equal(created.Id, replayed.Id);

        var (read, _) = await client.GetNoteAsync(created.Id);
        Assert.Equal(text, read.Text);
        Assert.Equal(created.CapturedAt.ToUnixTimeSeconds(), read.CapturedAt.ToUnixTimeSeconds());
    }

    [Fact]
    public async Task Lost_acknowledgement_replay_creates_exactly_one_record()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var text = UniqueText("lost-ack");
        var key = "contract.drop:" + Guid.NewGuid().ToString("N");
        var id = Guid.NewGuid().ToString();
        var input = new NoteCreateInput(id, text, "text", new DateTimeOffset(2026, 12, 5, 9, 0, 0, TimeSpan.Zero), Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null);

        await fixture.ControlAsync(HttpMethod.Post, "/control/drop", new { method = "POST", path = "/api/v1/records", count = 1 });

        await Assert.ThrowsAsync<ApiException>(() => client.CreateNoteAsync(input, key));

        // The service committed; an independent read proves durability.
        var (committed, _) = await client.GetNoteAsync(id);
        Assert.Equal(text, committed.Text);

        // Replaying the same key and payload returns the original receipt.
        var (replayed, _) = await client.CreateNoteAsync(input, key);
        Assert.Equal(id, replayed.Id);
    }

    [Fact]
    public async Task Versions_are_immutable_and_an_exact_snapshot_can_be_reopened()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var v1Text = UniqueText("version-one");
        var v2Text = UniqueText("version-two");
        var id = Guid.NewGuid().ToString();

        var (created, _) = await client.CreateNoteAsync(new NoteCreateInput(id, v1Text, "text", DateTimeOffset.UtcNow, Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null), "contract.v1:" + id);
        var updated = await client.UpdateNoteAsync(created.Id, new NoteUpdateInput(v2Text, 1, null, null, null, null), "contract.v2:" + id);

        Assert.Equal(2, updated.Version);
        Assert.Equal(v2Text, updated.Text);

        var snapshot = await client.GetVersionAsync(created.Id, 1);
        Assert.Equal(v1Text, snapshot.Record.Text);

        var versions = await client.GetVersionsAsync(created.Id);
        Assert.Contains(1, versions.Versions);
        Assert.Contains(2, versions.Versions);

        var stale = await Assert.ThrowsAsync<ApiException>(() => client.UpdateNoteAsync(created.Id, new NoteUpdateInput("stale", 1, null, null, null, null), "contract.stale:" + id));
        Assert.True(stale.IsConflict);
    }

    [Fact]
    public async Task Text_restoration_creates_a_new_version_with_the_earlier_wording()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var id = Guid.NewGuid().ToString();
        var original = UniqueText("restore-source");
        var edited = UniqueText("restore-edited");

        var (created, _) = await client.CreateNoteAsync(new NoteCreateInput(id, original, "text", DateTimeOffset.UtcNow, Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null), "contract.restore.create:" + id);
        var updated = await client.UpdateNoteAsync(created.Id, new NoteUpdateInput(edited, 1, null, null, null, null), "contract.restore.edit:" + id);

        var restored = await client.RestoreTextAsync(created.Id, 1, updated.Version, "contract.restore.apply:" + id);
        Assert.Equal(original, restored.Text);
        Assert.True(restored.Version > updated.Version);
    }

    [Fact]
    public async Task Asset_upload_keeps_name_hash_and_can_be_appended_to_a_note()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var bytes = Encoding.UTF8.GetBytes("synthetic attachment " + Guid.NewGuid().ToString("N"));
        var sha = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        await using var stream = new MemoryStream(bytes);

        var asset = await client.UploadAssetAsync(new AssetUpload("附件.txt", "text/plain", stream, sha, null));
        Assert.Equal(sha, asset.Sha256);
        Assert.Equal("附件.txt", asset.Filename);

        var id = Guid.NewGuid().ToString();
        var (created, _) = await client.CreateNoteAsync(new NoteCreateInput(id, UniqueText("with-asset"), "text", DateTimeOffset.UtcNow, Array.Empty<string>(), new[] { asset.Id }, "windows", "UTC", null), "contract.asset:" + id);
        Assert.Contains(created.Assets, item => item.Id == asset.Id);
    }

    [Fact]
    public async Task Sync_cursor_delivers_committed_changes()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var id = Guid.NewGuid().ToString();
        await client.CreateNoteAsync(new NoteCreateInput(id, UniqueText("sync-change"), "text", DateTimeOffset.UtcNow, Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null), "contract.sync:" + id);

        // Walk the committed feed from the beginning; the new original must appear exactly once.
        var cursor = "0";
        var seen = 0;
        for (var page = 0; page < 20; page++)
        {
            var batch = await client.GetSyncAsync(cursor, 100);
            seen += batch.Changes.Count(change => change.Id == id && change.Entity == "record");
            cursor = batch.Cursor;
            if (!batch.HasMore) break;
        }
        Assert.Equal(1, seen);
    }

    [Fact]
    public async Task Chat_reply_cites_the_exact_source_and_message_only_stays_bounded()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var id = Guid.NewGuid().ToString();
        var text = UniqueText("chat-source");
        var (created, _) = await client.CreateNoteAsync(new NoteCreateInput(id, text, "text", DateTimeOffset.UtcNow, Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null), "contract.chat:" + id);

        var conversation = await client.GetPrimaryConversationAsync();

        var send = await client.SendMessageAsync(new MessageSendInput(Guid.NewGuid().ToString(), conversation.Id, "请引用这条原文", new[] { new MessageSource(created.Id, 1, text, "original_text") }), "contract.chat.send:" + id);
        Assert.NotNull(send.Run);

        RunInfo run = send.Run!;
        for (var attempt = 0; attempt < 40 && run.Status is "pending" or "running"; attempt++)
        {
            await Task.Delay(250);
            run = await client.GetRunAsync(run.Id);
        }
        Assert.Equal("complete", run.Status);

        var messages = await client.ListMessagesAsync(conversation.Id, 60, null);
        var reply = messages.Messages.LastOrDefault(message => message.Role == "assistant");
        Assert.NotNull(reply);
        Assert.Contains(reply!.Sources, source => source.RecordId == created.Id && source.Version == 1);

        var messageOnly = await client.SendMessageOnlyAsync(new MessageSendInput(Guid.NewGuid().ToString(), conversation.Id, "只发这一句", Array.Empty<MessageSource>()), "contract.chat.only:" + id);
        Assert.Equal("message_only", messageOnly.Run!.ContextMode);
    }

    [Fact]
    public async Task Another_account_cannot_read_or_write_the_owner_workspace()
    {
        if (!Available(out var fixture)) return;
        var owner = await SharedClientAsync("A");
        var id = Guid.NewGuid().ToString();
        var (created, _) = await owner.CreateNoteAsync(new NoteCreateInput(id, UniqueText("isolation"), "text", DateTimeOffset.UtcNow, Array.Empty<string>(), Array.Empty<string>(), "windows", "UTC", null), "contract.isolation:" + id);

        var other = await SharedClientAsync("B");
        var denied = await Assert.ThrowsAsync<ApiException>(() => other.GetNoteAsync(created.Id));
        Assert.True(denied.Status is 403 or 404);

        // A bearer client that claims the wrong expected owner is rejected.
        using var http = new HttpClient { BaseAddress = new Uri(fixture.PrimaryOrigin + "/api/v1/") };
        using var request = new HttpRequestMessage(HttpMethod.Get, "records/" + created.Id);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", fixture.A.AccessToken);
        request.Headers.TryAddWithoutValidation("X-Tormie-User-ID", fixture.B.UserId);
        using var response = await http.SendAsync(request);
        Assert.Equal(409, (int)response.StatusCode);
    }

    [Fact]
    public async Task Devices_list_shows_this_native_session()
    {
        if (!Available(out var fixture)) return;
        var client = await SharedClientAsync("A");
        var devices = await client.GetDevicesAsync();
        Assert.Equal(fixture.A.UserId, devices.UserId);
        Assert.Contains(devices.Devices, device => device.Current);
    }

    [Fact]
    public async Task Offline_capture_survives_a_cut_and_arrives_exactly_once()
    {
        if (!Available(out var fixture)) return;
        var directory = new TempDirectory();
        using (directory)
        {
            var fileSystem = new WorkspaceFileSystem(Path.Combine(directory.Path, "workspaces"));
            var controller = new WorkspaceController(
                new TormieApiClientFactory(),
                new InMemoryVault(),
                new FileSessionStore(Path.Combine(directory.Path, "session.json")),
                new SqliteLocalStoreFactory(fileSystem),
                fileSystem,
                new SystemClock(),
                new DelegateLogSink((_, _) => { }));
            controller.SetSyncInterval(TimeSpan.FromHours(1));
            await using (controller)
            {
                var outcome = await controller.SignInAsync(fixture.PrimaryOrigin, fixture.A.Email, fixture.A.Password);
                Assert.True(outcome.Success, outcome.Message);

                await fixture.ControlAsync(HttpMethod.Post, "/control/cut");
                var text = UniqueText("offline-capture");
                var commit = await controller.CommitNoteAsync(new Draft("note:new", DraftKind.Note, text, Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
                Assert.Equal(SaveStage.PendingSync, commit.Stage);

                await fixture.ControlAsync(HttpMethod.Post, "/control/restore");
                var sync = await controller.SyncNowAsync();
                Assert.True(sync.Applied, sync.Error);
                Assert.Equal(0, sync.PendingAfter);

                var client = await SharedClientAsync("A");
                var (record, _) = await client.GetNoteAsync(commit.LocalId);
                Assert.Equal(text, record.Text);
            }
        }
    }
}
