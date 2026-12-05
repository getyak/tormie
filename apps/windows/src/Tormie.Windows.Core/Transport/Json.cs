using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.Json;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.Core.Transport;

/// <summary>Tolerant readers for the service's JSON. Unknown additive fields are ignored.</summary>
internal static class Json
{
    public static JsonElement? Prop(this JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object) return null;
        return element.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? value : null;
    }

    public static string? Str(this JsonElement element, string name) => element.Prop(name)?.GetString();

    public static string Str(this JsonElement element, string name, string fallback) => element.Str(name) ?? fallback;

    public static int Int(this JsonElement element, string name, int fallback = 0)
    {
        var value = element.Prop(name);
        if (value is null) return fallback;
        return value.Value.ValueKind switch
        {
            JsonValueKind.Number => value.Value.TryGetInt32(out var number) ? number : fallback,
            JsonValueKind.String => int.TryParse(value.Value.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) ? parsed : fallback,
            _ => fallback
        };
    }

    public static int? NullableInt(this JsonElement element, string name)
    {
        var value = element.Prop(name);
        if (value is null) return null;
        return value.Value.ValueKind switch
        {
            JsonValueKind.Number => value.Value.TryGetInt32(out var number) ? number : null,
            JsonValueKind.String => int.TryParse(value.Value.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) ? parsed : null,
            _ => null
        };
    }

    public static long? NullableLong(this JsonElement element, string name)
    {
        var value = element.Prop(name);
        if (value is null) return null;
        return value.Value.ValueKind switch
        {
            JsonValueKind.Number => value.Value.TryGetInt64(out var number) ? number : null,
            JsonValueKind.String => long.TryParse(value.Value.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) ? parsed : null,
            _ => null
        };
    }

    public static bool Bool(this JsonElement element, string name, bool fallback = false)
    {
        var value = element.Prop(name);
        if (value is null) return fallback;
        return value.Value.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            JsonValueKind.String => bool.TryParse(value.Value.GetString(), out var parsed) ? parsed : fallback,
            JsonValueKind.Number => value.Value.TryGetInt32(out var number) && number != 0,
            _ => fallback
        };
    }

    public static DateTimeOffset? Time(this JsonElement element, string name)
    {
        var raw = element.Str(name);
        if (string.IsNullOrWhiteSpace(raw)) return null;
        return DateTimeOffset.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind | DateTimeStyles.AssumeUniversal, out var value)
            ? value
            : null;
    }

    public static DateTimeOffset Time(this JsonElement element, string name, DateTimeOffset fallback) => element.Time(name) ?? fallback;

    public static IReadOnlyList<string> Strings(this JsonElement element, string name)
    {
        var value = element.Prop(name);
        if (value is null || value.Value.ValueKind != JsonValueKind.Array) return Array.Empty<string>();
        var list = new List<string>();
        foreach (var item in value.Value.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.String)
            {
                var text = item.GetString();
                if (text is not null) list.Add(text);
            }
        }
        return list;
    }

    public static IReadOnlyList<JsonElement> Items(this JsonElement element, string name)
    {
        var value = element.Prop(name);
        if (value is null || value.Value.ValueKind != JsonValueKind.Array) return Array.Empty<JsonElement>();
        var list = new List<JsonElement>();
        foreach (var item in value.Value.EnumerateArray()) list.Add(item.Clone());
        return list;
    }

    public static IReadOnlyList<int> Ints(this JsonElement element, string name)
    {
        var list = new List<int>();
        foreach (var item in element.Items(name))
        {
            switch (item.ValueKind)
            {
                case JsonValueKind.Number when item.TryGetInt32(out var number):
                    list.Add(number);
                    break;
                case JsonValueKind.String when int.TryParse(item.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed):
                    list.Add(parsed);
                    break;
                case JsonValueKind.Object:
                {
                    var version = item.Int("version", -1);
                    if (version >= 0) list.Add(version);
                    break;
                }
            }
        }
        return list;
    }

    public static IReadOnlyDictionary<string, bool> Flags(this JsonElement element, string name)
    {
        var map = new Dictionary<string, bool>(StringComparer.Ordinal);
        var value = element.Prop(name);
        if (value is null || value.Value.ValueKind != JsonValueKind.Object) return map;
        foreach (var property in value.Value.EnumerateObject())
        {
            map[property.Name] = property.Value.ValueKind switch
            {
                JsonValueKind.True => true,
                JsonValueKind.False => false,
                JsonValueKind.Number => property.Value.TryGetInt32(out var number) && number != 0,
                JsonValueKind.String => bool.TryParse(property.Value.GetString(), out var parsed) && parsed,
                _ => false
            };
        }
        return map;
    }

    public static NoteRecord Note(JsonElement element) => new(
        Id: element.Str("id") ?? string.Empty,
        UserId: element.Str("user_id") ?? string.Empty,
        Text: element.Str("text") ?? string.Empty,
        Kind: element.Str("kind", "text"),
        CreatedAt: element.Time("created_at", DateTimeOffset.UnixEpoch),
        UpdatedAt: element.Time("updated_at", DateTimeOffset.UnixEpoch),
        CapturedAt: element.Time("captured_at", DateTimeOffset.UnixEpoch),
        Version: element.Int("version", 1),
        Tags: element.Strings("tags"),
        Assets: Assets(element),
        Meta: Meta(element.Prop("meta")),
        DeletedAt: element.Time("deleted_at"),
        SyncSeq: element.NullableLong("sync_seq"));

    public static IReadOnlyList<RecordAsset> Assets(JsonElement element)
    {
        var list = new List<RecordAsset>();
        foreach (var item in element.Items("assets"))
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            list.Add(new RecordAsset(
                Id: item.Str("id") ?? string.Empty,
                Sha256: item.Str("sha256") ?? string.Empty,
                Filename: item.Str("filename") ?? string.Empty,
                MimeType: item.Str("mime_type", "application/octet-stream"),
                SizeBytes: item.NullableLong("size_bytes") ?? 0,
                Url: item.Str("url", string.Empty)));
        }
        return list;
    }

    public static RecordMeta Meta(JsonElement? meta)
    {
        if (meta is null) return new RecordMeta(1, null, null, null, null, null, null);
        var value = meta.Value;
        return new RecordMeta(
            SchemaVersion: value.Int("schema_version", 1),
            Source: value.Str("source"),
            SourceId: value.Str("source_id"),
            SourceHash: value.Str("source_hash"),
            Timezone: value.Str("timezone"),
            OriginalHtml: value.Str("original_html"),
            CaptureContextJson: value.Prop("capture_context")?.GetRawText());
    }

    public static MessageSource Source(JsonElement element) => new(
        RecordId: element.Str("record_id") ?? string.Empty,
        Version: element.Int("version", 1),
        Quote: element.Str("quote"),
        Coordinate: element.Str("coordinate"));

    public static ChatMessage Message(JsonElement element) => new(
        Id: element.Str("id") ?? string.Empty,
        ConversationId: element.Str("conversation_id") ?? string.Empty,
        Role: element.Str("role", "user"),
        Text: element.Str("text") ?? string.Empty,
        Sources: Sources(element),
        CreatedAt: element.Time("created_at", DateTimeOffset.UnixEpoch),
        Status: element.Str("status", "complete"),
        AgentId: element.Str("agent_id"),
        AgentName: element.Str("agent_name"));

    public static IReadOnlyList<MessageSource> Sources(JsonElement element)
    {
        var list = new List<MessageSource>();
        foreach (var item in element.Items("sources"))
        {
            if (item.ValueKind == JsonValueKind.Object) list.Add(Source(item));
        }
        return list;
    }

    public static RunInfo Run(JsonElement element) => new(
        Id: element.Str("id") ?? string.Empty,
        Status: element.Str("status", "pending"),
        Error: element.Prop("error")?.ValueKind == JsonValueKind.String ? element.Str("error") : element.Prop("error")?.Str("message"),
        MessageId: element.Str("message_id"),
        ContextMode: element.Str("context_mode"),
        CanRetry: element.Bool("can_retry"),
        RetryOf: element.Str("retry_of"));

    public static Conversation Conversation(JsonElement element) => new(
        Id: element.Str("id") ?? string.Empty,
        Title: element.Str("title", "With Tormie"),
        UpdatedAt: element.Time("updated_at", DateTimeOffset.UnixEpoch));

    public static DeviceEntry Device(JsonElement element) => new(
        Id: element.Str("id") ?? string.Empty,
        Client: element.Str("client", "unknown"),
        Platform: element.Str("platform"),
        Browser: element.Str("browser"),
        SignInMethod: element.Str("sign_in_method", "unknown"),
        CreatedAt: element.Time("created_at", DateTimeOffset.UnixEpoch),
        LastSeenAt: element.Time("last_seen_at"),
        EndedAt: element.Time("ended_at"),
        ExpiresAt: element.Time("expires_at", DateTimeOffset.UnixEpoch),
        Status: element.Str("status", "unknown"),
        Current: element.Bool("current"));

    public static PanelItem PanelItem(JsonElement element) => new(
        Id: element.Str("id") ?? string.Empty,
        PanelId: element.Str("panel_id") ?? string.Empty,
        Title: element.Str("title") ?? string.Empty,
        Text: element.Str("text") ?? string.Empty,
        Status: element.Str("status", "open"),
        Revision: element.NullableLong("revision") ?? 0,
        UpdatedAt: element.Time("updated_at", DateTimeOffset.UnixEpoch),
        Sources: PanelSources(element));

    private static IReadOnlyList<PanelItemSource> PanelSources(JsonElement element)
    {
        var list = new List<PanelItemSource>();
        foreach (var item in element.Items("sources"))
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            list.Add(new PanelItemSource(
                RecordId: item.Str("record_id") ?? string.Empty,
                Version: item.Int("version", 1),
                Quote: item.Str("quote") ?? string.Empty,
                Coordinate: item.Str("coordinate")));
        }
        return list;
    }

    public static PanelSummary PanelSummary(JsonElement element) => new(
        Id: element.Str("id") ?? string.Empty,
        Title: element.Str("title") ?? string.Empty,
        Kind: element.Str("kind", "board"),
        UpdatedAt: element.Time("updated_at", DateTimeOffset.UnixEpoch));

    public static ServiceConfig Config(JsonElement element, string origin) => new(
        Product: element.Str("product", "Tormie"),
        Auth: new AuthInfo(
            Mode: element.Prop("auth")?.Str("mode", "server") ?? "server",
            Providers: element.Prop("auth")?.Flags("providers") ?? new Dictionary<string, bool>(StringComparer.Ordinal),
            IdentityLinking: element.Prop("auth")?.Bool("identity_linking") ?? false,
            IdentityPolicy: element.Prop("auth")?.Str("identity_policy")),
        Capabilities: new Capabilities(element.Flags("capabilities")),
        Limits: new Limits(
            RecordPage: element.Prop("limits")?.Int("record_page", 60) ?? 60,
            MessagePage: element.Prop("limits")?.Int("message_page", 60) ?? 60,
            TrashRetentionDays: element.Prop("limits")?.NullableInt("trash_retention_days")),
        ApiVersion: element.Str("api_version", "1"),
        Origin: origin);
}
