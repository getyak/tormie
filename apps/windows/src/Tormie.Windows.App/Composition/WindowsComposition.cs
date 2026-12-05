using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Storage;
using Tormie.Windows.Core.Transport;
using Tormie.Windows.Core.Workspace;

namespace Tormie.Windows.App.Composition;

/// <summary>
/// Binds the presentation layer to the real workspace controller: the shared service transport,
/// the transactional local store, the private per-account filesystem and DPAPI credential custody.
/// </summary>
public static class WindowsComposition
{
    /// <summary>
    /// Root of this client's private state. The installed default is the user profile's
    /// <c>LocalApplicationData\Tormie</c>. <c>TORMIE_WINDOWS_STATE_ROOT</c> relocates it so an
    /// evaluation run can start from a clean profile; credentials stay DPAPI-sealed at
    /// CurrentUser scope in either location.
    /// </summary>
    public static string StateRoot { get; } = ResolveStateRoot();

    public static IWorkspaceController CreateController()
    {
        Directory.CreateDirectory(StateRoot);
        var fileSystem = new WorkspaceFileSystem(Path.Combine(StateRoot, "Workspaces"));
        return new WorkspaceController(
            new TormieApiClientFactory(),
            new DpapiCredentialVault(StateRoot),
            new FileSessionStore(Path.Combine(StateRoot, "session.json")),
            new SqliteLocalStoreFactory(fileSystem),
            fileSystem,
            new SystemClock(),
            new DelegateLogSink(WriteLog));
    }

    private static string ResolveStateRoot()
    {
        var configured = Environment.GetEnvironmentVariable("TORMIE_WINDOWS_STATE_ROOT");
        if (!string.IsNullOrWhiteSpace(configured)) return Path.GetFullPath(configured.Trim());
        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Tormie");
    }

    private static void WriteLog(string level, string message)
    {
        StartupLog.Write("[" + level + "] " + message);
    }
}