using System;
using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.Core.Storage;

/// <summary>
/// Private per-user filesystem layout. Every workspace is partitioned by the
/// normalized service origin plus the verified account UUID so a switch of
/// account or origin can never surface another workspace's bytes.
/// </summary>
public sealed class WorkspaceFileSystem : IWorkspaceFileSystem
{
    public WorkspaceFileSystem(string? root = null)
    {
        Root = root ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Tormie", "Workspaces");
        Directory.CreateDirectory(Root);
    }

    public string Root { get; }

    public string DirectoryFor(WorkspaceKey key, string purpose)
    {
        var path = Path.Combine(Root, key.DirectoryName, purpose);
        EnsurePrivateDirectory(path);
        return path;
    }

    public string StagingDirectoryFor(WorkspaceKey key) => DirectoryFor(key, "staging");

    public string OriginalsDirectoryFor(WorkspaceKey key) => DirectoryFor(key, "originals");

    public void EnsurePrivateDirectory(string path)
    {
        Directory.CreateDirectory(path);
        TryRestrictToCurrentUser(path);
    }

    private static void TryRestrictToCurrentUser(string path)
    {
        if (!OperatingSystem.IsWindows()) return;
        try
        {
            var info = new DirectoryInfo(path);
            var security = info.GetAccessControl();
            security.SetAccessRuleProtection(true, false);
            var identity = WindowsIdentity.GetCurrent().User;
            if (identity is null) return;
            security.AddAccessRule(new FileSystemAccessRule(identity, FileSystemRights.FullControl, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
            info.SetAccessControl(security);
        }
        catch (Exception)
        {
            // The directory is already inside the per-user profile; ACL hardening is best effort.
        }
    }
}

/// <summary>Session metadata on disk; the opaque credential stays in the OS-protected vault.</summary>
public sealed class FileSessionStore : ISessionStore
{
    private readonly string _path;
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    public FileSessionStore(string? path = null)
    {
        var directory = path is null
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Tormie")
            : Path.GetDirectoryName(path)!;
        Directory.CreateDirectory(directory);
        _path = path ?? Path.Combine(directory, "session.json");
    }

    public async Task<StoredSession?> LoadAsync(CancellationToken ct = default)
    {
        if (!File.Exists(_path)) return null;
        try
        {
            await using var stream = File.OpenRead(_path);
            return await JsonSerializer.DeserializeAsync<StoredSession>(stream, Json, ct).ConfigureAwait(false);
        }
        catch (Exception error) when (error is JsonException or IOException)
        {
            return null;
        }
    }

    public async Task SaveAsync(StoredSession session, CancellationToken ct = default)
    {
        var temporary = _path + ".tmp";
        await using (var stream = File.Create(temporary))
        {
            await JsonSerializer.SerializeAsync(stream, session, Json, ct).ConfigureAwait(false);
            await stream.FlushAsync(ct).ConfigureAwait(false);
        }
        File.Move(temporary, _path, overwrite: true);
    }

    public Task ClearAsync(CancellationToken ct = default)
    {
        if (File.Exists(_path)) File.Delete(_path);
        return Task.CompletedTask;
    }
}

public sealed class SystemClock : IClock
{
    public DateTimeOffset UtcNow => DateTimeOffset.UtcNow;
}

public sealed class DelegateLogSink : ILogSink
{
    private readonly Action<string, string> _write;

    public DelegateLogSink(Action<string, string> write) => _write = write;

    public void Info(string message) => _write("info", message);
    public void Warn(string message) => _write("warn", message);
    public void Error(string message, Exception? error = null) => _write("error", error is null ? message : message + ": " + error.Message);
}
