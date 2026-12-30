using System.Net.WebSockets;
using System.Text.Json;
using System.Threading.Channels;
using Tormie.Windows.Core.Transport;

namespace Tormie.Windows.Core.Workspace;

public sealed record CallSettings(string Conversation, string Voice, bool Wait, bool Recent, bool Keep, bool Seed = false);
public sealed record CallUpdate(string Type, int Id = 0, string? Speaker = null, string? Text = null,
    string? Reason = null, bool Saved = false, int Seconds = 0);

public interface ICallWorkspace
{
    Task<VoiceCall> ConnectCallAsync(CallSettings settings, CancellationToken ct);
}

public sealed partial class WorkspaceController : ICallWorkspace
{
    public async Task<VoiceCall> ConnectCallAsync(CallSettings settings, CancellationToken ct)
    {
        var generation = CurrentGeneration;
        var api = RequireApi();
        var session = api.BoundSession;
        var endpoint = new Uri(api.Origin + "/api/v1/voice/call");
        if (session?.User is null || string.IsNullOrEmpty(session.AccessToken)
            || !State.Capabilities.Has(settings.Seed ? "live_seeduplex" : "live_calls") || (endpoint.Scheme != "https" && !endpoint.IsLoopback))
            throw new InvalidOperationException("Open a signed-in workspace with voice calls.");
        var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("Authorization", "Bearer " + session.AccessToken);
        socket.Options.SetRequestHeader("X-Tormie-User-ID", session.User.Id);
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(22));
        try
        {
            await socket.ConnectAsync(new UriBuilder(endpoint) { Scheme = endpoint.Scheme == "https" ? "wss" : "ws" }.Uri, limit.Token);
            if (!IsCurrent(generation)) throw new OperationCanceledException();
            await socket.SendAsync(VoiceCall.Start(settings).AsMemory(), WebSocketMessageType.Text, true, limit.Token);
            var reply = await LiveVoiceSession.ReadAsync(socket, limit.Token);
            if (!IsCurrent(generation)) throw new OperationCanceledException();
            if (reply.Str("type") != "ready" || reply.Str("model") != (settings.Seed ? "doubao-seeduplex-3.0" : "gpt-live-1.2") || reply.Int("sample_rate") != 24000)
                throw new InvalidDataException(VoiceCall.Describe(reply.Str("reason")));
            return new VoiceCall(socket, () => IsCurrent(generation), Math.Clamp(reply.Int("max_seconds"), 1, 600));
        }
        catch { socket.Dispose(); throw; }
    }
}

// A single writer orders audio, mute and end. Never queue the microphone to disk.
public sealed class VoiceCall : IDisposable
{
    private readonly ClientWebSocket _socket;
    private readonly Func<bool> _current;
    private readonly CancellationTokenSource _stop = new();
    private readonly Channel<(byte[] Bytes, bool Audio, int Epoch)> _queue =
        Channel.CreateBounded<(byte[], bool, int)>(14);
    private volatile bool _muted, _ending;
    private int _epoch;

    private readonly int _seconds;
    private long _heard = Environment.TickCount64;
    public bool TimedOut => Environment.TickCount64 - Interlocked.Read(ref _heard) > 15000;
    internal VoiceCall(ClientWebSocket socket, Func<bool> current, int seconds)
    {
        _socket = socket;
        _current = current;
        _seconds = seconds;
    }
    public bool OwnerCurrent => _current();
    public bool Current => OwnerCurrent && !_stop.IsCancellationRequested;

    internal static byte[] Start(CallSettings value)
    {
        if (value.Seed)
        {
            if (value.Recent || value.Voice != "vv") throw new InvalidDataException("Check your call settings.");
            return JsonSerializer.SerializeToUtf8Bytes(new
            {
                type = "start", model = "doubao-seeduplex-3.0", disclosure = "volcengine-seeduplex-v1",
                conversation_id = value.Conversation, voice = "vv", patience = value.Wait ? "low" : "medium",
                recent = false, keep = value.Keep
            });
        }
        return JsonSerializer.SerializeToUtf8Bytes(new
        {
            type = "start", disclosure = "openai-live-v1", conversation_id = value.Conversation,
            voice = value.Voice, patience = value.Wait ? "low" : "medium", recent = value.Recent, keep = value.Keep
        });
    }

    public static string Describe(string? reason) => reason switch
    {
        "ended" => "Call ended.",
        "call_limit" => "Call time limit reached.",
        "call_model_access" => "The service can’t access this voice model.",
        "call_model_quota" => "This voice model has run out of call credits.",
        "call_unavailable" => "Voice calls are temporarily unavailable. Try again later.",
        "call_busy" => "All lines are busy. Try again shortly.",
        "call_context" => "Reopen a Tormie conversation to make a call.",
        "call_revoked" or "voice_consent_required" or "ai_consent_required" =>
            "Check AI and voice transcription permissions in Privacy.",
        "call_unsaved" => "Could not confirm that captions were saved. Check this chat.",
        _ => "Call disconnected. Check your connection and try again."
    };

    // Use this only after the service accepted the call. An early rejection
    // cannot leave the caller waiting for a transcript.
    public static string DescribeEnd(string? reason, bool keep, bool saved)
    {
        var text = Describe(reason);
        if (saved) return text + " Automatic captions saved to this chat.";
        return keep && reason is not ("ended" or "call_limit" or "call_unsaved")
            ? text + " " + Describe("call_unsaved")
            : text;
    }

    public void Capture(byte[] buffer, int count)
    {
        var epoch = Volatile.Read(ref _epoch);
        if (!Current || _ending || _muted || count == 0) return;
        if (count is < 480 or > 9600 || (count & 1) != 0 ||
            !_queue.Writer.TryWrite((buffer.AsSpan(0, count).ToArray(), true, epoch))) _stop.Cancel();
    }
    public void Mute(bool mute)
    {
        _muted = true;
        Interlocked.Increment(ref _epoch);
        Enqueue(new { type = "mute", value = mute });
    }
    public void End()
    {
        if (_ending) return;
        _ending = true;
        Enqueue(new { type = "end" });
        _stop.CancelAfter(TimeSpan.FromSeconds(6));
    }
    private void Enqueue(object value)
    {
        if (!_queue.Writer.TryWrite((JsonSerializer.SerializeToUtf8Bytes(value), false, 0))) _stop.Cancel();
    }

    private async Task WriteAsync(CancellationToken ct)
    {
        try
        {
            await foreach (var frame in _queue.Reader.ReadAllAsync(ct).ConfigureAwait(false))
            {
                if (!Current) break;
                if (frame.Audio && (_muted || _ending || frame.Epoch != Volatile.Read(ref _epoch))) continue;
                await _socket.SendAsync(frame.Bytes.AsMemory(),
                    frame.Audio ? WebSocketMessageType.Binary : WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
            }
        }
        finally { _stop.Cancel(); }
    }

    public async Task<CallUpdate> ListenAsync(Action<byte[], int> play, IProgress<CallUpdate> display, CancellationToken cancellation, Action? interrupt = null)
    {
        using var registration = cancellation.Register(_stop.Cancel);
        _stop.CancelAfter(TimeSpan.FromSeconds(_seconds + 6));
        var ct = _stop.Token;
        var sender = WriteAsync(ct);
        try
        {
            var buffer = new byte[65536];
            while (Current)
            {
                int used = 0;
                ValueWebSocketReceiveResult frame;
                do
                {
                    if (used >= buffer.Length) throw new InvalidDataException();
                    frame = await _socket.ReceiveAsync(buffer.AsMemory(used), ct).ConfigureAwait(false);
                    if (!Current || frame.MessageType == WebSocketMessageType.Close) throw new OperationCanceledException();
                    used += frame.Count;
                } while (!frame.EndOfMessage);
                Interlocked.Exchange(ref _heard, Environment.TickCount64);
                if (frame.MessageType == WebSocketMessageType.Binary)
                {
                    if (used is 0 or > 9600 || used % 2 != 0) throw new InvalidDataException();
                    if (!_ending) play(buffer, used);
                    continue;
                }
                using var doc = JsonDocument.Parse(buffer.AsMemory(0, used));
                var e = doc.RootElement;
                if (e.Str("type") == "interrupt") interrupt?.Invoke();
                else if (e.Str("type") == "muted")
                {
                    _muted = e.GetProperty("value").GetBoolean();
                    display.Report(new("muted", Text: _muted ? "on" : "off"));
                }
                if (e.Str("type") == "caption")
                    display.Report(new("caption", e.Int("id"), e.Str("speaker"), e.Str("text")));
                if (e.Str("type") == "ended")
                    return new("ended", Reason: e.Str("reason"), Saved: e.Str("message_id") != null, Seconds: e.Int("seconds"));
            }
            throw new OperationCanceledException();
        }
        finally
        {
            _stop.Cancel();
            try { await sender.ConfigureAwait(false); } catch (OperationCanceledException) { }
        }
    }

    public void Dispose() { _stop.Cancel(); _socket.Dispose(); _stop.Dispose(); }
}
