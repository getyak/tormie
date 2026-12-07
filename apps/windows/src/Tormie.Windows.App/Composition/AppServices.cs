using Tormie.Windows.App.Dev;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Composition;

public static class AppServices
{
    /// <summary>The controller the running windows use.</summary>
    public static IWorkspaceController? Controller { get; private set; }

    /// <summary>
    /// The factory the running windows use. It defaults to the real composition — the shared
    /// service transport, the transactional local store, the private per-account filesystem and
    /// DPAPI credential custody — and stays assignable so a host can substitute another one.
    /// </summary>
    public static Func<IWorkspaceController>? RealControllerFactory { get; set; } = WindowsComposition.CreateController;

    /// <summary>Development-only switch for the in-memory controller.</summary>
    public static bool UseFakeController => Environment.GetEnvironmentVariable("TORMIE_UI_FAKE") == "1";

    public static void SetController(IWorkspaceController controller) => Controller = controller;

    public static IWorkspaceController CreateController()
    {
        if (UseFakeController)
        {
            return new FakeWorkspaceController();
        }

        var factory = RealControllerFactory;
        if (factory is null)
        {
            throw new InvalidOperationException(
                "Tormie.Windows.Core does not expose a workspace controller yet. Assign " +
                "AppServices.RealControllerFactory to the real implementation, or set " +
                "TORMIE_UI_FAKE=1 to run the development-only in-memory controller.");
        }

        return factory();
    }
}
