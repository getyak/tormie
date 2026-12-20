using System.Net.WebSockets;
using System.Text.Json;
using System.Threading.Channels;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Transport;

namespace Tormie.Windows.Core.Workspace;

public interface IVoiceWorkspace
{
    Task<LiveVoiceSession> OpenVoiceAsync(IProgress<string> preview, CancellationToken ct);
}

public sealed partial class WorkspaceController : IVoiceWorkspace
{
    public async Task<LiveVoiceSession> OpenVoiceAsync(IProgress<string> preview, CancellationToken ct)
    {
        var generation = CurrentGeneration;
        var api = RequireApi();
        var session = api.BoundSession;
        if (session?.User is null || string.IsNullOrEmpty(session.AccessToken))
            throw new InvalidOperationException("Sign in to use live text.");
        var endpoint = new Uri(api.Origin + "/api/v1/voice/live");
        if (endpoint.Scheme != "https" && !endpoint.IsLoopback)
            throw new InvalidOperationException("Live text needs a secure service.");
        // The service checks the current user's transcription grant on upgrade.
        var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("Authorization", "Bearer " + session.AccessToken);
        socket.Options.SetRequestHeader("X-Tormie-User-ID", session.User.Id);
        try
        {
            await socket.ConnectAsync(new UriBuilder(endpoint) { Scheme = endpoint.Scheme == "https" ? "wss" : "ws" }.Uri, ct);
            var ready = await LiveVoiceSession.ReadAsync(socket, ct);
            if (!IsCurrent(generation) || ready.Str("type") != "ready" || ready.Str("provider") != "doubao")
                throw new InvalidDataException();
            return new LiveVoiceSession(socket, () => IsCurrent(generation), preview);
        }
        catch { socket.Dispose(); throw; }
    }
}

// The WAV writer owns the original. A slow connection can invalidate the
// transcript, but must never block that writer or drop audio from the file.
public sealed class LiveVoiceSession : IDisposable
{
    private readonly ClientWebSocket _socket;
    private readonly Func<bool> _current;
    private readonly Channel<byte[]> _packets = Channel.CreateBounded<byte[]>(15);
    private readonly CancellationTokenSource _cancel = new();
    private readonly Task<string?> _result;
    private volatile bool _finishing;

    internal LiveVoiceSession(ClientWebSocket socket, Func<bool> current, IProgress<string> preview)
    {
        _socket = socket;
        _current = current;
        _result = RunAsync(preview, _cancel.Token);
    }

    public void Append(byte[] bytes, int count)
    {
        if (count == 0 || _cancel.IsCancellationRequested) return;
        if (!_current() || !_packets.Writer.TryWrite(bytes.AsSpan(0, count).ToArray())) _cancel.Cancel();
    }

    internal static async Task<JsonElement> ReadAsync(ClientWebSocket socket, CancellationToken ct)
    {
        var buffer = new byte[65536];
        int used = 0;
        while (used < buffer.Length)
        {
            var frame = await socket.ReceiveAsync(buffer.AsMemory(used), ct).ConfigureAwait(false);
            if (frame.MessageType != WebSocketMessageType.Text) throw new InvalidDataException();
            used += frame.Count;
            if (frame.EndOfMessage) return JsonSerializer.Deserialize<JsonElement>(buffer.AsSpan(0, used));
        }
        throw new InvalidDataException();
    }

    private async Task SendAsync(CancellationToken ct)
    {
        await foreach (var bytes in _packets.Reader.ReadAllAsync(ct).ConfigureAwait(false))
        {
            if (!_current()) throw new OperationCanceledException();
            await _socket.SendAsync(bytes.AsMemory(), WebSocketMessageType.Binary, true, ct).ConfigureAwait(false);
        }
        _finishing = true;
        await _socket.SendAsync("{\"type\":\"finish\"}"u8.ToArray().AsMemory(), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
    }

    private async Task<string?> RunAsync(IProgress<string> preview, CancellationToken ct)
    {
        var sender = SendAsync(ct);
        try
        {
            while (_current() && !ct.IsCancellationRequested)
            {
                var reply = await ReadAsync(_socket, ct).ConfigureAwait(false);
                if (!_current() || reply.Str("type") != "caption" || reply.Str("provider") != "doubao") break;
                var words = reply.Str("text");
                if (reply.Bool("final"))
                {
                    if (!_finishing || string.IsNullOrWhiteSpace(words)) break;
                    await sender.ConfigureAwait(false);
                    return !ct.IsCancellationRequested && _current() ? words : null;
                }
                if (!string.IsNullOrEmpty(words)) preview.Report(words);
            }
        }
        catch (Exception e) when (e is WebSocketException or OperationCanceledException or IOException or InvalidDataException or JsonException or InvalidOperationException) { }
        finally
        {
            _cancel.Cancel();
            try { await sender.ConfigureAwait(false); } catch (Exception) { /* Keep the WAV on connection failure. */ }
        }
        return null;
    }

    public Task<string?> FinishAsync()
    {
        _packets.Writer.TryComplete();
        _cancel.CancelAfter(TimeSpan.FromSeconds(4));
        return _result;
    }

    public void Dispose()
    {
        _cancel.Cancel();
        _packets.Writer.TryComplete();
        _socket.Dispose();
    }
}
